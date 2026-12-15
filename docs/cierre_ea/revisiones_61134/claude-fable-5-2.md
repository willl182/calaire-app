# Revisión independiente · Informe final proyecto 61134

Claude Fable 5.2 · 2026-12-14
Objeto: `calaire-ea/docs/informes/cierre_61134/Informe_final_proyecto_61134.md` (versión base, sin figuras)

## Dictamen

**Apto con correcciones.** La estructura por seis objetivos y siete resultados responde al encargo, y las cifras verificadas coinciden con las fuentes: porcentajes de julio, presupuesto, 283 comprobaciones, fechas de las rondas y bloques válidos de 80 ppb. Respeta el cierre sin rondas nuevas y no nombra a los participantes. Faltan tres cosas para dirección: declarar que el cierre sustituye las reprogramaciones escritas en los informes operativos, consolidar los aprendizajes y sustentar mejor el descarte del edificio 19A.

## Hallazgos priorizados

**1. Alta · El cierre contradice sus fuentes sin decirlo.** El informe afirma que no quedan rondas pendientes (§1) y que la corrida de NO/NO₂ se canceló «definitivamente» (§4). Los tres informes operativos dicen lo contrario:
- `informe_operativo_ronda_r4_v1.md`, §1, §10 y §11: NO/NO₂ «queda pendiente de reprogramación».
- `informe_operativo_ronda_corantioquia_v1.md`, líneas 34 y 162: «se requiere una ronda adicional» y réplica de CO y SO₂.
- `informe_operativo_prueba_piloto_v3-1.md`, línea 172: «se requiere una tercera ronda».

*Corrección:* añadir en §1 o §4 una frase que declare que la decisión de cierre deja sin efecto esas reprogramaciones y que quedan como alcance no ejecutado. Citar el acto o acta que lo respalde.

**2. Alta · Los aprendizajes están dispersos y falta uno.** La sección 4 los narra por ronda y no hay síntesis. El informe omite la confirmación tardía de participantes y la falla de la plataforma de permisos, que incumplieron el hito T-7 (`informe_operativo_ronda_r4_v1.md`, §4, §7 y §10).
*Corrección:* cerrar §4 con una lista de cinco o seis aprendizajes, cada uno con su control adoptado: alistamiento mayor de tres horas, sincronización de adquisición, distribuidor multisalida, holgura de la semana, redundancia ambiental y plazo de confirmación.

**3. Alta · El argumento sobre el 19A omite su dato más fuerte.** El informe de julio registra que se midió «sin control adicional de temperatura ni humedad» y que la restricción ya estaba identificada (`informe_operativo_ronda_corantioquia_v1.md`, líneas 150 y 160). El de noviembre concluye que el área depende de un solo aire acondicionado y un solo registrador, y que fallaron ambos (§11).
*Corrección:* presentar el patrón en dos rondas consecutivas y el punto único de falla. Precisar que el 19A queda descartado para el servicio regular, no como sede del laboratorio.

**4. Media · Faltan los equipos adquiridos.** El seguimiento registra el calibrador T700U por COP 174.403.715 frente a 90.000.000 estimados, su falla en garantía y el cambio de rubro para el generador de aire cero (`INM-UNAL_61134.pptx`, diapositivas 10, 12 y 14).
*Corrección:* incluirlos en §5 como activo que el proyecto deja y como causa de la prórroga.

**5. Media · La discrepancia de analizadores puede resolverse.** Las fotos y el rotulado del expediente respaldan 49C y APNA-370 (`F-PSEA-20`, filas RQPQ92; `fotos/RQPQ92_*.jpg`). APSA-370 es el modelo de SO₂ del fabricante, según conocimiento general, no el expediente.
*Corrección:* declarar errata probable del informe operativo y dejar solo la confirmación contra los certificados.

**6. Media · Dos cifras sin soporte en la fuente citada.**
- Las «siete horas» de base comercial no están en `DEF_ptservice_prop.md` [10]; aparecen en `pt_proposal_o48.md`, línea 268.
- Los «tres bloques previstos en el acta» no los verifiqué en F-PSEA-19; el CSV solo muestra `cumple_tres_horas = FALSE` y la tabla de niveles está en el informe operativo, §8.2.

*Corrección:* ajustar ambas citas.

**7. Baja · Plazo y pendientes de las fuentes.** La prórroga de 60 días sobre el 14 de octubre vence el 13 de diciembre, un día antes del corte; conviene decir si el informe se emite dentro del plazo. Los informes operativos conservan marcas `[PENDIENTE]` (modelos de P2, hito T-14, fotos) que §7 debería listar.

## Capturas recomendadas

Ninguna de las capturas revisadas muestra resultados de participantes reales; las de pt_app usan datos de demostración y así deben rotularse.

**pt_app** (`pt_app/Entregables_pt_app/00_evidencia_visual/`, datos de `datos_demo/`, índice con hash):
- `CAP-05_homogeneidad_resultado.png`: limpia y legible; recortar la mitad superior.
- `CAP-01_inicio_carga.png`: no la abrí; verificar antes de usarla.
- Evitar `12_puntajes_resumen.png` (avisos de error superpuestos) y `CAP-13_puntajes_zprima.png` (fórmula sin renderizar).
- Pie sugerido: «Demostración con datos sintéticos; no corresponde a resultados de la ronda».

**calaire-app:**
- `docs/screenshots/diagnostico/10-detalle-ronda-resumen.png`: ronda real EA-PP2026-R3, solo código y conteos, sin nombres.- Evitar `dgpsea02/capturas/09-cobertura-por-ronda.png` (correo personal visible, contadores en cero).
- Evitar `dgpsea02/capturas/02` y `06` (identificadores de usuario en la bitácora, insignia de desarrollo, páginas de más de 5.000 px).

Revisé nueve de las capturas disponibles. Para las demás, comprobar correos, identificadores y nombres de laboratorios antes de insertarlas.
