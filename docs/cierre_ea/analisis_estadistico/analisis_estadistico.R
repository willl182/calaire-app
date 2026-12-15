# Subinforme de análisis estadístico · rondas R1 a R4 · proyecto 61134
# Unidad de análisis: promedio horario (bloque de 60 min) de cada analizador.
# Ejecutar desde la raíz de calaire-app: Rscript docs/cierre_ea/analisis_estadistico/analisis_estadistico.R
suppressPackageStartupMessages({library(dplyr); library(tidyr); library(ggplot2); library(readr)})
options(width = 200, dplyr.summarise.inform = FALSE)
PT  <- "../pt_app/data_use_cases/data/processed"
OUT <- "docs/cierre_ea/analisis_estadistico"
wr  <- function(x, f) write_csv(x, file.path(OUT, "tablas", f), na = "")

# ---------- 1. Tabla horaria unificada ----------
leer_h <- function(fp, fr, sesion, lab) {
  p <- read_csv(file.path(PT, fp), show_col_types = FALSE) |> transmute(pollutant, run, hour_start, x = mean_value, nominal = parse_number(level))
  r <- read_csv(file.path(PT, fr), show_col_types = FALSE) |> select(pollutant, run, hour_start, ref = mean_value)
  inner_join(p, r, by = c("pollutant", "run", "hour_start")) |> mutate(sesion = sesion, lab = lab)
}
r12 <- bind_rows(
  leer_h("h_ronda_1_p_ronda.csv",  "h_ronda_1_r.csv",  "R1", "Invitado2"),
  leer_h("h_ronda_2a_p_ronda.csv", "h_ronda_2a_r.csv", "R2", "Invitado2"),
  leer_h("h_ronda_2b_p_ronda.csv", "h_ronda_2b_r.csv", "R2", "Invitado2"),
  leer_h("h_ronda_2c_p_ronda.csv", "h_ronda_2c_r.csv", "R2", "Invitado2")) |>
  group_by(sesion, pollutant, run) |> arrange(hour_start, .by_group = TRUE) |> mutate(hora = row_number()) |> ungroup() |>
  select(-hour_start)

largo3 <- function(f, nm) read_csv(f, show_col_types = FALSE) |> select(pollutant, run, d1, d2, d3) |>
  pivot_longer(d1:d3, names_to = "hora", values_to = nm, names_prefix = "d", names_transform = as.integer) |> filter(!is.na(.data[[nm]]))
r3 <- inner_join(largo3("data/3-pt.csv", "x"), largo3("data/3-ref.csv", "ref"), by = c("pollutant", "run", "hora")) |>
  mutate(sesion = "R3", lab = "Invitado1", nominal = NA_real_)

h4 <- read_csv("data/ultima_ronda/horarios_borrador.csv", show_col_types = FALSE) |>
  transmute(pollutant, run, hour_start, id = participant_id, v = mean_value, sdmin = sd_value,
            sesion = ifelse(sesion == "2026-11-25", "R4a", "R4b"))
r4ref <- h4 |> filter(id == "ref") |> select(sesion, pollutant, run, hour_start, ref = v)
r4 <- h4 |> filter(id != "ref") |> mutate(lab = ifelse(id == "p1", "Invitado1", "Invitado2")) |>
  inner_join(r4ref, by = c("sesion", "pollutant", "run", "hour_start")) |>
  group_by(sesion, lab, run) |> arrange(hour_start, .by_group = TRUE) |> mutate(hora = row_number()) |> ungroup() |>
  select(pollutant, run, hora, x = v, ref, sesion, lab, sdmin) |> mutate(nominal = NA_real_)

d <- bind_rows(r12, r3, r4) |>
  mutate(gas = toupper(pollutant), D = x - ref, Dpct = ifelse(run == 1, NA, 100 * D / ref),
         ronda = substr(sesion, 1, 2)) |>
  group_by(sesion, gas, run) |> mutate(nominal = ifelse(is.na(nominal), ifelse(run == 1, 0, round(mean(ref))), nominal)) |> ungroup()
