# Análisis descriptivo de la referencia CALAIRE y de los participantes por ronda
# Proyecto 61134 · Ensayos de aptitud de gases criterio
#
# Unidad de análisis: promedio horario de cada equipo (3 horas por nivel).
# Incluye los puntajes de desempeño z con σ_pt del método de expertos de pt_app.
# Pruebas: t de Student pareada y ANOVA de una vía. Nada más.
#
# Ejecutar desde la raíz de calaire-app:
#   "C:/Program Files/R/R-4.5.0/bin/x64/Rscript" docs/cierre_ea/analisis_estadistico/analisis_descriptivo_rondas.R

suppressPackageStartupMessages({ library(dplyr); library(tidyr); library(ggplot2); library(readr) })
options(width = 160, dplyr.summarise.inform = FALSE)

OUT <- "docs/cierre_ea/analisis_estadistico"
PT  <- "../pt_app/data_use_cases/data/processed"   # promedios horarios de abril-mayo (pt_app)
dir.create(file.path(OUT, "tablas"),  showWarnings = FALSE)
dir.create(file.path(OUT, "figuras"), showWarnings = FALSE)
guardar <- function(x, f) write_csv(x, file.path(OUT, "tablas", f), na = "")
leer    <- function(f, ...) read_csv(f, show_col_types = FALSE, ...)

PERIODOS <- c("Abr–may", "Jul", "Nov")

# =====================================================================
# 1. Datos horarios
# =====================================================================

# --- 1a. Abril-mayo (R1: CO y SO2, 23-24 abr; R2: O3 30 abr, NO y NO2 1-2 may). Participante: Invitado2.
leer_pt <- function(f, equipo) leer(file.path(PT, f)) |>
  transmute(gas = toupper(pollutant), run, nominal = generated_nominal,
            hour_start = format(as.POSIXct(hour_start, tz = "UTC"), "%Y-%m-%d %H:%M"), valor = mean_value, n_min = n, equipo = equipo)
abr <- bind_rows(
  leer_pt("h_ronda_1_r.csv", "Referencia"),  leer_pt("h_ronda_1_p_ronda.csv",  "Invitado2"),
  leer_pt("h_ronda_2a_r.csv", "Referencia"), leer_pt("h_ronda_2a_p_ronda.csv", "Invitado2"),
  leer_pt("h_ronda_2b_r.csv", "Referencia"), leer_pt("h_ronda_2b_p_ronda.csv", "Invitado2"),
  leer_pt("h_ronda_2c_r.csv", "Referencia"), leer_pt("h_ronda_2c_p_ronda.csv", "Invitado2")) |>
  mutate(periodo = "Abr–may")

# Comprobación con los datos minuto a minuto de calaire-app/data (O3 del 30 abr y NO del 1 may).
# Cada hora usa los n minutos que tomó pt_app (algunas horas terminan antes por el cambio de nivel).
min_o3 <- read.table("data/data_o3.csv", header = FALSE, skip = 1, col.names = c("f", "h", "Referencia", "Invitado2", "gen")) |>
  mutate(hh = as.integer(substr(h, 1, 2)) %% 12 + 12 * grepl("PM", h),          # hora AM/PM sin depender del idioma del sistema
         t = as.POSIXct(sprintf("%s %02d:%s", f, hh, substr(h, 4, 5)), format = "%m/%d/%y %H:%M", tz = "UTC"), gas = "O3")
min_no <- leer("data/Datos pruebas NO-NOx 1 may_2026.csv", col_types = cols(.default = "c")) |>
  transmute(t = as.POSIXct(paste(trimws(`Date Time`), Time), format = "%m/%d/%y %H:%M", tz = "UTC"),
            Referencia = suppressWarnings(as.numeric(NO_ref)), Invitado2 = suppressWarnings(as.numeric(NO_p1)), gas = "NO")
minutos_abr <- bind_rows(min_o3, min_no) |> select(gas, t, Referencia, Invitado2) |>
  pivot_longer(c(Referencia, Invitado2), names_to = "equipo", values_to = "v")
