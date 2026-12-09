# Ronda 4 — set de prueba para pt_app, O3 (referencia + P1 + P2)

Solo O3. Construido a partir de las rondas piloto EA-PP2026:

| Rol | Origen |
|---|---|
| Referencia (`ref`, con u) | EA-PP2026-R3 |
| P1 (u = NA) | participante de EA-PP2026-R2 (SCV6FZ) |
| P2 (u = NA) | participante de EA-PP2026-R3 (ZFT5R6) |
| Homogeneidad / estabilidad | EA-PP2026-R3 (20 / 4 datos por nivel) |

- Niveles: 0, 180, 120, 80 y 40 nmol/mol (corridas 1–5). Para O3 los niveles nominales de R2 y R3 coinciden.
- Los participantes van sin incertidumbre, así que pt_app no calcula zeta ni En (z y z' sí).
- Archivos para «Carga de datos» de pt_app: `ronda_4_resumen.csv` (resumen), `ronda_4_homogeneidad.csv`, `ronda_4_estabilidad.csv`.
- `ronda_4_equipos.csv`: tabla de instrumentación para «Generación de informes» de pt_app. Es la que descarga calaire-app en Resultados PT → «Equipos para pt_app (CSV)» para EA-CIL2026 (fichas enviadas). Usa los códigos reales de la CIL (REFERENCIA, SW6GXJ, ZTTJ4V), no P1/P2.