# niveles nominales de O3 (iguales en R2, R3 y R4)
# R3: niveles nominales del informe operativo EA-PP2026-R3, apartados 8.2 y 8.3
d <- d |> mutate(nominal = case_when(sesion == "R3" & gas == "NO"  ~ c(0, 179, 119, 80, 41)[run],
                                     sesion == "R3" & gas == "NO2" ~ c(0, 144, 112, 64, 32)[run], TRUE ~ nominal))
d <- d |> mutate(nominal = ifelse(gas == "O3", c(0, 180, 120, 80, 40)[run], nominal),
                 nivel = factor(run, levels = 1:5, labels = c("N1 cero", "N2", "N3", "N4", "N5")))
wr(d |> select(sesion, gas, lab, run, nominal, hora, ref, x, D, Dpct), "00_datos_horarios.csv")
cat("Filas horarias:", nrow(d), "\n"); print(count(d, sesion, gas, lab))

# ---------- 2. Prueba t pareada participante vs referencia, por nivel ----------
tpar <- function(D) { n <- length(D)
  if (n < 2) return(tibble(n = n, D_media = mean(D), D_sd = NA, t = NA, gl = NA, p = NA, ic_inf = NA, ic_sup = NA))
  tt <- t.test(D)
  tibble(n = n, D_media = mean(D), D_sd = sd(D), t = unname(tt$statistic), gl = unname(tt$parameter), p = tt$p.value,
         ic_inf = tt$conf.int[1], ic_sup = tt$conf.int[2]) }
t_nivel <- d |> group_by(sesion, gas, lab, run, nominal) |>
  summarise(ref_media = mean(ref), x_media = mean(x), Dpct_media = mean(Dpct), tpar(D), .groups = "drop") |>
  group_by(sesion, gas, lab) |> mutate(p_holm = p.adjust(p, "holm")) |> ungroup()
wr(t_nivel, "01_t_pareada_por_nivel.csv")

# ---------- 3. Entre niveles: ANOVA de un factor y t por pares (Holm) ----------
dn <- d |> filter(run > 1)
aov1 <- function(df, y) { m <- aov(reformulate("nivel", y), data = droplevels(df)); s <- summary(m)[[1]]
  sw <- if (nrow(df) >= 3 && sd(residuals(m)) > 0) shapiro.test(residuals(m))$p.value else NA
  kw <- kruskal.test(reformulate("nivel", y), data = droplevels(df))$p.value
  tibble(variable = y, n = nrow(df), gl1 = s$Df[1], gl2 = s$Df[2], F = s$`F value`[1], p = s$`Pr(>F)`[1],
         eta2 = s$`Sum Sq`[1] / sum(s$`Sum Sq`), s_resid = sqrt(s$`Mean Sq`[2]), p_shapiro = sw, p_kruskal = kw) }
anova_niveles <- dn |> group_by(sesion, gas, lab) |> group_modify(~ bind_rows(aov1(.x, "D"), aov1(.x, "Dpct"))) |> ungroup()
wr(anova_niveles, "02_anova_entre_niveles.csv")

pares <- dn |> group_by(sesion, gas, lab) |> group_modify(function(df, k) {
  df <- droplevels(df); out <- list()
  for (y in c("D", "Dpct")) { pt <- pairwise.t.test(df[[y]], df$nivel, p.adjust.method = "holm", pool.sd = TRUE)$p.value
    mu <- tapply(df[[y]], df$nivel, mean)
    out[[y]] <- as.data.frame(as.table(pt)) |> filter(!is.na(Freq)) |>
      transmute(variable = y, nivel_a = as.character(Var2), nivel_b = as.character(Var1),
                dif_a_menos_b = as.numeric(mu[nivel_a] - mu[nivel_b]), p_holm = Freq) }
  bind_rows(out) }) |> ungroup()
wr(pares, "03_t_pares_entre_niveles.csv")