# media de los minutos de 'equipo' (y 'gas') entre ini y fin; las marcas de estado (Samp<, RS232, #VALUE!) quedan como NA
media_min <- function(m, eq, ini, fin, g = NULL) mapply(function(e, a, b, gg) {
  sel <- m$equipo == e & m$t >= a & m$t < b; if (!is.na(gg)) sel <- sel & m$gas == gg; mean(m$v[sel], na.rm = TRUE) },
  eq, ini, fin, if (is.null(g)) NA else g)
chequeo_abr <- abr |> filter(gas %in% c("O3", "NO")) |> mutate(ini = as.POSIXct(hour_start, tz = "UTC"),
  desde_minutos = media_min(minutos_abr, equipo, ini, ini + 60 * n_min, gas), dif = valor - desde_minutos)

# --- 1b. Julio (R3: O3 15 jul; NO y NO2 16 jul). Participante: Invitado1. Archivos 3-ref.csv y 3-pt.csv.
NOM_R3 <- list(O3 = c(0, 180, 120, 80, 40), NO = c(0, 179, 119, 80, 41), NO2 = c(0, 144, 112, 64, 32))  # informe operativo R3
largo <- function(f, equipo) leer(f) |> select(pollutant, run, d1, d2, d3) |>
  pivot_longer(d1:d3, names_to = "hora", names_prefix = "d", names_transform = as.integer, values_to = "valor") |>
  filter(!is.na(valor)) |> transmute(gas = toupper(pollutant), run, hora, valor, equipo = equipo)
jul <- bind_rows(largo("data/3-ref.csv", "Referencia"), largo("data/3-pt.csv", "Invitado1")) |>
  rowwise() |> mutate(nominal = NOM_R3[[gas]][run]) |> ungroup() |> mutate(periodo = "Jul")

# --- 1c. Noviembre (R4: O3, corrida válida del 26-27 nov). Participantes: p1 = Invitado1, p2 = Invitado2.
# El 25 nov se excluye por la falla del aire acondicionado (ver efecto_aire_acondicionado.R).
nov <- leer("data/ultima_ronda/horarios_borrador.csv") |> filter(sesion == "2026-11-26-27") |>
  transmute(gas = toupper(pollutant), run, nominal = generated_nominal,
            hour_start = format(as.POSIXct(hour_start, tz = "UTC"), "%Y-%m-%d %H:%M"), valor = mean_value,
            equipo = recode(participant_id, ref = "Referencia", p1 = "Invitado1", p2 = "Invitado2"), periodo = "Nov")

# Comprobaciones de noviembre: (i) con el resumen para pt_app, (ii) con los datos minuto a minuto
pt_nov <- leer("data/ultima_ronda/pt_app_2026-11-26-27_BORRADOR.csv") |> select(run, participant_id, d1:d3) |>
  pivot_longer(d1:d3, names_to = "hora", names_prefix = "d", names_transform = as.integer, values_to = "pt") |> filter(!is.na(pt)) |>
  mutate(equipo = recode(participant_id, ref = "Referencia", p1 = "Invitado1", p2 = "Invitado2"))
iv <- leer("data/ultima_ronda/intervalos_provisionales.csv") |> filter(sesion == "2026-11-26-27") |>
  transmute(run = corrida, fin = as.POSIXct(fin, tz = "UTC") + 60)          # 'fin' es el último minuto incluido
min_nov <- leer("data/ultima_ronda/O3_consolidado_interno.csv", col_types = cols(.default = "c")) |>
  transmute(t = as.POSIXct(`Date Time`, tz = "UTC"), Referencia = suppressWarnings(as.numeric(O3_UNAL)),
            Invitado1 = suppressWarnings(as.numeric(O3_Invitado1)), Invitado2 = suppressWarnings(as.numeric(O3_invitado2))) |>
  pivot_longer(-t, names_to = "equipo", values_to = "v")
