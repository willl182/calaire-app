# Efecto de la falla del aire acondicionado sobre las mediciones de O3 · ronda R4 · proyecto 61134
# Pregunta: ¿cada equipo midió distinto el 25/11 (aire acondicionado dañado) que el 26-27/11 (aire funcionando)?
# Comparación intra-equipo: mismo analizador, mismo nivel nominal, dos condiciones térmicas.
# Unidad de análisis: promedio horario. Ejecutar desde la raíz de calaire-app:
#   Rscript docs/cierre_ea/analisis_estadistico/efecto_aire_acondicionado.R
suppressPackageStartupMessages({library(dplyr); library(tidyr); library(ggplot2); library(readr)})
options(width = 200, dplyr.summarise.inform = FALSE)
OUT <- "docs/cierre_ea/analisis_estadistico"
T7  <- "Datos T700U prueba piloto"
wr  <- function(x, f) write_csv(x, file.path(OUT, "tablas", f), na = "")
dia <- function(s) ifelse(s == "2026-11-25", "25 nov (sin aire)", "26-27 nov (con aire)")
DIAS <- c("25 nov (sin aire)", "26-27 nov (con aire)")
EQ <- c(ref = "Referencia CALAIRE", p1 = "Invitado1", p2 = "Invitado2")

# ---------- 1. Condición térmica: registros internos del calibrador T700U ----------
hires <- bind_rows(lapply(c("2026-11-25", "2026-11-26-27"), function(s) {
  x <- read_csv(file.path(T7, paste0("HIRES T700U ", s, ".txt")), show_col_types = FALSE, na = c("-----", ""), trim_ws = TRUE)
  names(x) <- trimws(names(x))
  x |> transmute(t = as.POSIXct(`Date & Time (Local)`, format = "%m/%d/%Y %H:%M:%S", tz = "UTC"),
                 box = `Box Temp`, lampara = `Photo Lamp Temp`, muestra = `Photo Samp Temp`, o3_t700 = `O3 Actual`, dia = dia(s)) }))
iv <- read_csv("data/ultima_ronda/intervalos_provisionales.csv", show_col_types = FALSE) |>
  mutate(dia = dia(sesion), inicio = as.POSIXct(inicio, tz = "UTC"), fin = as.POSIXct(fin, tz = "UTC") + 59)
en_medicion <- function(t, d) sapply(seq_along(t), function(i) any(iv$dia == d[i] & t[i] >= iv$inicio & t[i] <= iv$fin))
hires$medicion <- en_medicion(hires$t, hires$dia)
termica <- hires |> filter(medicion) |> group_by(dia) |>
  summarise(minutos = n(), box_media = mean(box), box_min = min(box), box_max = max(box),
            lampara_media = mean(lampara), lampara_min = min(lampara), lampara_max = max(lampara),
            muestra_media = mean(muestra), muestra_min = min(muestra), muestra_max = max(muestra))
wr(termica, "01_condicion_termica_T700U.csv")

# ---------- 2. Promedios horarios por equipo ----------
h <- read_csv("data/ultima_ronda/horarios_borrador.csv", show_col_types = FALSE) |>
  transmute(dia = dia(sesion), run, nominal = c(0, 180, 120, 80, 40)[run], inicio = as.POSIXct(hour_start, tz = "UTC"),
            equipo = participant_id, x = mean_value, s_min = sd_value, n_min = n) |>
  group_by(dia, equipo, run) |> arrange(inicio, .by_group = TRUE) |> mutate(hora = row_number()) |> ungroup() |>
  left_join(iv |> select(dia, run = corrida, fin_nivel = fin), by = c("dia", "run")) |>
  mutate(fin = pmin(inicio + 3600, fin_nivel)) |> select(-fin_nivel)   # la última hora del nivel no invade el siguiente
ventana <- function(v, i) mean(v[hires$dia == h$dia[i] & hires$t >= h$inicio[i] & hires$t < h$fin[i]], na.rm = TRUE)
# temperatura del gabinete del T700U y concentración generada (fotómetro del T700U) en cada hora
h$box     <- sapply(seq_len(nrow(h)), ventana, v = hires$box)
h$o3_t700 <- sapply(seq_len(nrow(h)), ventana, v = hires$o3_t700)
h <- h |> left_join(h |> filter(equipo == "ref") |> select(dia, run, hora, ref = x), by = c("dia", "run", "hora")) |> mutate(D = x - ref)
wr(h |> mutate(equipo = EQ[equipo]) |> select(dia, equipo, nominal, hora, inicio, x, ref, D, s_min, n_min, box), "00_datos_horarios_R4.csv")