# Sesgo relativo global (todas las horas con gas) y linealidad x = a + b·ref
global <- dn |> group_by(sesion, gas, lab) |> group_modify(function(df, k) {
  tt <- t.test(df$Dpct); m <- lm(x ~ ref, data = bind_rows(df, d |> semi_join(k, by = names(k)) |> filter(run == 1)))
  ci <- confint(m); tibble(n_horas = nrow(df), Dpct_media = mean(df$Dpct), Dpct_sd = sd(df$Dpct), t = unname(tt$statistic),
    gl = unname(tt$parameter), p = tt$p.value, ic_inf = tt$conf.int[1], ic_sup = tt$conf.int[2],
    intercepto = coef(m)[1], int_inf = ci[1, 1], int_sup = ci[1, 2], pendiente = coef(m)[2], pend_inf = ci[2, 1], pend_sup = ci[2, 2],
    s_resid = sigma(m), r2 = summary(m)$r.squared) }) |> ungroup() |> mutate(p_holm = p.adjust(p, "holm"))
wr(global, "04_sesgo_global_y_linealidad.csv")

# ---------- 4. Mismo laboratorio en dos participaciones ----------
# 4a. Invitado2: R1 (CO, SO2) frente a R2 (O3, NO, NO2) -> solo comparable en sesgo relativo
i2 <- dn |> filter(lab == "Invitado2", ronda %in% c("R1", "R2")) |> mutate(gas = factor(gas, c("CO", "SO2", "O3", "NO", "NO2")))
m_gas <- aov(Dpct ~ gas, data = i2); tuk <- TukeyHSD(m_gas)$gas
tt12 <- t.test(Dpct ~ ronda, data = i2)
gm <- i2 |> group_by(ronda, gas) |> summarise(g = mean(Dpct), .groups = "drop")   # medias por gas (n = 2 y 3)
r1r2 <- list(
  anova = as.data.frame(summary(m_gas)[[1]]) |> tibble::rownames_to_column("fuente"),
  anova2 = as.data.frame(summary(aov(Dpct ~ gas + nivel, data = i2))[[1]]) |> tibble::rownames_to_column("fuente"),
  tukey = as.data.frame(tuk) |> tibble::rownames_to_column("par"),
  welch = tibble(media_R1 = tt12$estimate[1], media_R2 = tt12$estimate[2], t = tt12$statistic, gl = tt12$parameter, p = tt12$p.value,
                 ic_inf = tt12$conf.int[1], ic_sup = tt12$conf.int[2]),
  abs = { ta <- t.test(abs(Dpct) ~ ronda, data = i2); tibble(absmedia_R1 = ta$estimate[1], absmedia_R2 = ta$estimate[2], t = ta$statistic, gl = ta$parameter, p = ta$p.value) },
  kruskal = tibble(p_kruskal_gas = kruskal.test(Dpct ~ gas, data = i2)$p.value, p_shapiro = shapiro.test(residuals(m_gas))$p.value,
                   p_bartlett = bartlett.test(Dpct ~ gas, data = i2)$p.value))
wr(r1r2$anova, "05a_invitado2_R1R2_anova_gas.csv"); wr(r1r2$tukey, "05b_invitado2_R1R2_tukey.csv")
wr(bind_cols(r1r2$welch, r1r2$kruskal), "05c_invitado2_R1_vs_R2_welch.csv")