nov <- nov |> group_by(equipo, run) |> arrange(hour_start, .by_group = TRUE) |> mutate(hora = row_number()) |> ungroup() |>
  left_join(iv, by = "run") |> mutate(ini = as.POSIXct(hour_start, tz = "UTC"), fin_h = pmin(ini + 3600, fin)) |>
  mutate(minutos = as.numeric(difftime(fin_h, ini, units = "mins")), desde_minutos = media_min(min_nov, equipo, ini, fin_h)) |>
  left_join(pt_nov |> select(run, equipo, hora, pt), by = c("run", "equipo", "hora"))
chequeo_nov <- nov |> summarise(max_dif_pt_app = max(abs(valor - pt)), max_dif_minutos = max(abs(valor - desde_minutos)))

cat("Comprobación abril-mayo (O3, NO): |horario pt_app − minuto a minuto| (nmol/mol)\n")
print(chequeo_abr |> group_by(gas, equipo) |> summarise(mediana = median(abs(dif)), maximo = max(abs(dif))))
print(chequeo_abr |> filter(abs(dif) > 0.01) |> select(gas, equipo, hour_start, valor, desde_minutos, dif))
print(chequeo_nov)
cat("Duración de las horas de 80 nmol/mol en noviembre:", nov |> filter(run == 4, equipo == "Referencia") |> pull(minutos), "min\n")

# --- 1d. Tabla única
abr <- abr |> group_by(gas, equipo, run) |> arrange(hour_start, .by_group = TRUE) |> mutate(hora = row_number()) |> ungroup()
h <- bind_rows(abr |> select(periodo, gas, run, nominal, hora, equipo, valor),
               jul |> select(periodo, gas, run, nominal, hora, equipo, valor),
               nov |> select(periodo, gas, run, nominal, hora, equipo, valor)) |>
  mutate(periodo = factor(periodo, PERIODOS), gas = factor(gas, c("O3", "NO", "NO2", "CO", "SO2")),
         unidad = ifelse(gas == "CO", "µmol/mol", "nmol/mol"))
guardar(h, "S0_datos_horarios.csv")
cat("\nHoras por periodo, gas y equipo:\n"); print(count(h, periodo, gas, equipo) |> pivot_wider(names_from = equipo, values_from = n))

# =====================================================================
# 2. Estadística descriptiva por equipo y nivel
# =====================================================================
desc <- h |> group_by(periodo, gas, unidad, run, nominal, equipo) |>
  summarise(n = n(), media = mean(valor), de = sd(valor), .groups = "drop")
guardar(desc, "S1_descriptiva_por_nivel.csv")

# =====================================================================
# 3. Referencia: lecturas y estabilidad por nivel
#    El nivel nominal solo identifica el nivel; no se compara la referencia con él.
# =====================================================================
ref <- h |> filter(equipo == "Referencia", run > 1)
ref_res <- ref |> group_by(periodo, gas, unidad, run, nominal) |>
  summarise(n = n(), ref_media = mean(valor), ref_de = sd(valor), ref_rango = diff(range(valor)), .groups = "drop")
guardar(ref_res, "S2_referencia_por_nivel.csv")


# =====================================================================
# 4. Participantes frente a la referencia (misma hora)
# =====================================================================
dif <- h |> filter(run > 1) |> select(periodo, gas, run, nominal, hora, equipo, valor) |>
  pivot_wider(names_from = equipo, values_from = valor) |>
  pivot_longer(c(Invitado1, Invitado2), names_to = "participante", values_to = "x") |> filter(!is.na(x)) |>
  mutate(D = x - Referencia, Dpct = 100 * D / Referencia) |>
  group_by(periodo, gas, run, participante) |> filter(n() >= 3) |> ungroup()   # se excluye el nivel alto de NO2 de julio (solo 2 h)

# t pareada por nivel: ¿la diferencia media con la referencia es distinta de cero?
t_ref <- dif |> group_by(periodo, gas, participante, run, nominal) |> group_modify(function(g, k) {
  tt <- if (nrow(g) >= 3) t.test(g$D) else NULL
  tibble(n = nrow(g), ref = mean(g$Referencia), x = mean(g$x), D = mean(g$D), de_D = sd(g$D), Dpct = mean(g$Dpct),
         t = if (is.null(tt)) NA else unname(tt$statistic), p = if (is.null(tt)) NA else tt$p.value) }) |> ungroup()
