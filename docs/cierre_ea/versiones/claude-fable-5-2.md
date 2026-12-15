# Informe final de cierre del proyecto CALAIRE-EA

**Proyecto 61134.** Implementación de ensayos de aptitud en la matriz aire, caso gases contaminantes criterio.
**Versión:** borrador independiente `claude-fable-5-2`, 2026-12-14.
**Convenciones.** Los laboratorios participantes se identifican como A, B y C, y las personas por su rol. Las siglas entre corchetes remiten a la sección 9. Se distinguen hechos (documentados), límites (lo que la evidencia no permite afirmar) y recomendaciones.

## 1. Conclusión para la dirección

El proyecto demostró que el Laboratorio CALAIRE puede ejecutar un ensayo de aptitud de gases criterio por generación in situ. Lo hizo cuatro veces, con dos laboratorios externos y, en la última ronda, con dos participantes simultáneos y el sistema de generación nuevo [IO-PP §11; IO-R3 §11; IO-R4 §11].

El servicio es viable como diseño técnico, documental y comercial. No es prestable de forma regular en el área de prueba del edificio 19A tal como está hoy. La única ronda con dos participantes perdió un día y un bloque completo por la falla del único sistema de aire acondicionado [IO-R4 §1, §10].

La decisión pendiente es de infraestructura y de respaldo institucional. El método y los aplicativos no la condicionan.

## 2. Qué se ejecutó (hechos)

| Ronda | Fechas (2026) | Previsto | Ejecutado | Fuente |
|:---|:---|:---|:---|:---|
| EA-PP2026-R1 | 22 a 24 de abril | A; CO, SO2 | A; CO, SO2 | [IO-PP §3] |
| EA-PP2026-R2 | 29 de abril a 2 de mayo | A y un segundo laboratorio; O3, NO, NO2 | Solo A; el segundo se difirió | [IO-PP §3, §10] |
| EA-PP2026-R3 | 15 a 17 de julio | B; O3, NO, NO2 | B; O3, NO, NO2 | [IO-R3 §3] |
| EA-CIL-2026 (R4) | 23 a 27 de noviembre | A, B y C; O3, NO, NO2 | A y B; solo O3 | [IO-R4 §3] |

- CO y SO2 se midieron una sola vez y con un solo participante. NO y NO2 no tienen ninguna corrida válida con dos participantes [IO-PP §3; IO-R4 §3].
- El valor asignado se obtuvo siempre por laboratorio de referencia, porque el número de participantes no permite usar consenso [IO-PP §6; IO-R3 §6; IO-R4 §6].
- El calibrador dinámico nuevo estuvo fuera de servicio y en garantía durante el semestre, y motivó una prórroga [RUN-0811; R-0702 líneas 96 a 98]. Se usó por primera vez en R4, junto con el generador de aire cero nuevo [IO-R4 §1].
- Quedaron construidos el sistema documental (54 documentos codificados [RSGC]), los aplicativos de gestión de rondas y de cálculo estadístico [P-EA], y una propuesta comercial con puertas de liberación abiertas [HAND; CS-01].

## 3. Aprendizajes

1. **El tiempo real es mayor que el de la literatura.** La estabilización y la calibración de los equipos del participante superaron las tres horas previstas [IO-PP §10]. Se añadieron periodos de estabilización excluidos del cálculo [BAL], y las corridas de R3 duraron de 13 a 15 horas por gas [IO-R3 §8].
2. **Lo previsto y lo efectivo se registran por separado.** En tres de las cuatro rondas hubo menos participantes que los planificados [IO-PP §3; IO-R4 §3]. Distinguirlos evitó confundir una modificación de participación con una falla de medición [IO-PP §10].
3. **El calendario depende del ciclo del cliente.** Dos rondas de febrero se cancelaron por la temporada de contingencias ambientales de las redes de monitoreo [DESC §7.1].
4. **La desviación típica es el punto crítico del diseño estadístico.** Con dos o tres participantes no hay consenso posible. El asesor externo la calificó de insuficiente y recomendó más de 12 ensayos o réplicas internas [REU-0730].
5. **La incertidumbre del participante no es un insumo confiable.** Un participante entregó una sola incertidumbre para todos los niveles y otro no entregó la definitiva [SES-0730]. Se decidió evaluar con z y z′ [REU-0730], y R4 se puntuó con z′ [IO-R4 §6].
6. **Un mantenimiento reciente no garantiza el control ambiental.** El aire acondicionado había recibido mantenimiento ese mes y aun así falló por fuga y congelamiento. El registrador de temperatura no conservó los datos [IO-R4 §10].
7. **Una semana sin holgura no absorbe una suspensión.** Tras el reinicio, los analizadores de NOx no se estabilizaron a tiempo [IO-R4 §11].
8. **La gratuidad debilita el compromiso.** En el ejercicio cooperativo los participantes confirmaron tarde, y eso retrasó los permisos de ingreso [IO-R4 §4].
9. **Una vez calibrado, el equipo del participante no se interviene.** El participante debe permanecer disponible [BAL; REU-0730].