# 4b/4c. O3: participación anterior frente a R4 (mismo laboratorio)
o3 <- dn |> filter(gas == "O3")
comp_rondas <- function(labn, s_prev) {
  df <- o3 |> filter(lab == labn, sesion %in% c(s_prev, "R4a", "R4b"))
  por_nivel <- bind_rows(lapply(c("R4a", "R4b"), function(s4) df |> filter(sesion %in% c(s_prev, s4)) |> group_by(run, nominal) |>
    group_modify(function(g, k) { a <- g$D[g$sesion == s_prev]; b <- g$D[g$sesion == s4]; ap <- g$Dpct[g$sesion == s_prev]; bp <- g$Dpct[g$sesion == s4]
      if (length(b) < 2) return(tibble())
      tt <- t.test(a, b); tp <- t.test(ap, bp)
      tibble(lab = labn, previa = s_prev, r4 = s4, n_prev = length(a), n_r4 = length(b), D_prev = mean(a), D_r4 = mean(b), dif = mean(a) - mean(b),
             t = tt$statistic, gl = tt$parameter, p = tt$p.value, ic_inf = tt$conf.int[1], ic_sup = tt$conf.int[2],
             Dpct_prev = mean(ap), Dpct_r4 = mean(bp), p_Dpct = tp$p.value) }) |> ungroup()))
  dos <- bind_rows(lapply(c("R4a", "R4b"), function(s4) { g <- df |> filter(sesion %in% c(s_prev, s4)) |> group_by(run) |> filter(n_distinct(sesion) == 2) |> ungroup() |> droplevels()
    bind_rows(lapply(c("D", "Dpct"), function(y) { s <- summary(aov(reformulate("sesion * nivel", y), data = g))[[1]]
      as.data.frame(s) |> tibble::rownames_to_column("fuente") |> mutate(lab = labn, contraste = paste(s_prev, "vs", s4), variable = y, .before = 1) })) }))
  list(por_nivel = por_nivel, dos = dos)
}
c2 <- comp_rondas("Invitado2", "R2"); c1 <- comp_rondas("Invitado1", "R3")
entre_rondas <- bind_rows(c2$por_nivel, c1$por_nivel) |> group_by(lab, r4) |> mutate(p_holm = p.adjust(p, "holm")) |> ungroup()
wr(entre_rondas, "06_o3_participacion_previa_vs_R4_t_welch.csv")
anova2 <- bind_rows(c2$dos, c1$dos) |> mutate(fuente = trimws(fuente)); wr(anova2, "07_o3_anova_dos_factores_ronda_nivel.csv")

# ---------- 5. R4: Invitado1 vs Invitado2 (simultáneos) y sesión 25 vs 26-27 ----------
w4 <- d |> filter(ronda == "R4") |> select(sesion, run, nominal, hora, lab, x, ref) |> pivot_wider(names_from = lab, values_from = x) |>
  mutate(dif = Invitado1 - Invitado2)
r4_labs <- w4 |> group_by(sesion, run, nominal) |> summarise(tpar(dif), .groups = "drop") |> group_by(sesion) |> mutate(p_holm = p.adjust(p, "holm")) |> ungroup()
wr(r4_labs, "08_R4_invitado1_vs_invitado2_t_pareada.csv")
g4 <- dn |> filter(ronda == "R4") |> droplevels()
r4_aov  <- as.data.frame(summary(aov(Dpct ~ lab * nivel + sesion, data = g4))[[1]]) |> tibble::rownames_to_column("fuente") |> mutate(modelo = "R4a+R4b", .before = 1)
r4b_aov <- as.data.frame(summary(aov(Dpct ~ lab * nivel + Error(factor(paste(run, hora))), data = filter(g4, sesion == "R4b")))[[2]][[1]]) |>
  tibble::rownames_to_column("fuente") |> mutate(modelo = "R4b, horas como bloque", .before = 1)
wr(bind_rows(r4_aov, r4b_aov), "09_R4_anova_lab_nivel.csv")
# sensibilidad: R4a sin la hora inestable de Invitado1 (180 nmol/mol, hora 1, s minuto a minuto = 25,7)
sens <- d |> filter(sesion == "R4a", lab == "Invitado1", run == 2) |> summarise(D_3h = mean(D), D_sin_h1 = mean(D[hora > 1]), s_min_h1 = sdmin[hora == 1])
wr(sens, "10_R4a_sensibilidad_hora_inestable.csv")

# ---------- 6. Referencia frente a nominal (O3) entre rondas ----------
refo3 <- d |> filter(gas == "O3", run > 1) |> distinct(sesion, run, nominal, hora, ref) |> mutate(desv = ref - nominal, desv_pct = 100 * desv / nominal)
ref_res <- refo3 |> group_by(run, nominal) |> group_modify(function(g, k) { s <- summary(aov(desv ~ sesion, data = g))[[1]]
  bind_cols(g |> group_by(sesion) |> summarise(m = mean(desv)) |> pivot_wider(names_from = sesion, values_from = m, names_prefix = "desv_"),
            tibble(F = s$`F value`[1], gl1 = s$Df[1], gl2 = s$Df[2], p = s$`Pr(>F)`[1])) }) |> ungroup()
