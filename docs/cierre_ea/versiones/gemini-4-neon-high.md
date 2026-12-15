# Informe Final de Cierre — Proyecto CALAIRE-EA (Proyecto 61134)

**Énfasis:** Sostenibilidad y desarrollo escalonado del servicio de Ensayos de Aptitud en gases criterio  
**Entidades:** Universidad Nacional de Colombia, Sede Medellín (Laboratorio CALAIRE) e Instituto Nacional de Metrología (INM) | **Corte:** diciembre de 2026

---

## 1. Resumen ejecutivo

El proyecto **CALAIRE-EA** (código 61134; inversión referencial $437.660.356 COP) diseñó y validó técnicamente un esquema de ensayos de aptitud (EA) y comparaciones interlaboratorio (CIL) para gases contaminantes criterio (CO, SO₂, O₃, NO y NO₂) bajo **ISO/IEC 17043:2023** e **ISO 13528:2022**, sin lanzamiento comercial ni acreditación vigente (`ref/proyecto.md`; `pages/CALAIRE-EA.md`). Para proteger identidades y confidencialidad, se omiten nombres propios y se anonimizan los laboratorios externos (`P1`–`P4`).

La evidencia 2025–2026 sustenta dos conclusiones: **(1) el servicio es técnica y estratégicamente viable**, tras verificarse en cuatro ciclos con software cerrado (`pt_app`, `calaire-app`), arquitectura comercial (`CS-01`–`CS-15`) y demanda nacional confirmada; **(2) no es posible prestarlo regularmente en el Bloque 19A en condiciones actuales** por vulnerabilidades climáticas y físicas, falta de redundancia instrumental y bloqueos económico-jurídicos abiertos. El informe separa **hechos**, **límites** y **recomendaciones** enfocadas en sostenibilidad y desarrollo del servicio.

---

## 2. Hechos verificados: balance de ejecución (2025–2026)

El proyecto ejecutó tres frentes: Etapa 1 (2025: estado del arte, protocolos y base SGC), frente APP (2025: aplicativo R/Shiny) y Etapa 2 (2026: alistamiento, piloto, revisión y ajustes) (`ref/proyecto.md`). Entre abril y noviembre de 2026 se ejecutaron cuatro rondas en el Bloque 19A (Campus El Volador), usando valor asignado por laboratorio de referencia y σ_pt por consenso de laboratorios expertos:

| Ronda (2026) | Analitos | Participación (prevista → efectiva) | Hallazgo operativo central | Fuente |
|---|---|---|---|---|
| **EA-PP2026-R1** (22–24 abr) | CO, SO₂ | 1 → 1 (`P1`, red metropolitana) | Verificó el flujo en 5 niveles (cero y 4 descendentes). Homogeneidad conforme; estabilidad aportó incertidumbre. | `informe_operativo_prueba_piloto_v3-1.md`; `Sesión Trabajo... Recap.txt` |
| **EA-PP2026-R2** (29 abr–2 may) | O₃, NO, NO₂ | 2 → 1 (`P1`; `P3` universitario diferido) | Amplió a O₃ y NOx; estabilización y calibración excedieron las 3 h previstas en literatura. | `informe_operativo_prueba_piloto_v3-1.md` |
| **EA-PP2026-R3** (15–17 jul) | O₃, NO, NO₂ | 1 → 1 (`P2`, autoridad ambiental) | Replicó el flujo con GPT (NO₂) en corridas nocturnas de 13–15 h. Evidenció oscilación de 18–23 °C, datos faltantes por muestreo y manifold de una salida. | `informe_operativo_ronda_corantioquia_v1.md` |
| **EA-CIL-2026** (23–27 nov) | O₃ (NO/NO₂ cancelada) | 3 → 2 (`P1`, `P2`; `P4` privado ausente) | Primera operación simultánea (2 laboratorios) y estreno de **Teledyne T700U** y **N701H**. Falla del aire acondicionado (fuga/congelamiento) y pérdida del registro térmico el día 3 suspendieron la ronda; al reiniciar, O₃ cerró con puntaje z' y NOx no estabilizó. | `informe_operativo_ronda_r4_v1.md`; `F-PSEA-21` |

En paralelo se consolidaron tres activos clave:

