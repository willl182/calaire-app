# F-PSEA-12 Datos oficiales consolidados para evaluacion de aptitud

**Codigo:** F-PSEA-12  
**Version:** 0  
**Tipo:** Formato maestro  
**Fuente base definida:** `ronda_1_completa.csv`  
**Aplicacion:** Dataset oficial consolidado para evaluacion de aptitud.

---

## 1. Objetivo

Formalizar el conjunto de datos oficial consolidado que se usa para la evaluacion de aptitud, integrando los datos de participantes, de referencia o de fuentes tecnicas necesarias para el analisis estadistico.

---

## 2. Alcance

Aplica al conjunto de datos consolidado posterior a la recepcion, exportacion y preprocesamiento. Este formato representa la base oficial para los calculos estadisticos, la evaluacion de desempeno y el informe final.

---

## 3. Documentos de referencia

- F-PSEA-09 Datos de participantes exportados para analisis PT
- F-PSEA-10 Registro de preprocesamiento de datos
- P-PSEA-07 Diseno estadistico
- F-PSEA-13 Informe final de resultados

---

## 4. Fuente de datos

La fuente definida es `ronda_1_completa.csv`, con el siguiente esquema observado:

| Campo | Descripcion |
|---|---|
| `pollutant` | Contaminante. |
| `level` | Nivel de concentracion. |
| `source` | Fuente del dato. |
| `run` | Corrida. |
| `unit` | Unidad. |
| `instrument` | Instrumento asociado. |
| `mean_h1` | Primer promedio horario. |
| `mean_h2` | Segundo promedio horario. |
| `mean_h3` | Tercer promedio horario. |
| `mean_value` | Promedio consolidado. |
| `sd_value` | Desviacion estandar. |
| `u_value` | Incertidumbre estandar u otra declarada. |
| `n_hours` | Numero de horas usadas. |
| `hour_starts` | Fechas/horas asociadas. |
| `participant_id` | Identificador de participante. |
| `tipo` | Tipo de dato: participante, referencia u otro. |
| `k_factor` | Factor de cobertura. |
| `u_exp` | Incertidumbre expandida. |
| `n_lab` | Numero de laboratorios asociados al calculo o nivel. |

---

## 5. Reglas de consolidacion

- El conjunto de datos debe generarse despues de `F-PSEA-10`.
- Los datos deben estar normalizados por contaminante, nivel, corrida y unidad.
- Cada fila debe conservar trazabilidad de fuente, participante/instrumento y tipo.
- Los campos de incertidumbre deben conservarse como valores separados, no solo como observaciones.
- Las filas excluidas del analisis no deben aparecer como oficiales, salvo que esten marcadas con estado y justificacion.
- El archivo consolidado debe versionarse si se regenera.

---

## 6. Campos de control del formato

| Campo de control | Descripcion |
|---|---|
| Ronda | Identificador de ronda. |
| Archivo fuente | Archivo consolidado usado. |
| Fecha de consolidacion | Fecha/hora de generacion. |
| Responsable | Responsable de consolidacion. |
| Version de `pt_app` | Version usada para generar el conjunto de datos. |
| Numero de filas | Cantidad de registros oficiales. |
| Contaminantes incluidos | Lista de gases incluidos. |
| Estado | `aprobado`, `con observaciones`, `reemplazado`. |
| Observaciones | Comentarios tecnicos. |

---

## 7. Criterio de completitud

El formato se considera completo cuando el conjunto de datos oficial esta generado, versionado y aprobado, y contiene todos los campos necesarios para reproducir la evaluacion de aptitud.