guardar(t_ref, "S4_participante_vs_referencia_t_pareada.csv")

# ANOVA de una vía: ¿la diferencia relativa cambia con el nivel? (por participante, ronda y gas)
anova_niv <- dif |> group_by(periodo, gas, participante) |> group_modify(function(g, k) {
  s <- summary(aov(Dpct ~ factor(nominal), data = g))[[1]]
  tibble(n = nrow(g), Dpct_media = mean(g$Dpct), Dpct_min = min(tapply(g$Dpct, g$nominal, mean)),
         Dpct_max = max(tapply(g$Dpct, g$nominal, mean)), F = s$`F value`[1], gl1 = s$Df[1], gl2 = s$Df[2], p = s$`Pr(>F)`[1]) }) |> ungroup()
guardar(anova_niv, "S5_anova_Dpct_entre_niveles.csv")

# =====================================================================
# 5. Comportamiento entre rondas (O3, mismo laboratorio): cambio de D% medio por nivel
# =====================================================================
o3 <- dif |> filter(gas == "O3")
entre <- bind_rows(
  o3 |> filter(participante == "Invitado2", periodo %in% c("Abr–may", "Nov")) |> mutate(antes = "Abr–may"),
  o3 |> filter(participante == "Invitado1", periodo %in% c("Jul", "Nov"))     |> mutate(antes = "Jul")) |>
  group_by(participante, antes, nominal) |> group_modify(function(g, k) {
    a <- g$Dpct[g$periodo != "Nov"]; b <- g$Dpct[g$periodo == "Nov"]
    tibble(Dpct_antes = mean(a), Dpct_nov = mean(b), cambio = mean(b) - mean(a)) }) |>
  ungroup() |> arrange(participante, desc(nominal))
guardar(entre, "S6_o3_cambio_entre_rondas.csv")

# Noviembre: los dos participantes midieron a la vez -> t pareada Invitado1 − Invitado2
nov12 <- dif |> filter(periodo == "Nov") |> select(run, nominal, hora, participante, x) |>
  pivot_wider(names_from = participante, values_from = x) |> mutate(d = Invitado1 - Invitado2) |>
  group_by(nominal) |> summarise(n = n(), Invitado1 = mean(Invitado1), Invitado2 = mean(Invitado2), dif = mean(d),
                                 t = unname(t.test(d)$statistic), p = t.test(d)$p.value) |> arrange(desc(nominal))
guardar(nov12, "S7_nov_invitado1_vs_invitado2_t_pareada.csv")

# =====================================================================
# 5b. Puntajes de desempeño z (método «Expertos» de pt_app para σ_pt)
#     x_pt = media de la referencia en el nivel (3 promedios horarios)
#     x    = media del participante en el nivel
#     σ_pt = a·x_pt + b (modelo de expertos de pt_app; para O3 es el de ERLAP: 0,020·x_pt + 1)
#     z    = (x − x_pt)/σ_pt ; |z| ≤ 2 satisfactorio; 2 < |z| < 3 cuestionable; |z| ≥ 3 no satisfactorio
#     Se usa z porque la incertidumbre de la referencia es despreciable frente a σ_pt (ISO 13528: u ≤ 0,3·σ_pt).
#     Comprobación con los datos: u_ref = desviación de los promedios horarios de la referencia / √n.
# =====================================================================
SIGMA <- tibble(gas = c("SO2", "CO", "O3", "NO", "NO2"), a = c(0.022, 0.024, 0.020, 0.024, 0.028), b = c(1.0, 0.100, 1.0, 1.0, 1.4))
pz <- h |> select(periodo, gas, run, nominal, hora, equipo, valor) |>
  pivot_wider(names_from = equipo, values_from = valor) |>
  pivot_longer(c(Invitado1, Invitado2), names_to = "participante", values_to = "x") |> filter(!is.na(x)) |>
  group_by(periodo, gas, run, nominal, participante) |> filter(n() >= 3 | run == 1) |>
  summarise(x_pt = mean(Referencia), u_ref = sd(Referencia) / sqrt(n()), x = mean(x), .groups = "drop") |>
  mutate(gas_chr = as.character(gas)) |> left_join(SIGMA, by = c("gas_chr" = "gas")) |>
  mutate(sigma_pt = a * x_pt + b, u_ref_sobre_sigma = u_ref / sigma_pt, z = (x - x_pt) / sigma_pt,
         evaluacion = as.character(cut(abs(z), c(-Inf, 2, 3, Inf), c("Satisfactorio", "Cuestionable", "No satisfactorio")))) |>
  select(periodo, gas, participante, run, nominal, x_pt, x, sigma_pt, u_ref, u_ref_sobre_sigma, z, evaluacion)