wr(ref_res, "11_o3_referencia_vs_nominal_anova_rondas.csv")

# ---------- 6b. R4: fotómetro del T700U frente a los tres analizadores ----------
t7 <- bind_rows(lapply(list.files("Datos T700U prueba piloto", "^O3_ACT", full.names = TRUE), function(f)
  read_csv(f, col_names = c("t", "o3"), skip = 1, col_types = "cc"))) |>
  mutate(t = as.POSIXct(t, format = "%m/%d/%Y %H:%M:%S", tz = "UTC"), o3 = suppressWarnings(as.numeric(o3))) |> filter(!is.na(o3))
iv <- read_csv("data/ultima_ronda/intervalos_provisionales.csv", show_col_types = FALSE) |>
  mutate(fin = as.POSIXct(fin, tz = "UTC"), sesion = ifelse(sesion == "2026-11-25", "R4a", "R4b")) |> select(sesion, run = corrida, fin)
hh <- h4 |> filter(id == "ref") |> mutate(ini = as.POSIXct(hour_start, tz = "UTC")) |> left_join(iv, by = c("sesion", "run")) |>
  rowwise() |> mutate(t700 = mean(t7$o3[t7$t >= ini & t7$t < ini + 3600 & t7$t <= fin]), n_t700 = sum(t7$t >= ini & t7$t < ini + 3600 & t7$t <= fin)) |> ungroup() |>
  group_by(sesion, run) |> arrange(ini, .by_group = TRUE) |> mutate(hora = row_number()) |> ungroup() |> select(sesion, run, hora, t700, n_t700)
t700 <- d |> filter(ronda == "R4") |> select(sesion, run, nominal, hora, lab, x, ref) |> pivot_wider(names_from = lab, values_from = x) |>
  left_join(hh, by = c("sesion", "run", "hora")) |> filter(!is.na(t700))
t700_res <- t700 |> pivot_longer(c(ref, Invitado1, Invitado2), names_to = "equipo", values_to = "v") |> mutate(dif = v - t700) |>
  group_by(sesion, run, nominal, equipo) |> summarise(t700_media = mean(t700), tpar(dif), .groups = "drop") |>
  group_by(sesion, equipo) |> mutate(p_holm = p.adjust(p, "holm")) |> ungroup()
wr(t700_res, "12_R4_analizadores_vs_fotometro_T700U.csv")
t700_lm <- t700 |> pivot_longer(c(ref, Invitado1, Invitado2), names_to = "equipo", values_to = "v") |> group_by(sesion, equipo) |>
  group_modify(function(g, k) { m <- lm(v ~ t700, g); ci <- confint(m)
    tibble(n = nrow(g), intercepto = coef(m)[1], int_inf = ci[1, 1], int_sup = ci[1, 2], pendiente = coef(m)[2], pend_inf = ci[2, 1], pend_sup = ci[2, 2], s_resid = sigma(m)) }) |> ungroup()
wr(t700_lm, "13_R4_regresion_vs_T700U.csv")

# ---------- 7. Figuras ----------
col <- c(Invitado1 = "#257de0", Invitado2 = "#f47230")
tema <- theme_minimal(base_size = 11) + theme(panel.grid.minor = element_blank(), panel.grid.major.x = element_blank(),
  panel.grid.major.y = element_line(colour = "#e6e6e6", linewidth = .3), legend.position = "top", legend.title = element_blank(),
  strip.text = element_text(face = "bold", hjust = 0), plot.title = element_text(face = "bold", size = 12),
  plot.subtitle = element_text(colour = "#666666"), axis.title = element_text(colour = "#666666"), plot.title.position = "plot")
