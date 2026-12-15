#!/usr/bin/env Rscript
# Compute draft level results using the existing pt_app calculation functions.
# Args: pt_app root, prepared data directory, interval CSV.
args <- commandArgs(trailingOnly = TRUE)
if (length(args) != 3) {
  stop("Uso: Rscript scripts/calcular-export-ronda.R ../pt_app data/ultima_ronda data/ultima_ronda/intervalos_provisionales.csv")
}
source(file.path(args[1], "R/preprocessing/hourly_averages.R"))
raw <- read.csv(file.path(args[2], "O3_consolidado_interno.csv"),
                check.names = FALSE, colClasses = "character")
blocks <- read.csv(args[3], stringsAsFactors = FALSE)
tz <- "America/Bogota"
raw$timestamp <- as.POSIXct(raw[[1]], format = "%Y-%m-%d %H:%M", tz = tz)
levels <- data.frame(pollutant = "o3", unit = "nmol/mol",
                     generator_col = "o3_gen_ppb")
hourly_all <- list()
summary_all <- list()
coverage_all <- list()

for (i in seq_len(nrow(blocks))) {
  block <- blocks[i, ]
  start <- as.POSIXct(block$inicio, format = "%Y-%m-%d %H:%M", tz = tz)
  end <- as.POSIXct(block$fin, format = "%Y-%m-%d %H:%M", tz = tz)
  stopifnot(!is.na(start), !is.na(end), start <= end)
  data <- raw[raw$timestamp >= start & raw$timestamp <= end, ]
  expected <- seq(start, end, by = "min")
  stopifnot(nrow(data) == length(expected), all(data$timestamp == expected))
  data$o3_gen_ppb <- block$nivel
  for (j in 1:3) {
    # Non-numeric status codes become NA only in calculation inputs.
    data$o3_calaire_ppb <- suppressWarnings(as.numeric(data[[j + 1]]))
    h <- compute_hourly_averages_ronda(data, levels, tz = tz)
    h$run <- block$corrida
    s <- summarise_reference_levels(h)
    participant <- c("ref", "p1", "p2")[j]
    h$participant_id <- participant
    h$sesion <- block$sesion
    h$estado <- "BORRADOR_INTERVALOS_INFERIDOS"
    s$participant_id <- participant
    s$sesion <- block$sesion
    hourly_all[[length(hourly_all) + 1]] <- h
    # pt_app import schema. Full measurement uncertainties remain unknown.
    summary_all[[length(summary_all) + 1]] <- data.frame(
      sesion = block$sesion, pollutant = "o3", run = block$corrida,
      level = paste0(block$nivel, "-nmol/mol"), participant_id = participant,
      replicate = j, sample_group = "A", d1 = s$mean_h1,
      d2 = s$mean_h2, d3 = s$mean_h3, mean_value = s$mean_value,
      sd_value = s$sd_value, u_value = NA_real_, k = NA_real_, u_exp = NA_real_
    )
    if (block$nivel != 0 && s$n_hours < 3) {
      # Retain available hourly data, but do not present a two-hour result
      # as a complete three-hour result.
      last <- length(summary_all)
      summary_all[[last]]$mean_value <- NA_real_
      summary_all[[last]]$sd_value <- NA_real_
    }
    coverage_all[[length(coverage_all) + 1]] <- data.frame(
      sesion = block$sesion, corrida = block$corrida, nivel = block$nivel,
      participant_id = participant, columna_origen = names(raw)[j + 1],
      inicio = block$inicio, fin = block$fin, minutos_disponibles = nrow(data),
      n_horas_validas = s$n_hours, minutos_por_bloque = paste(h$n, collapse = "|"),
      cumple_tres_horas = block$nivel == 0 || s$n_hours == 3,
      u_repetibilidad = s$u_value, estado = "BORRADOR_INTERVALOS_INFERIDOS"
    )
  }
}

summary <- do.call(rbind, summary_all)
write.csv(do.call(rbind, hourly_all), file.path(args[2], "horarios_borrador.csv"),
          row.names = FALSE, na = "NA")
write.csv(do.call(rbind, coverage_all), file.path(args[2], "control_calculos_borrador.csv"),
          row.names = FALSE, na = "NA")
for (session in unique(summary$sesion)) {
  result <- summary[summary$sesion == session, setdiff(names(summary), "sesion")]
  write.csv(result, file.path(args[2], paste0("pt_app_", session, "_BORRADOR.csv")),
            row.names = FALSE, na = "NA")
  message(session, ": ", nrow(result), " resultados por nivel (borrador)")
}