- **Software cerrado:** `pt_app`/`ptcalc` v0.1.1 valida de forma tripartita (APP/R/Python) homogeneidad, estabilidad, incertidumbres, Algoritmo A y puntajes z, z', ζ y En (`pages/CALAIRE-APP.md`). `calaire-app` (Next.js, Convex, WorkOS) opera en producción para rondas, captura de datos, códigos anónimos, control SGC y roles (`README.md`; `logs/CURRENT_SESSION.md`; `memory/roles-model.md`).
- **Base SGC PSEA:** estructura de cuatro niveles alineada a ISO/IEC 17043:2023 y articulable con el SGC ISO/IEC 17025 de CALAIRE, hoy con plan de depuración (`pages/QMS.md`; `PLAN-AJUSTE-SGC.md`).
- **Capa comercial:** 15 artefactos (`CS-01`–`CS-15`), siete puertas de aprobación, rastreador `CS-10` v0.3 validado sintéticamente y `CS-01` v0.3 aprobado como propuesta para cuatro bloques (CO, SO₂, O₃, NO/NO₂) (`HANDOFF.md`; `presentacion_propuesta_servicio.md`).

---

## 3. Articulación de dificultades, aprendizajes, fortalezas, debilidades y oportunidades

| Dificultad (hecho) | Aprendizaje incorporado | Debilidad expuesta | Fortaleza habilitadora | Oportunidad |
|---|---|---|---|---|
| Oscilación 18–23 °C (R3) y falla simultánea de aire acondicionado y registrador (R4). | Inspección visual del aire acondicionado y borrado previo del registrador (Día 1); control >2 °C/24 h (`F-PSEA-01`). | Climatización y registro sin redundancia en Bloque 19A. | Designación en ozono (Res. 263/2023) y base ISO 17025. | Sustentar inversión en espacio físico dedicado. |
| Diferimiento (`P3`), ausencia (`P4`), confirmaciones tardías y caída de permisos (R4). | Cláusula exigible de confirmación en T-7 so pena de perder cupo y separación previstos/efectivos (`COM-01`; `F-PSEA-06`). | Gestión cooperativa sin contrato ni holgura semanal. | Reglas de contratación y cupos (`CS-06/08/09/10`). | Operar con órdenes de compra, anticipos y cupos firmes. |
| Estabilización >3 h, cancelación de NO/NO₂ (R4) y datos faltantes (R3). | Ventanas de estabilización excluidas e instructivo de reporte (`Balance piloto 1...eml`). | Capacidad ajustada para corridas multi-analito. | T700U y N701H probados + `calaire-app`. | Ofertar bloques configurables y rondas cerradas (`CS-04` Pestaña 10). |
| Incertidumbres tardías/heterogéneas y muestra baja (`REUNIÓN EA Recap.txt`). | Referencia y z/z', más cuestionario técnico previo (`DEF_ptservice_prop.md`). | Sin consenso con pocos laboratorios y brecha en incertidumbre. | Motor `pt_app` validado y capacidad formativa. | Vender formación en incertidumbre (`docs/capacitacion_incert/`). |
| Brechas SGC teórico vs. operación y costos sin cerrar (`PLAN-AJUSTE-SGC.md`; `finances_handoff.md`). | Simplificar SGC a roles reales, apoyarse en 17025 y gobernar por puertas (`HANDOFF.md`). | Cierre SGC pendiente y bloqueo financiero/jurídico. | Software cerrado y hojas de ruta ejecutables. | Consolidar el primer servicio nacional de EA/CIL en gases. |

---

## 4. Viabilidad del servicio y restricciones del Bloque 19A

### 4.1 Por qué el servicio es viable

1. **Repetibilidad técnica:** cuatro rondas validaron instalación, calibración, generación in situ (incluida GPT), medición, evaluación y cierre con distintos equipos y dos laboratorios simultáneos en O₃ (`informe_operativo_*.md`).
2. **Diferencial metrológico y digital:** alianza UNAL–INM, designación en ozono, equipos nuevos (T700U/N701H) y `calaire-app` + `pt_app` crean una capacidad nacional única (`ref/proyecto.md`; `DIAGNOSTICO.md`).
3. **Demanda y anclaje normativo:** autoridades ambientales, redes públicas, universidades y privados requieren aseguramiento ISO/IEC 17025; el art. 68 de la Resolución 0104 de 2022 del IDEAM contempla comparaciones interlaboratorio ante ausencia de EA (`informe_operativo_ronda_r4_v1.md`).
4. **Base comercial:** cuatro bloques con tarifa plana indicativa de COP 5.928.000/organización antes de impuestos (conversión de EUR 1.600 UBA al 14 de julio de 2026) permiten validar rentabilidad al completar `CS-04` (`CS-01_decisiones_comerciales.md`; `DEF_ptservice_prop.md`).