# Concentración generada: lectura del fotómetro del T700U en las mismas horas
gen <- h |> filter(equipo == "ref") |> group_by(nominal, dia) |> summarise(horas = n(), o3_t700 = mean(o3_t700), .groups = "drop") |> pivot_wider(names_from = dia, values_from = c(horas, o3_t700))
wr(gen, "02_concentracion_generada_T700U.csv")

# ---------- 3. Comparación por equipo y nivel: 25 frente a 26-27 ----------
welch <- function(a, b) {
  base <- tibble(n_25 = length(a), n_2627 = length(b), media_25 = mean(a), media_2627 = mean(b), dif = mean(a) - mean(b),
                 sd_25 = if (length(a) > 1) sd(a) else NA, sd_2627 = if (length(b) > 1) sd(b) else NA)
  if (length(a) < 2 || length(b) < 2) return(base |> mutate(gl = NA, p = NA, ic_inf = NA, ic_sup = NA))
  tt <- t.test(a, b); base |> mutate(gl = unname(tt$parameter), p = tt$p.value, ic_inf = tt$conf.int[1], ic_sup = tt$conf.int[2]) }
comparar <- function(df, var) df |> group_by(equipo, nominal) |>
  group_modify(~ welch(.x[[var]][.x$dia == DIAS[1]], .x[[var]][.x$dia == DIAS[2]])) |> ungroup() |>
  group_by(equipo) |> mutate(p_holm = p.adjust(p, "holm")) |> ungroup() |> mutate(variable = var, .before = 1)
lect <- comparar(h, "x")                                      # lectura propia del equipo
dref <- comparar(filter(h, equipo != "ref"), "D")             # participante menos referencia
# sensibilidad: sin la hora inestable de Invitado1 (180 nmol/mol, primera hora del 25)
h_s <- h |> filter(!(dia == DIAS[1] & equipo == "p1" & run == 2 & hora == 1))
sens <- bind_rows(comparar(filter(h_s, equipo == "p1"), "x"), comparar(filter(h_s, equipo == "p1"), "D")) |> filter(nominal == 180) |>
  mutate(caso = "sin la hora inestable", .before = 1)
wr(bind_rows(lect, dref) |> mutate(equipo = EQ[equipo]), "03_comparacion_25_vs_26-27_por_nivel.csv")
wr(sens |> mutate(equipo = EQ[equipo]), "04_sensibilidad_hora_inestable.csv")

# ANOVA de dos factores (día × nivel) por equipo, niveles presentes ambos días (180, 120, 80)
anova_eq <- function(df, var) { g <- df |> filter(nominal %in% c(180, 120, 80)) |> mutate(nivel = factor(nominal))
  s <- summary(aov(reformulate("dia * nivel", var), data = g))[[1]]
  as.data.frame(s) |> tibble::rownames_to_column("fuente") |> mutate(fuente = trimws(fuente)) |> filter(fuente != "Residuals") |>
    transmute(fuente, gl = Df, F = `F value`, p = `Pr(>F)`, s_resid = sqrt(s$`Mean Sq`[nrow(s)])) }
anova2 <- bind_rows(
  h   |> group_by(equipo) |> group_modify(~ anova_eq(.x, "x")) |> mutate(variable = "x", caso = "todas las horas"),
  h   |> filter(equipo != "ref") |> group_by(equipo) |> group_modify(~ anova_eq(.x, "D")) |> mutate(variable = "D", caso = "todas las horas"),
  h_s |> filter(equipo == "p1") |> group_by(equipo) |> group_modify(~ anova_eq(.x, "x")) |> mutate(variable = "x", caso = "sin la hora inestable"),
  h_s |> filter(equipo == "p1") |> group_by(equipo) |> group_modify(~ anova_eq(.x, "D")) |> mutate(variable = "D", caso = "sin la hora inestable")) |>
  ungroup() |> mutate(equipo = EQ[equipo]) |> relocate(caso, variable, equipo)
wr(anova2, "05_anova_dia_nivel_por_equipo.csv")

# ---------- 4. Repetibilidad: dispersión dentro de la hora y entre horas ----------
rep <- h |> filter(run > 1, nominal %in% c(180, 120, 80)) |> group_by(equipo, dia) |>
  summarise(horas = n(), s_min_mediana = median(s_min), s_min_max = max(s_min),
            s_entre_horas = sigma(lm(x ~ factor(nominal))), .groups = "drop")