guardar(pz, "S8_puntajes_z.csv")
cat("Incertidumbre de la referencia frente a σ_pt (niveles con gas): u_ref/σ_pt máximo =",
    round(max(pz$u_ref_sobre_sigma, na.rm = TRUE), 3), "(criterio ≤ 0,3)\n")

# Resumen por ronda, gas y participante
pz_res <- pz |> group_by(periodo, gas, participante) |>
  summarise(n = n(), z_media = mean(z), z_abs_media = mean(abs(z)), z_max_abs = max(abs(z)),
            satisfactorios = sum(evaluacion == "Satisfactorio"), .groups = "drop")
guardar(pz_res, "S9_puntajes_z_resumen.csv")

# ANOVA de una vía: ¿z cambia entre niveles con gas? (z horario: cada hora del participante frente a x_pt del nivel)
zh <- dif |> mutate(gas_chr = as.character(gas)) |> left_join(SIGMA, by = c("gas_chr" = "gas")) |>
  group_by(periodo, gas, run, participante) |> mutate(x_pt = mean(Referencia)) |> ungroup() |>
  mutate(z_h = (x - x_pt) / (a * x_pt + b))
anova_z <- zh |> group_by(periodo, gas, participante) |> group_modify(function(g, k) {
  s <- summary(aov(z_h ~ factor(nominal), data = g))[[1]]
  tibble(F = s$`F value`[1], gl1 = s$Df[1], gl2 = s$Df[2], p = s$`Pr(>F)`[1]) }) |> ungroup()
guardar(anova_z, "S10_anova_z_entre_niveles.csv")

# Entre rondas (O3, mismo participante): z por nivel antes y en noviembre, t pareada sobre los niveles
zr <- bind_rows(
  pz |> filter(gas == "O3", participante == "Invitado2", periodo %in% c("Abr–may", "Nov")) |> mutate(ronda_previa = "Abr–may"),
  pz |> filter(gas == "O3", participante == "Invitado1", periodo %in% c("Jul", "Nov"))     |> mutate(ronda_previa = "Jul")) |>
  mutate(cuando = ifelse(periodo == "Nov", "nov", "antes")) |>
  select(participante, ronda_previa, nominal, cuando, z) |> pivot_wider(names_from = cuando, values_from = z) |>
  mutate(cambio = nov - antes) |> arrange(participante, desc(nominal))
guardar(zr, "S11_o3_z_entre_rondas.csv")
zr_t <- zr |> group_by(participante) |> summarise(n_niveles = n(), cambio_medio = mean(cambio),
  t = unname(t.test(nov, antes, paired = TRUE)$statistic), p = t.test(nov, antes, paired = TRUE)$p.value)
guardar(zr_t, "S12_o3_z_entre_rondas_t_pareada.csv")

# Noviembre: Invitado2 frente a Invitado1 (t pareada sobre los cinco niveles)
zn <- pz |> filter(periodo == "Nov") |> select(nominal, participante, z) |> pivot_wider(names_from = participante, values_from = z)
zn_t <- tibble(dif_media = mean(zn$Invitado2 - zn$Invitado1), t = unname(t.test(zn$Invitado2, zn$Invitado1, paired = TRUE)$statistic),
               p = t.test(zn$Invitado2, zn$Invitado1, paired = TRUE)$p.value)