### 4.2 Por qué no es posible prestarlo regularmente en el Bloque 19A en condiciones actuales

Pese a esa viabilidad, **no es posible comprometer rondas regulares en el Bloque 19A (4.º piso/azotea, Campus El Volador)** por cinco barreras comprobadas:

1. **Punto único de fallo ambiental:** R3 osciló 18–23 °C durante 13–15 h sin control adicional; en R4 fallaron simultáneamente el único aire acondicionado (fuga/congelamiento pese a mantenimiento reciente) y el único registrador térmico, invalidando el día 3 (`informe_operativo_ronda_corantioquia_v1.md`; `informe_operativo_ronda_r4_v1.md`).
2. **Manifold y capacidad sin verificación física:** el manifold de R3 tenía una sola salida (`Sesión Trabajo... Transcript.txt`). Aunque R4 conectó dos laboratorios en O₃, la capacidad planificada (4 analizadores/bloque; 3 organizaciones y 6 analizadores en CO/SO₂) carece de verificación física integral de espacio, flujo, UPS y supervisión (`260714_1558_plan_commercial-release-gates.md`); escalar a 10–12 participantes quedó como proyecto futuro (`finances_handoff.md`).
3. **Acceso al campus sin holgura:** ingresar equipos al 4.º piso exige permisos previos y curso SST; en R4, confirmaciones tardías y la caída de la plataforma retrasaron el montaje y, sin holgura semanal frente a estabilizaciones >3 h, la falla térmica obligó a cancelar NO/NO₂ (`informe_operativo_ronda_r4_v1.md`; `pages/Prueba Piloto.md`).
4. **Sin redundancia instrumental ni fondo de mantenimiento:** el fallo del T700U en julio de 2026 (2–3 meses estimados fuera de servicio por trámites) probó que sin respaldo ni provisión de repuestos (`CS-04` Pestaña 4) un calendario regular sufriría suspensiones prolongadas (`Reunion EA... 2026_07_02`).
5. **Puertas institucionales abiertas:** sin costeo `CS-04`, aval financiero/tributario y jurídico UNAL (`CS-08`) ni depuración SGC (`PLAN-AJUSTE-SGC.md`), operar regularmente trasladaría déficit y riesgos contractuales a la Universidad (`HANDOFF.md`).

---

## 5. Límites explícitos del alcance y de la evidencia

- **Sin acreditación ni obligatoriedad:** CALAIRE-EA **no está acreditado** en ISO/IEC 17043 (prohibido declararlo) ni puede afirmar obligatoriedad legal sin concepto jurídico (`HANDOFF.md`; `finances_handoff.md`).
- **Precios sin aprobar:** COP 5.928.000 no es publicable. `CS-04` solo registra horas provisionales (72 h operación técnica, 68 h coordinación, apoyos ≤4 h/actividad); faltan tarifas reales, ciclo de vida de equipos, revisión del cilindro multicomponente y valoración de instalaciones (aporte institucional sin cuantificar) (`CS-04_modelo_costos_precios.md`).
- **Cobertura experimental parcial:** faltan réplicas de CO/SO₂ fuera de `P1`, reprogramar NO/NO₂ de R4 y probar ≥3 participantes o cinco gases simultáneos.
- **Expedientes y SGC pendientes:** `EA-CIL-2026` mantiene pendientes `F-PSEA-07`–`F-PSEA-13` y `F-PSEA-19` firmado (`checklist_ronda.md`); el SGC debe ejecutar `PLAN-AJUSTE-SGC.md` (`DG-PSEA-01`, `P-PSEA-07`, `P-PSEA-19` con `F-GPE-08`, `EN 14212`/`ISO 13528:2022` en `P-PSEA-10`–`13` y retiro de `P-PSEA-15/16/23`).
- **Sin presupuesto locativo:** las fuentes prueban las restricciones del Bloque 19A, pero no cuantifican inversión de adecuación o traslado.

---

## 6. Recomendaciones: sostenibilidad y desarrollo escalonado

Las acciones siguientes son **recomendaciones** (no hechos ejecutados) en tres fases:

### Fase 1 — Cierre de brechas y puertas de liberación (0–3 meses)
1. **Cerrar R4 y sanear el SGC:** completar `EA-CIL-2026`, reprogramar NO/NO₂ y ejecutar `PLAN-AJUSTE-SGC.md` (puente 17025 en `DG-PSEA-01`, roles reales, `F-GPE-08` en `P-PSEA-19`, lista maestra `P-PSEA-02`).
2. **Validar costos, capacidad y marco jurídico:** cumplir `260714_1558_plan_commercial-release-gates.md` poblando `CS-04` (tarifas, mantenimiento/repuestos, cilindro MRC), verificando capacidad física (manifold, flujo, UPS, espacio), obteniendo aval financiero/jurídico UNAL (`CS-08`, impuestos, devoluciones), desplegando `CS-10` institucionalmente y simulando `CS-05`→`CS-15`.
3. **Institucionalizar controles previos:** exigir inspección visual del aire acondicionado, borrado previo del registrador térmico, cláusula de confirmación en T-7 so pena de pérdida de cupo y holgura semanal.

### Fase 2 — Sostenibilidad económica y operación pre-acreditación (3–12 meses)
1. **Proteger equilibrio financiero:** prohibir ofertas bajo costo directo y postergar rondas sin equilibrio salvo subsidio escrito (`finances_handoff.md`). Priorizar **rondas institucionales cerradas** (`CS-04` Pestaña 10, prima de exclusividad y anticipo ≥50 %) y rondas públicas acotadas a capacidad verificada, complementadas con formación en incertidumbre (`docs/capacitacion_incert/`).
2. **Estabilizar talento y plataforma:** pasar de contratos temporales aislados a roles estables con respaldo técnico, y migrar `calaire-app` a Google Drive como almacén único con proxy de permisos (`DIAGNOSTICO.md`), preservando `pt_app` cerrado.
3. **Controlar declaraciones:** usar redacción pre-acreditación verificable (principios ISO/IEC 17043 e ISO 13528) y emitir solo informes de desempeño y declaraciones de participación (`DEF_ptservice_prop.md`).

### Fase 3 — Infraestructura dedicada, escalamiento y acreditación (12–24 meses)
1. **Superar el Bloque 19A:** formular proyecto de inversión para adecuar un área dedicada o reubicar la operación con climatización controlada y respaldada, doble registro ambiental, manifold multipuerto validado, UPS dimensionado y acceso expedito.
2. **Ampliar base estadística:** ejecutar réplicas multi-participante en CO/SO₂, ampliar participantes y realizar réplicas internas para robustecer σ_pt y homogeneidad/estabilidad dinámicas.
3. **Postular a acreditación ISO/IEC 17043:2023:** tras auditar internamente un ciclo comercial completo y ejecutar revisión por la dirección, postular con evidencia de desempeño y sostenibilidad (`DEF_ptservice_prop.md`).

---

## 7. Fuentes documentales consultadas

- **Informes operativos (`../calaire-ea/docs/`):** `informe_operativo_prueba_piloto_v3-1.md`, `informe_operativo_ronda_corantioquia_v1.md`, `informe_operativo_ronda_r4_v1.md`.
- **Memoria y actas (`../calaire-ea/`):** `ref/proyecto.md`, `HANDOFF.md`, `finances_handoff.md`, `pages/CALAIRE-EA.md`, `pages/Prueba Piloto.md`, `pages/QMS.md`, `pages/CALAIRE-APP.md`, `journals/2026_02_26.md`, `journals/2026_07_05.md`, `docs/Balance piloto 1 proyecto EA.eml`, `docs/REUNIÓN EA Recap.txt`, `docs/Sesión Trabajo Resultados Pruebas Piloto Recap.txt`, `docs/Sesión Trabajo Resultados Pruebas Piloto Transcript.txt`, `docs/Reunion EA - Pasos a seguir – 2026_07_02 11_06 GMT-05_00 – Notes by Gemini.md`, `logs/CURRENT_SESSION.md`, `logs/plans/260714_1558_plan_commercial-release-gates.md`.
- **Propuesta comercial (`../calaire-ea/`):** `DEF_ptservice_prop.md`, `servicio_comercial/presentacion_propuesta_servicio.md`, `servicio_comercial/00_control/CS-01_decisiones_comerciales.md`, `servicio_comercial/02_precios_restringidos/CS-04_modelo_costos_precios.md`.
- **Plataforma y expediente R4 (`calaire-app/`):** `README.md`, `DIAGNOSTICO.md`, `PLAN-AJUSTE-SGC.md`, `logs/CURRENT_SESSION.md`, `memory/roles-model.md`, `docs/02_despliegue_rondas/EA-CIL2026/checklist_ronda.md`, `F-PSEA-01`, `F-PSEA-06`, `F-PSEA-21`, `COM-01`.