rep_s <- h_s |> filter(equipo == "p1", run > 1, nominal %in% c(180, 120, 80)) |> group_by(equipo, dia) |>
  summarise(horas = n(), s_min_mediana = median(s_min), s_min_max = max(s_min), s_entre_horas = sigma(lm(x ~ factor(nominal))), .groups = "drop") |>
  mutate(caso = "sin la hora inestable")
codigos <- tibble(equipo = rep(c("ref", "p1", "p2"), 2), dia = rep(DIAS, each = 3),
                  min_samp_bajo = c(0, 9, 2, 2, 1, 0),      # código «Samp<» del analizador (control_preparacion.json)
                  min_otros_codigos = c(3, 7, 4, 1, 0, 0))  # RS232 (comunicación) e InVld
repet <- bind_rows(rep |> mutate(caso = "todas las horas"), rep_s) |> left_join(codigos, by = c("equipo", "dia")) |>
  mutate(equipo = EQ[equipo]) |> relocate(caso)
wr(repet, "06_repetibilidad_por_equipo.csv")

# ---------- 5. Figuras ----------
tema <- theme_minimal(base_size = 11) + theme(panel.grid.minor = element_blank(), panel.grid.major.x = element_blank(),
  panel.grid.major.y = element_line(colour = "#e6e6e6", linewidth = .3), legend.position = "top", legend.title = element_blank(),
  strip.text = element_text(face = "bold", hjust = 0), plot.title = element_text(face = "bold", size = 12),
  plot.subtitle = element_text(colour = "#666666"), axis.title = element_text(colour = "#666666"), plot.title.position = "plot")
col <- setNames(c("#d1495b", "#257de0"), DIAS)

f1 <- hires |> group_by(dia) |> mutate(horas = as.numeric(difftime(t, min(t), units = "hours"))) |> ungroup() |>
  pivot_longer(c(box, lampara), names_to = "sensor", values_to = "temp") |>
  mutate(sensor = factor(sensor, c("box", "lampara"), c("Gabinete del T700U", "Lámpara del fotómetro (consigna 58 °C)")))
p1 <- ggplot(f1, aes(horas, temp, colour = dia)) + geom_line(linewidth = .5) + facet_wrap(~sensor, scales = "free_y") +
  scale_colour_manual(values = col) +
  labs(title = "Temperaturas internas del calibrador T700U", subtitle = "Registro minuto a minuto desde el inicio de cada archivo.",
       x = "Horas desde el inicio del registro", y = "°C") + tema
ggsave(file.path(OUT, "figuras", "fig1_temperatura_T700U.png"), p1, width = 9, height = 3.6, dpi = 200, bg = "white")

f2 <- h |> filter(nominal %in% c(180, 120, 80)) |> mutate(equipo = factor(EQ[equipo], EQ), niv = factor(nominal, c(180, 120, 80)),
  y = x - nominal)
f2m <- f2 |> group_by(equipo, niv, dia) |> summarise(y = mean(y), .groups = "drop")
p2 <- ggplot(f2, aes(niv, y, colour = dia)) + geom_hline(yintercept = 0, colour = "#666666", linewidth = .4) +
  geom_point(size = 2, alpha = .5, position = position_dodge(width = .5)) +
  geom_point(data = f2m, shape = 95, size = 9, position = position_dodge(width = .5)) +
  facet_wrap(~equipo, nrow = 1) + scale_colour_manual(values = col) + coord_cartesian(ylim = c(-12, 8)) +
  labs(title = "Lectura de cada equipo frente al nivel nominal, por día", subtitle = "Puntos: promedios horarios. Barra: media del nivel. Un punto de Invitado1 (180, 25 nov) queda fuera de escala.",
       x = "Nivel nominal (nmol/mol)", y = "lectura − nominal (nmol/mol)") + tema
ggsave(file.path(OUT, "figuras", "fig2_lecturas_por_equipo_y_dia.png"), p2, width = 9, height = 3.8, dpi = 200, bg = "white")

# ---------- 6. Consola ----------
f <- function(x) as.data.frame(mutate(x, across(where(is.numeric), ~ signif(.x, 4))))
cat("== térmica ==\n"); print(f(termica)); cat("\n== generada ==\n"); print(f(gen))
cat("\n== 25 vs 26-27 ==\n"); print(f(bind_rows(lect, dref))); print(f(sens))
cat("\n== ANOVA ==\n"); print(f(anova2)); cat("\n== repetibilidad ==\n"); print(f(repet))
cat("\n== x por hora 180 ==\n"); print(f(h |> filter(run == 2) |> select(dia, equipo, hora, x, s_min, box)))