guardar(zn_t, "S13_nov_z_invitado2_vs_invitado1.csv")

# =====================================================================
# 6. Figuras
# =====================================================================
COL <- c(Referencia = "#4a4a4a", Invitado1 = "#257de0", Invitado2 = "#f47230")
COL_P <- c("Abr–may" = "#8fb8e8", Jul = "#257de0", Nov = "#0b3f7a")
tema <- theme_minimal(base_size = 11) +
  theme(panel.grid.minor = element_blank(), panel.grid.major.x = element_blank(),
        panel.grid.major.y = element_line(colour = "#e6e6e6", linewidth = .3), legend.position = "top", legend.title = element_blank(),
        strip.text = element_text(face = "bold", hjust = 0), plot.title = element_text(face = "bold", size = 12),
        plot.subtitle = element_text(colour = "#666666"), axis.title = element_text(colour = "#666666"), plot.title.position = "plot")
niv_f <- function(x) factor(x, sort(unique(x), decreasing = TRUE))

# F1. O3: lectura de cada equipo por nivel y ronda
f1 <- h |> filter(gas == "O3", run > 1) |>
  mutate(niv = factor(paste(nominal, "nmol/mol"), paste(c(180, 120, 80, 40), "nmol/mol")), equipo = factor(equipo, names(COL)))
p1 <- ggplot(f1, aes(periodo, valor, colour = equipo)) +
  geom_point(size = 2, alpha = .5, position = position_dodge(width = .6)) +
  stat_summary(fun = mean, geom = "point", shape = 95, size = 9, position = position_dodge(width = .6)) +
  facet_wrap(~niv, nrow = 1, scales = "free_y") + scale_colour_manual(values = COL) +
  labs(title = "O₃: lectura de la referencia y de los participantes en cada ronda",
       subtitle = "Puntos: promedios horarios. Barra: media del nivel. Escala vertical propia de cada nivel.", x = NULL, y = "nmol/mol") + tema
ggsave(file.path(OUT, "figuras", "S_fig1_o3_lecturas_por_ronda.png"), p1, width = 9, height = 3.8, dpi = 200, bg = "white")

# F2. O3: diferencia relativa de cada participante frente a la referencia, por ronda
f2 <- o3 |> mutate(niv = niv_f(nominal))
p2 <- ggplot(f2, aes(niv, Dpct, colour = participante)) + geom_hline(yintercept = 0, colour = "#999999", linewidth = .4) +
  geom_point(size = 2, alpha = .5, position = position_dodge(width = .5)) +
  stat_summary(fun = mean, geom = "point", shape = 95, size = 9, position = position_dodge(width = .5)) +
  facet_wrap(~periodo, nrow = 1) + scale_colour_manual(values = COL) +
  labs(title = "O₃: diferencia de cada participante frente a la referencia",
       subtitle = "Puntos: promedios horarios. Barra: media del nivel.", x = "Nivel nominal (nmol/mol)", y = "100·(participante − ref)/ref (%)") + tema
ggsave(file.path(OUT, "figuras", "S_fig2_o3_participantes_por_ronda.png"), p2, width = 9, height = 3.8, dpi = 200, bg = "white")

# F3. Otros gases (abril-mayo y julio)
f3 <- dif |> filter(gas != "O3") |> mutate(gas = factor(gas, c("NO", "NO2", "CO", "SO2"), c("NO", "NO₂", "CO", "SO₂")),
                                           nivel = factor(run - 1, 1:4, c("Alto", "Medio-alto", "Medio-bajo", "Bajo")),
                                           quien = paste0(participante, " · ", periodo))