## 4. Dificultades y debilidades

**Dificultades (externas o sobrevenidas).**
- Indisponibilidad del calibrador nuevo por garantía [R-0702 línea 96].
- Diferimientos e inasistencias de participantes [IO-PP §10; IO-R4 §10].
- Falla de la plataforma institucional de permisos durante la semana de R4 [IO-R4 §4].

**Debilidades (propias, corregibles).**
- El alistamiento no incluía inspección del aire acondicionado ni descarga del registrador de temperatura [IO-R4 §5].
- El manifold tiene una entrada y una salida, y no reproduce la aspiración simultánea de varios equipos [IO-R3 §10].
- En la ronda 1 la estabilidad no cumplió el criterio y se registró como contribución a la incertidumbre [SES-0730].
- El expediente de R4 está incompleto. El checklist marca como ausentes los registros de preparación del ítem, datos, homogeneidad y estabilidad, informe final y cierre [CHK]. Los cálculos de O3 que existen llevan estado de borrador con intervalos inferidos [DAT].
- Los informes operativos de R3 y R4 conservan campos pendientes [IO-R3 §5, §9; IO-R4 §3, §9].
- El modelo de costos no está diligenciado y faltan las aprobaciones financiera y jurídica [HAND; FIN].

## 5. Fortalezas y oportunidades

**Fortalezas.**
- El flujo completo se replicó con dos laboratorios y dos parques instrumentales distintos [IO-R3 §1].
- El laboratorio generó los cinco gases, incluido NO2 por titulación en fase gaseosa [IO-PP §8; IO-R3 §8].
- Una prueba corta interna reportó un coeficiente de variación inferior al 1 % para CO, SO2 y O3. NOx requiere más trabajo [REU-0730].
- La cadena digital está en uso, del registro del participante a la exportación para el cálculo, con identificadores anónimos [P-EA; GIT].

**Oportunidades.**
- La Resolución 0104 de 2022 del IDEAM, artículo 68, contempla comparaciones interlaboratorios cuando no hay ensayos de aptitud disponibles. R4 se diseñó con ese propósito [IO-R4 §2].
- Dos laboratorios regresaron a una segunda participación [IO-R4 §4].
- Surgió una solicitud comercial de capacitación en incertidumbre [SESION].
- Los equipos nuevos permiten validar la capacidad provisional de cuatro analizadores por gas [CS-01 §4].

## 6. Viabilidad del servicio

**Hechos que la sustentan.** Hay cuatro ejecuciones con cierre logístico, demanda con respaldo normativo, participantes recurrentes, y un sistema documental y aplicativos usados en una ronda real. En julio el equipo concluyó que el proyecto había demostrado la viabilidad de vender el servicio y que faltaba costearlo [R-0702 línea 94].

**Límites.**
- No hay una desviación típica propia consolidada [REU-0730].
- No hay evidencia de operación con más de dos participantes ni de NO y NO2 en simultáneo.
- La capacidad de cuatro analizadores es un supuesto de planificación sin validar [CS-01 §4].
- La tarifa indicativa no está aprobada ni puede publicarse [HAND].
- Los informes del piloto no sirven como soporte del requisito de ensayo de aptitud [BAL], ni el servicio puede declararse acreditado [HAND].
- Los resultados estadísticos definitivos de R4 no constan en las fuentes revisadas.

Está sustentada la viabilidad del diseño y de una ronda controlada de pocos participantes. La de un servicio regular no está demostrada.

## 7. Por qué no puede prestarse regularmente en el edificio 19A en las condiciones actuales

