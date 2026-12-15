# Revisión independiente · Informe final proyecto 61134 (versión base sin figuras)

**Revisor:** claude-opus-5-5 · 14-12-2026
**Objeto:** `calaire-ea/docs/informes/cierre_61134/Informe_final_proyecto_61134.md`

## Dictamen

**Apto con correcciones menores.** El informe cumple el encargo corregido. Trata el proyecto como cierre integral, no propone rondas nuevas, sigue los seis objetivos y los siete resultados y separa los pendientes documentales de la fase experimental, que terminó el 27-11. Revisé las cifras de julio (100/100/100/86,7/50/0), el presupuesto (583.220.196 − 437.660.356 = 145.559.840), las 283 comprobaciones, la secuencia 1 h + 4×3 h = 13 h frente a la base de 7 h (DEF §7.2) y la discrepancia 49i/49C. Todo coincide con las fuentes. Quedan cinco puntos de trazabilidad y de riesgo institucional.

## Hallazgos priorizados

**1. Alta. La fuente [8] contradice el cierre.** `calaire-ea/docs/informe_operativo_ronda_r4_v1.md:11` dice que NO/NO₂ «queda pendiente de reprogramación». El informe final (l. 92) habla de cancelación definitiva y la cita con [8]. *Corrección:* una frase en §4 o en la fuente [8]: «la decisión de cierre del 14-12 deja sin efecto la reprogramación prevista en el informe operativo». Así no se reabre la expectativa de nuevas rondas.

**2. Alta. Plazo contractual.** La diapositiva 1 de `INM-UNAL_61134.pptx` fija el fin el 14-10-2026. Una prórroga de 60 días llega como máximo hasta el 13-12-2026, y el corte del informe es del 14-12. El texto (l. 118) remite al acto administrativo, pero no advierte que los pendientes de §7 se cerrarían fuera de plazo. *Corrección:* en §5 o §7, declarar ese riesgo y pedir el soporte de la prórroga o de una ampliación antes de radicar.

**3. Media. Presupuesto incompleto.** No se mencionan tres hechos de las diapositivas 10, 11 y 14:
- el calibrador costó COP 174.403.715, frente a 90.000.000 estimados;
- se pidió un cambio de rubro de COP 30.000.000 para el N701H;
- el personal docente quedó en 65 % por la incapacidad de la directora.

Los tres afectan al balance final y al costeo del R7. *Corrección:* un párrafo con estos cortes históricos, sin cifras nuevas.

**4. Media. Trazabilidad de fuentes.** Las referencias [6], [7] y [8] no tienen ruta. Son `docs/informe_operativo_prueba_piloto_v3-1.md`, `docs/informe_operativo_ronda_corantioquia_v1.md` y `docs/informe_operativo_ronda_r4_v1.md`. La [9] cita `PLAN-AJUSTE-SGC.md` y `data/ultima_ronda/control_calculos_borrador.csv`, que siguen sin versionar en calaire-app (`??` en git status). En el expediente EA-CIL2026, `06_analisis_e_informe/` y `07_cierre_sgc/` están vacíos. *Corrección:* completar las rutas y marcar [9] como «borrador no versionado». Las carpetas vacías sirven como evidencia de lo que falta en los objetivos 04 y 05.

**5. Media. Equipos de referencia.** El hallazgo de la l. 106 se confirma. F-PSEA-20 y F-PSEA-21 registran Thermo 49C (S/N 59756-324) y HORIBA APNA-370, con foto. Los informes de julio y noviembre dicen 49i y APSA-370. Como la discrepancia también afecta a julio, la nota debe extenderse a [7]. Si el registro con foto prevalece, conviene indicarlo como criterio provisional.

**6. Baja.**
- El R5 marcaba 100 % en julio (diapositiva 5), pero el informe solo cita el porcentaje del objetivo 03. Conviene añadirlo para que sea simétrico con el R2.
- El modelo CS-04 está en `servicio_comercial/02_precios_restringidos/`. El informe hace bien en no citar valores y debe seguir así.
- La l. 148 («cuatro innovaciones») debe precisar que en julio iban al 90 %.

## Capturas recomendadas

Pie común: **«Demostración con datos ficticios; no corresponde a resultados de ronda»**. Ninguna figura debe ponerse junto al análisis de ozono de noviembre.

**pt_app**, de `calaire-ea/docs/contrato_app/Entregables_pt_app/00_evidencia_visual/capturas/`. Son reproducibles, usan `datos_demo/` congelados y tienen SHA-256 en `indice_capturas.md`:
- CAP-02, carga válida;
- CAP-05, homogeneidad;
- CAP-07, incertidumbre;
- CAP-13, `CAP-13_puntajes_zprima.png`, coherente con el z′ adoptado;
- CAP-15, informe global.

Evitar CAP-10 (valor de consenso) y CAP-16 (participantes). La primera contradice el valor de referencia elegido con dos participantes. La segunda puede inducir confusión con laboratorios reales.

**calaire-app**, de `docs/screenshots/fase-3/`:
- `02-matriz-documental-maestra.png`;
- `05-cobertura-por-ronda.png`;
- `01-resumen-sgc-global.png`.

Ilustran el R6. Antes de usarlas, revisarlas una a una por si muestran nombres, correos o códigos reales. Descartar `fase-2/01-notificaciones-destinatarios.png` y `public/docs/screenshots/login-*` porque muestran destinatarios y cuentas. Las equivalentes de `dgpsea02/capturas/` están duplicadas, así que conviene usar una sola fuente.

## Restricciones conservadas

Cierre sin reprogramación ni rondas nuevas. Solo la referencia lleva incertidumbre. El participante aparece con código, nunca con identidad, junto a resultados. No se incluyen valores de precios restringidos. No se modificaron fuentes ni se hizo commit.