ses_lab <- c(R2 = "R2 · 30 abr", R3 = "R3 · 15 jul", R4a = "R4 · 25 nov", R4b = "R4 · 26–27 nov")
f1 <- o3 |> mutate(ses = factor(ses_lab[sesion], ses_lab), niv = factor(nominal, c(180, 120, 80, 40)))
f1m <- f1 |> group_by(ses, lab, niv) |> summarise(Dpct = mean(Dpct), .groups = "drop")
p1 <- ggplot(f1, aes(niv, Dpct, colour = lab)) + geom_hline(yintercept = 0, colour = "#666666", linewidth = .4) +
  geom_point(size = 2, alpha = .45, position = position_dodge(width = .5)) +
  geom_point(data = f1m, shape = 95, size = 9, position = position_dodge(width = .5)) +
  facet_wrap(~ses, nrow = 1) + scale_colour_manual(values = col) +
  labs(title = "O₃: desviación relativa del participante frente a la referencia", subtitle = "Puntos: promedios horarios. Barra: media del nivel.",
       x = "Nivel nominal (nmol/mol)", y = "D% = 100·(x − ref)/ref") + tema
ggsave(file.path(OUT, "figuras", "fig1_o3_Dpct_por_ronda.png"), p1, width = 9, height = 3.8, dpi = 200, bg = "white")

f2 <- dn |> filter(ronda %in% c("R1", "R2", "R3")) |> mutate(panel = paste0(ronda, " · ", lab), gas = factor(gas, c("CO", "SO2", "O3", "NO", "NO2")))
f2m <- f2 |> group_by(panel, lab, gas) |> summarise(Dpct = mean(Dpct), .groups = "drop")
p2 <- ggplot(f2, aes(gas, Dpct, colour = lab)) + geom_hline(yintercept = 0, colour = "#666666", linewidth = .4) +
  geom_point(size = 2, alpha = .45, position = position_jitter(width = .12, height = 0, seed = 1)) +
  geom_point(data = f2m, shape = 95, size = 10) + facet_grid(~panel, scales = "free_x", space = "free_x") +
  scale_colour_manual(values = col) +
  labs(title = "Desviación relativa por gas en las rondas individuales", subtitle = "Puntos: promedios horarios de los niveles con gas. Barra: media del gas.",
       x = NULL, y = "D% = 100·(x − ref)/ref") + tema
ggsave(file.path(OUT, "figuras", "fig2_Dpct_por_gas_R1_R3.png"), p2, width = 9, height = 3.8, dpi = 200, bg = "white")

f3 <- refo3 |> mutate(ses = factor(ses_lab[sesion], ses_lab), niv = factor(nominal, c(180, 120, 80, 40)))
p3 <- ggplot(f3, aes(niv, desv, shape = ses)) + geom_hline(yintercept = 0, colour = "#666666", linewidth = .4) +
  geom_point(size = 2.6, colour = "#257de0", alpha = .8, position = position_dodge(width = .6)) + scale_shape_manual(values = c(16, 17, 0, 15)) +
  labs(title = "O₃: lectura de la referencia menos el valor nominal", subtitle = "Promedios horarios por sesión.",
       x = "Nivel nominal (nmol/mol)", y = "ref − nominal (nmol/mol)") + tema
ggsave(file.path(OUT, "figuras", "fig3_o3_referencia_vs_nominal.png"), p3, width = 6.5, height = 3.6, dpi = 200, bg = "white")

# ---------- 8. Salida en consola ----------
f <- function(x) as.data.frame(mutate(x, across(where(is.numeric), ~ signif(.x, 4))))
cat("\n== 01 t pareada por nivel ==\n"); print(f(t_nivel))
cat("\n== 02 ANOVA entre niveles ==\n"); print(f(anova_niveles))
cat("\n== 03 pares significativos (p_holm<0.05) ==\n"); print(f(filter(pares, p_holm < .05)))
cat("\n== 04 global ==\n"); print(f(global))
cat("\n== 05 Invitado2 R1 vs R2 ==\n"); print(r1r2); print(as.data.frame(gm))
cat("\n== 06 previa vs R4 ==\n"); print(f(entre_rondas))
cat("\n== 07 ANOVA dos factores ==\n"); print(f(anova2))
cat("\n== 08 R4 labs ==\n"); print(f(r4_labs)); print(f(bind_rows(r4_aov, r4b_aov))); print(sens)
cat("\n== 11 ref vs nominal ==\n"); print(f(ref_res))
cat("\n== 12 vs T700U ==\n"); print(f(t700_res)); print(f(t700_lm))