**Hechos.**
1. **Control térmico sin redundancia.** El área depende de un único sistema de aire acondicionado y de un único registrador de temperatura. En R4 fallaron ambos, se suspendió la prueba y se invalidó la corrida [IO-R4 §8.1, §11].
2. **Estabilidad térmica insuficiente aun con el sistema en servicio.** En R3 el salón osciló entre 18 °C y 23 °C, con enfriamiento nocturno. El criterio de control propuesto es de 2 °C en 24 horas, y el efecto esperado recae sobre la generación y la respuesta de los analizadores, sobre todo en O3 [IO-R3 §10].
3. **Distribución del ítem.** El manifold disponible restringe el número de participantes simultáneos [IO-R3 §10, §11].
4. **Espacio.** En julio la coordinación condicionó el lanzamiento a tener «el espacio que realmente necesitamos» [REU-0730T línea 227]. El responsable de infraestructura afirmó que no se contaba con la infraestructura para operar el servicio [R-0702 línea 1442].
5. **Acceso.** El ingreso depende de permisos de campus y de una plataforma institucional que falló en la semana de la ronda [IO-R4 §4].
6. **Sin holgura.** El uso del área por semanas no permitió recuperar el bloque de NO y NO2 [IO-R4 §11].
7. **Costo no reconocido.** Las instalaciones son un aporte institucional sin cuantificar [FIN].

**Inferencia.** Un servicio regular exige cumplir el alcance vendido en la fecha vendida. La única ronda con dos participantes entregó uno de los tres gases previstos. Con cobro, ese resultado obligaría a devoluciones o repeticiones. Ejecutar rondas de un participante evita el problema, pero la dirección lo consideró ineficiente en costo [R-0702 línea 1376].

**Límites de este argumento.**
- Se apoya en una sola falla documentada y en registros de temperatura de una ronda.
- No hay un estudio de caracterización ambiental, eléctrica y de caudal del área.
- El aire cero independiente que faltaba en julio ya está disponible [IO-R4 §1].
- La entrega del manifold nuevo no consta en las fuentes.

La conclusión es que el servicio no puede prestarse allí en las condiciones actuales. Las fuentes no permiten afirmar que no pueda prestarse nunca en ese edificio.

## 8. Decisiones de dirección

**Ya tomadas (hechos).** Valor asignado por laboratorio de referencia y evaluación con z y z′; informes del piloto sin validez como ensayo de aptitud; prórroga para usar el calibrador adquirido; R4 sin costo; cláusula de confirmación so pena de perder el cupo; controles previos de aire acondicionado y registrador; tarifa plana por organización y aplazamiento si el ingreso no cubre el costo directo [CS-01 §3; FIN].

**Recomendadas, en orden.**
1. **No abrir inscripciones pagas con sede en el área actual.** Usarla solo para réplicas internas y rondas controladas hasta resolver el punto 2.
2. **Decidir la sede.** Adecuar el área (respaldo de climatización, segundo registrador, manifold de múltiples salidas) o gestionar otro espacio con la Facultad, con la verificación de capacidad que pide la propuesta [PROP §11.3].
3. **Cerrar R4.** Completar el expediente, emitir el informe de O3 y reprogramar NO y NO2 con días de holgura.
4. **Construir la desviación típica propia** con réplicas internas, que no dependen de participantes.
5. **Completar el costeo y las rutas financiera y jurídica** antes de publicar un precio, incluido el costo de la sede.
6. **Programar fuera de febrero y marzo**, con confirmación exigible en el hito T-7.
7. **Mantener la regla de la propuesta:** una falla de validez técnica detiene la actividad y no se supera por razones comerciales [PROP §13].

## 9. Fuentes

En `../calaire-ea`: **[IO-PP]** `docs/informe_operativo_prueba_piloto_v3-1.md`; **[IO-R3]** `docs/informe_operativo_ronda_corantioquia_v1.md`; **[IO-R4]** `docs/informe_operativo_ronda_r4_v1.md`; **[BAL]** `docs/Balance piloto 1 proyecto EA.eml`; **[R-0702]** `docs/Reunion EA - Pasos a seguir … Notes by Gemini.md`; **[REU-0730]** y **[REU-0730T]** `docs/REUNIÓN EA Recap.txt` y `Transcript.txt`; **[SES-0730]** `docs/Sesión Trabajo Resultados Pruebas Piloto Recap.txt`; **[DESC]** `docs/descripcion_programa_ea.md`; **[P-EA]** `pages/CALAIRE-EA.md`; **[HAND]** `HANDOFF.md`; **[FIN]** `finances_handoff.md`; **[CS-01]** `servicio_comercial/00_control/CS-01_decisiones_comerciales.md`; **[PROP]** `DEF_ptservice_prop.md`; **[RUN-0811]** `logs/260811_rundown.md`; **[SESION]** `logs/CURRENT_SESSION.md`.

En `calaire-app`: **[CHK]** `docs/02_despliegue_rondas/EA-CIL2026/checklist_ronda.md`; **[DAT]** `data/ultima_ronda/control_calculos_borrador.csv`; **[RSGC]** `docs/rundown_sgc.md`; **[GIT]** historial de commits de 2026.

Los resúmenes de reuniones son notas automáticas y no actas aprobadas.