p3 <- ggplot(f3, aes(nivel, Dpct, colour = quien)) + geom_hline(yintercept = 0, colour = "#999999", linewidth = .4) +
  geom_point(size = 2, alpha = .5, position = position_dodge(width = .5)) +
  stat_summary(fun = mean, geom = "point", shape = 95, size = 9, position = position_dodge(width = .5)) +
  facet_wrap(~gas, nrow = 1) + scale_colour_manual(values = c("Invitado2 · Abr–may" = "#f47230", "Invitado1 · Jul" = "#257de0")) +
  labs(title = "NO, NO₂, CO y SO₂: diferencia de cada participante frente a la referencia",
       subtitle = "Niveles de mayor a menor concentración. Puntos: promedios horarios. Barra: media del nivel.",
       x = NULL, y = "100·(participante − ref)/ref (%)") + tema + theme(axis.text.x = element_text(angle = 30, hjust = 1))
ggsave(file.path(OUT, "figuras", "S_fig3_otros_gases.png"), p3, width = 9, height = 4, dpi = 200, bg = "white")


# F4. Puntajes z por gas, nivel y ronda
f4 <- pz |> mutate(quien = paste0(participante, " · ", periodo),
                   gas = factor(gas, c("O3", "NO", "NO2", "CO", "SO2"), c("O₃", "NO", "NO₂", "CO", "SO₂")),
                   nivel = factor(run, 1:5, c("Cero", "Alto", "Medio-alto", "Medio-bajo", "Bajo")))
p4 <- ggplot(f4, aes(nivel, z, colour = quien, shape = quien)) +
  annotate("rect", xmin = -Inf, xmax = Inf, ymin = -2, ymax = 2, fill = "#eef3f3") +
  geom_hline(yintercept = 0, colour = "#999999", linewidth = .4) +
  geom_hline(yintercept = c(-2, 2), colour = "#c2703d", linewidth = .4, linetype = "dashed") +
  geom_point(size = 2.6, position = position_dodge(width = .5)) +
  facet_wrap(~gas, nrow = 1) +
  scale_colour_manual(values = c("Invitado2 · Abr–may" = "#e3b48f", "Invitado1 · Jul" = "#9cc5c2", "Invitado1 · Nov" = "#0e7c80", "Invitado2 · Nov" = "#c2703d")) +
  scale_shape_manual(values = c("Invitado2 · Abr–may" = 17, "Invitado1 · Jul" = 17, "Invitado1 · Nov" = 16, "Invitado2 · Nov" = 16)) +
  scale_y_continuous(limits = c(-3, 3), breaks = -3:3) +
  labs(title = "Puntajes z por gas, nivel y ronda", subtitle = "Franja: zona satisfactoria (|z| ≤ 2).", x = NULL, y = "z") +
  tema + theme(axis.text.x = element_text(angle = 30, hjust = 1))
ggsave(file.path(OUT, "figuras", "S_fig4_puntajes_z.png"), p4, width = 10, height = 4, dpi = 200, bg = "white")

# =====================================================================
# 7. Salida en consola (para redactar el subinforme)
# =====================================================================
r <- function(x) as.data.frame(mutate(x, across(where(is.numeric), ~ round(.x, 3))))
cat("\n== S1 descriptiva ==\n");                print(r(desc), row.names = FALSE)
cat("\n== S2 referencia por nivel ==\n");      print(r(ref_res), row.names = FALSE)
cat("\n== S4 participante vs referencia ==\n"); print(r(t_ref), row.names = FALSE)
cat("\n== S5 ANOVA D% entre niveles ==\n");     print(r(anova_niv), row.names = FALSE)
cat("\n== S6 O3 entre rondas ==\n");            print(r(entre), row.names = FALSE)
cat("\n== S7 Nov Invitado1 vs Invitado2 ==\n"); print(r(nov12), row.names = FALSE)
cat("\n== S8 puntajes ==\n");                   print(r(pz), row.names = FALSE)
cat("\n== S9 resumen puntajes ==\n");           print(r(pz_res), row.names = FALSE)
cat("\n== S10 ANOVA z entre niveles ==\n");     print(r(anova_z), row.names = FALSE)
cat("\n== S11 z entre rondas ==\n");            print(r(zr), row.names = FALSE)
cat("\n== S12 t pareada entre rondas ==\n");    print(r(zr_t), row.names = FALSE)
cat("\n== S13 Nov Invitado2 vs Invitado1 ==\n"); print(r(zn_t), row.names = FALSE)
