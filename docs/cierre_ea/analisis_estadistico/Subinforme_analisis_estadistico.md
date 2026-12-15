---
title: "Subinforme de análisis estadístico de las rondas R1 a R4"
subtitle: "Anexo del informe final de cierre · Proyecto 61134 · Laboratorio CALAIRE"
date: "Diciembre de 2026"
lang: es
---

## 1. Resultado principal

**El esquema distingue diferencias de 1 a 2 nmol/mol entre un participante y la referencia y permite ver cómo cambia esa diferencia con el nivel.** En ozono, los dos laboratorios que volvieron en noviembre mostraron un sesgo medio del mismo signo y de magnitud parecida a la de su participación anterior, aunque no un perfil idéntico por nivel.

Dos hallazgos condicionan la lectura de los resultados:

- **La jornada del 25 de noviembre no sirve como dato.** Se suspendió por la falla del aire acondicionado y no quedó registro ambiental calibrado. Además, uno de los analizadores participantes tuvo una hora inestable en el nivel de 180 nmol/mol.
- **La potencia estadística es baja.** Cada nivel tiene tres promedios horarios, o dos en el de 80 nmol/mol de R4. Las pruebas detectan desviaciones estables, pero un resultado no significativo no demuestra equivalencia.

Las pruebas de este subinforme describen la consistencia de los datos. No sustituyen la evaluación de desempeño de cada ronda (z, z′, ζ y Eₙ), que depende de la desviación estándar para la evaluación de la aptitud y está en los informes de ronda.

## 2. Datos y método

**Datos.** Se analizaron 145 promedios horarios pareados (participante y referencia midiendo a la vez la misma mezcla).

| Sesión | Fecha | Gases | Participante | Horas pareadas |
|---|---|---|---|---|
| R1 | 22 al 24 de abril | CO, SO₂ | Invitado2 | 26 |
| R2 | 29 de abril al 2 de mayo | O₃, NO, NO₂ | Invitado2 | 39 |
| R3 | 15 al 17 de julio | O₃, NO, NO₂ | Invitado1 | 38 |
| R4a | 25 de noviembre (interrumpida) | O₃ | Invitado1 e Invitado2 | 9 por laboratorio |
| R4b | 26 y 27 de noviembre | O₃ | Invitado1 e Invitado2 | 12 por laboratorio |

Cada ronda tiene un nivel cero de una hora y cuatro niveles con gas de tres horas. Las excepciones son el nivel alto de NO₂ en R3 y el de 80 nmol/mol de O₃ en R4, en los que se midieron dos horas, y la sesión R4a, que no alcanzó el nivel de 40 nmol/mol.

**Unidad de análisis.** Se usó el promedio horario, que es la unidad con la que el esquema calcula los resultados. Los datos minuto a minuto están muy autocorrelacionados y tratarlos como independientes inflaría la significancia.

**Variables.** D = x − ref, en unidades de concentración, y D% = 100·D/ref. El nivel cero se describe pero no entra en las pruebas, porque tiene una sola hora y D% no está definido.

**Pruebas.**

- Prueba t pareada por nivel (participante frente a referencia), con ajuste de Holm dentro de cada gas y sesión.
- ANOVA de un factor entre niveles para D y D%, con pruebas t por pares (varianza combinada, ajuste de Holm).
- Regresión lineal x = a + b·ref para separar el desplazamiento constante (a) del error proporcional (b).
- Prueba t de Welch por nivel y ANOVA de dos factores (sesión × nivel) para comparar las dos participaciones de un mismo laboratorio.
- ANOVA con las horas como bloque para comparar los dos laboratorios de R4.
- Shapiro-Wilk sobre residuos y Kruskal-Wallis como contraste no paramétrico.

El nivel de significancia es 0,05. Todos los cálculos se hicieron en R 4.6.1 con el script `analisis_estadistico.R`; las tablas completas están en la carpeta `tablas`.

**Identidad de los laboratorios.** Invitado1 es el participante de R3 e Invitado2 el de R1 y R2, según lo confirmó la coordinación.

## 3. Participante frente a referencia en cada nivel

De 46 pruebas t pareadas en niveles con gas, 36 dieron p < 0,05 y 33 se mantienen tras el ajuste de Holm. Las desviaciones son pequeñas (mediana de |D%| entre 1,2 % y 3,1 % según la sesión), pero la variación entre horas es todavía menor, así que casi todas resultan estadísticamente distintas de cero.

| Sesión | Pruebas | p < 0,05 | Holm < 0,05 | Mediana de \|D%\| | Máximo de \|D%\| |
|---|---|---|---|---|---|
| R1 | 8 | 7 | 6 | 3,1 | 4,9 |
| R2 | 12 | 11 | 11 | 2,7 | 13,3 |
| R3 | 12 | 11 | 11 | 1,4 | 5,5 |
| R4a | 6 | 3 | 1 | 1,2 | 5,6 |
| R4b | 8 | 4 | 4 | 1,7 | 6,4 |

El sesgo relativo medio de cada gas, sobre todas las horas con gas, es:

| Sesión | Gas | Laboratorio | Horas | D% medio | IC 95 % | p |
|--------|-------|-------------|--------|----------|------------------|----------|
| R1 | CO | Invitado2 | 12 | 3,85 | 3,36 a 4,34 | < 0,001 |
| R1 | SO₂ | Invitado2 | 12 | 1,73 | 1,11 a 2,35 | < 0,001 |
| R2 | O₃ | Invitado2 | 12 | 2,37 | 0,85 a 3,89 | 0,006 |
| R2 | NO | Invitado2 | 12 | 2,74 | 2,51 a 2,96 | < 0,001 |
| R2 | NO₂ | Invitado2 | 12 | −6,60 | −9,65 a −3,55 | < 0,001 |
| R3 | O₃ | Invitado1 | 12 | 1,87 | 1,49 a 2,26 | < 0,001 |
| R3 | NO | Invitado1 | 12 | −1,02 | −1,30 a −0,73 | < 0,001 |
| R3 | NO₂ | Invitado1 | 11 | 2,47 | 0,96 a 3,99 | 0,005 |
| R4a | O₃ | Invitado1 | 8 | 1,54 | −2,13 a 5,21 | 0,35 |
| R4a | O₃ | Invitado2 | 8 | 0,86 | −0,75 a 2,47 | 0,25 |
| R4b | O₃ | Invitado1 | 11 | 1,55 | 0,75 a 2,36 | 0,002 |
| R4b | O₃ | Invitado2 | 11 | 3,19 | 1,70 a 4,68 | < 0,001 |

![Desviación relativa por gas en las rondas con un solo participante](figuras/fig2_Dpct_por_gas_R1_R3.png)

## 4. Diferencias entre niveles

**La desviación relativa cambia con el nivel en 9 de las 12 series** (ANOVA de D%, p < 0,05). La regresión muestra por qué: en varios casos la diferencia en unidades de concentración es parecida en todos los niveles con gas, así que pesa más cuanto menor es la concentración.

| Sesión | Gas | Laboratorio | ANOVA de D% entre niveles | Intercepto a (IC 95 %) | Pendiente b (IC 95 %) | Lectura |
|------------|---------|-----------------|---------------------|--------------------|--------------------|------------------|
| R1 | CO | Invitado2 | F(3; 8) = 13,4; p = 0,002 | 0,040 (0,016 a 0,063) | 1,025 (1,019 a 1,031) | Proporcional y constante |
| R1 | SO₂ | Invitado2 | F(3; 8) = 22,5; p < 0,001 | −1,10 (−2,02 a −0,18) | 1,033 (1,025 a 1,041) | Proporcional y constante |
| R2 | O₃ | Invitado2 | F(3; 8) = 39,4; p < 0,001 | 2,45 (0,79 a 4,12) | 0,988 (0,974 a 1,003) | Constante |
| R2 | NO | Invitado2 | F(3; 8) = 1,7; p = 0,25 | −0,30 (−0,80 a 0,21) | 1,030 (1,025 a 1,034) | Proporcional |
| R2 | NO₂ | Invitado2 | F(3; 8) = 30,0; p < 0,001 | −3,75 (−5,52 a −1,98) | 1,002 (0,983 a 1,022) | Constante |
| R3 | O₃ | Invitado1 | F(3; 8) = 4,0; p = 0,053 | 0,81 (−0,01 a 1,62) | 1,009 (1,002 a 1,016) | Proporcional |
| R3 | NO | Invitado1 | F(3; 8) = 7,8; p = 0,009 | 0,00 (−0,47 a 0,46) | 0,991 (0,987 a 0,995) | Proporcional |
| R3 | NO₂ | Invitado1 | F(3; 7) = 29,2; p < 0,001 | 1,44 (0,26 a 2,62) | 0,996 (0,983 a 1,008) | Constante |
| R4a | O₃ | Invitado1 | F(2; 5) = 1,6; p = 0,30 | 3,9 (−7,6 a 15,5) | 0,975 (0,886 a 1,064) | Sin precisión |
| R4a | O₃ | Invitado2 | F(2; 5) = 48,6; p < 0,001 | 2,65 (−0,51 a 5,80) | 0,980 (0,956 a 1,005) | Sin precisión |
| R4b | O₃ | Invitado1 | F(3; 7) = 17,8; p = 0,001 | 0,28 (−0,94 a 1,50) | 1,010 (0,999 a 1,020) | Sin efecto significativo |
| R4b | O₃ | Invitado2 | F(3; 7) = 52,4; p < 0,001 | 2,06 (1,54 a 2,58) | 1,002 (0,997 a 1,006) | Constante |

Las unidades del intercepto son µmol/mol para CO y nmol/mol para los demás gases. La regresión incluye el nivel cero y trata las horas como réplicas, por lo que sus intervalos son optimistas. «Constante» y «proporcional» describen la forma de la diferencia en los niveles con gas; no son un diagnóstico del analizador.

Dos casos ilustran la diferencia:

- **NO₂ de Invitado2 en R2.** La desviación pasa de −1,9 % en 140 nmol/mol a −13,3 % en 30 nmol/mol. En unidades absolutas es casi constante, entre −2,7 y −4,7 nmol/mol (ANOVA de D, p = 0,08). La diferencia medida en el nivel cero fue de solo −0,40 nmol/mol, así que el desplazamiento aparece con gas y no corresponde a un error de cero.
- **NO de Invitado2 en R2.** D% no cambia entre niveles (2,5 % a 3,0 %; p = 0,25). Es una diferencia proporcional de 3,0 %.

Las pruebas t por pares entre niveles (63 pares significativos tras Holm) están en `03_t_pares_entre_niveles.csv`.

## 5. Un mismo laboratorio en sus dos participaciones

### 5.1 Invitado2 entre R1 y R2 (gases distintos)

R1 midió CO y SO₂; R2 midió O₃, NO y NO₂. Como no comparten gas, la comparación solo es posible sobre el sesgo relativo.

- El ANOVA entre los cinco gases es significativo (F(4; 55) = 35,0; p < 0,001; Kruskal-Wallis, p < 0,001).
- La prueba de Tukey atribuye toda la diferencia al NO₂, que se separa de los otros cuatro gases entre 8,3 y 10,4 puntos porcentuales (p < 0,001 en los cuatro contrastes). CO, SO₂, O₃ y NO no se distinguen entre sí (p ≥ 0,23).
- La prueba t de Welch entre rondas da 2,79 % en R1 frente a −0,50 % en R2 (p = 0,001), pero la diferencia desaparece al excluir el NO₂: 2,79 % frente a 2,55 % (t = 0,52; p = 0,60).

Fuera del NO₂, el laboratorio leyó de forma estable entre 1,7 % y 3,8 % por encima de la referencia en cuatro gases y dos fechas. Sin el NO₂ queda una diferencia menor entre gases (F(3; 44) = 5,1; p = 0,004), que corresponde al CO (3,8 %) frente al SO₂ (1,7 %).

Esta comparación tiene dos limitaciones. Las varianzas no son homogéneas (Bartlett, p < 0,001) y los residuos no son normales, por eso se reporta también Kruskal-Wallis. Además, las horas de un mismo gas no son réplicas independientes de la ronda.

### 5.2 Invitado2 en ozono: R2 (abril) frente a R4b (noviembre)

| Nivel (nmol/mol) | D en R2 | D en R4b | Diferencia (IC 95 %) | p (Welch) |
|---|---|---|---|---|
| 180 | −0,40 | 2,28 | −2,69 (−8,69 a 3,32) | 0,20 |
| 120 | 1,79 | 2,13 | −0,34 (−1,18 a 0,49) | 0,29 |
| 80 | 1,91 | 2,63 | −0,72 (−3,19 a 1,75) | 0,19 |
| 40 | 2,32 | 2,25 | 0,07 (−0,61 a 0,74) | 0,76 |

**No se detectan diferencias por nivel entre abril y noviembre**, aunque los intervalos son amplios, sobre todo en 180 nmol/mol. El ANOVA de dos factores sobre D% no encuentra interacción sesión × nivel (F(3; 15) = 1,0; p = 0,40), es decir, el perfil por nivel es el mismo. Sí detecta un efecto medio de la sesión (F(1; 15) = 9,5; p = 0,008), equivalente a unos 0,8 puntos porcentuales más en noviembre. Parte de ese aumento se debe a que la referencia leyó menos en los niveles bajos de R4, lo que eleva D% aunque D no cambie. La regresión coincide: intercepto de 2,45 nmol/mol en abril y 2,06 en noviembre, con pendientes de 0,988 y 1,002.

### 5.3 Invitado1 en ozono: R3 (julio) frente a R4b (noviembre)

| Nivel (nmol/mol) | D en R3 | D en R4b | Diferencia (IC 95 %) | p (Welch) | p (Holm) |
|---|---|---|---|---|---|
| 180 | 2,21 | 2,73 | −0,52 (−3,51 a 2,47) | 0,65 | 0,65 |
| 120 | 2,06 | 0,17 | 1,90 (1,26 a 2,53) | 0,002 | 0,008 |
| 80 | 1,91 | 1,14 | 0,77 (0,22 a 1,31) | 0,021 | 0,062 |
| 40 | 0,89 | 1,08 | −0,19 (−0,57 a 0,20) | 0,23 | 0,46 |

**El sesgo medio no cambió** (1,87 % en julio y 1,55 % en noviembre; efecto de sesión, p = 0,13) y la pendiente es prácticamente la misma (1,009 y 1,010). El perfil por nivel sí cambió (interacción, F(3; 15) = 8,0; p = 0,002), por el nivel de 120 nmol/mol, donde la desviación bajó de 2,06 a 0,17 nmol/mol.

![Ozono: desviación relativa por nivel en las cuatro sesiones](figuras/fig1_o3_Dpct_por_ronda.png)

### 5.4 La sesión del 25 de noviembre (R4a)

Las comparaciones con R4a no son concluyentes. En el nivel de 180 nmol/mol, la primera hora de Invitado1 tuvo una desviación estándar minuto a minuto de 25,7 nmol/mol. Con esa hora, D medio es −1,58 nmol/mol; sin ella, 4,87. La única diferencia significativa frente a la participación anterior (Invitado1, 80 nmol/mol, p = 0,003) descansa en dos horas de una jornada que se suspendió por la falla del aire acondicionado.

La inestabilidad se concentra en ese analizador y en esa hora. La desviación estándar residual entre horas de Invitado1 fue de 7,30 nmol/mol en R4a frente a 0,68 en R4b; sin la primera hora baja a 2,04. La referencia e Invitado2 midieron con una dispersión parecida a la de R4b. Los datos no permiten atribuir esa hora a la temperatura.

Se recomienda no usar R4a para evaluar a los laboratorios ni para estimar la repetibilidad del esquema.

## 6. Los dos laboratorios medidos a la vez en R4b

Es la única comparación directa entre participantes, porque ambos midieron la misma mezcla en las mismas horas.

| Nivel (nmol/mol) | Horas | Invitado1 − Invitado2 | IC 95 % | p | p (Holm) |
|---|---|---|---|---|---|
| 180 | 3 | 0,44 | −2,82 a 3,71 | 0,62 | 0,62 |
| 120 | 3 | −1,96 | −3,09 a −0,84 | 0,017 | 0,069 |
| 80 | 2 | −1,49 | −3,45 a 0,47 | 0,066 | 0,13 |
| 40 | 3 | −1,17 | −1,93 a −0,40 | 0,022 | 0,069 |

Nivel por nivel, ninguna diferencia supera el ajuste de Holm. Al analizar los cuatro niveles juntos, con las horas como bloque, **los dos laboratorios sí difieren** (F(1; 7) = 70,3; p < 0,001) y la diferencia depende del nivel (interacción, F(3; 7) = 15,2; p = 0,002). Invitado2 lee en promedio 1,6 puntos porcentuales más que Invitado1.

Esta conclusión depende de tratar las horas como réplicas. Si se comparan solo las medias de los cuatro niveles, la diferencia es de −1,05 nmol/mol (IC 95 %: −2,71 a 0,62; p = 0,14). Además, los laboratorios no intercambiaron de puesto, así que la diferencia entre ellos no puede separarse de una posible diferencia entre salidas del distribuidor.

## 7. La referencia frente al valor nominal

En ozono los niveles nominales fueron iguales en R2, R3 y R4, lo que permite comparar la lectura de la referencia entre rondas.

| Nivel (nmol/mol) | R2 | R3 | R4a | R4b |
|---|---|---|---|---|
| 180 | 1,20 | 0,93 | 0,94 | −0,26 |
| 120 | 0,71 | 1,46 | −1,71 | −1,36 |
| 80 | 0,42 | 0,70 | −3,81 | −3,33 |
| 40 | −0,49 | 0,40 | sin dato | −4,62 |

Los valores son ref − nominal, en nmol/mol.

En R4 se cambió el sistema de generación (calibrador T700U y generador de aire cero N701H). El valor asignado proviene de la referencia y no del valor nominal, así que esta diferencia no entra en la evaluación de los participantes. Solo debe tenerse en cuenta al comparar D% entre rondas, porque un denominador menor eleva el porcentaje.

## 8. Qué significa para la viabilidad del servicio

**Lo que los datos respaldan**

- **El método discrimina.** Con tres horas por nivel se detectan desviaciones de 1 a 2 nmol/mol en O₃, NO y NO₂, de 2,4 nmol/mol en SO₂ y de 0,07 µmol/mol en CO. La desviación estándar residual entre horas en O₃ fue de 0,72 nmol/mol en R3 y de 0,35 a 0,68 en R4b.
- **El resultado es útil para el participante.** El análisis por niveles muestra si la diferencia frente a la referencia es constante o crece con la concentración, que es el punto de partida para que el laboratorio revise su analizador.
- **La medición simultánea funciona.** En R4b dos laboratorios midieron la misma mezcla durante 12 horas.

**Lo que los datos no respaldan todavía**

- **La equivalencia entre puestos.** En R4b solo hubo dos participantes y no se intercambiaron de puesto.
- **NO, NO₂, CO y SO₂ con más de un participante.** Solo hay una ronda por gas y laboratorio, sin repetición.
- **Usar la jornada del 25 de noviembre.** Se suspendió y tuvo que repetirse completa.

**Recomendaciones para las siguientes rondas**

1. Intercambiar los analizadores de puesto en al menos un nivel para medir la homogeneidad entre salidas.
2. Medir tres horas por nivel como mínimo. Con dos horas la prueba pareada tiene un grado de libertad y casi ninguna potencia.
3. Establecer un criterio escrito de estabilidad para aceptar una hora, por ejemplo un límite a la desviación estándar minuto a minuto. La hora inestable del 25 de noviembre pasó el control de número de datos.
4. Variar el orden de los niveles. Todas las rondas bajaron en el mismo orden, así que el efecto del nivel no puede separarse del paso del tiempo.

## 9. Limitaciones

- **Tamaño de muestra.** Con tres horas por nivel los intervalos de confianza son amplios. La falta de significancia no demuestra equivalencia.
- **Multiplicidad.** Se hicieron más de 150 pruebas. Se reportan valores ajustados por Holm dentro de cada familia; los hallazgos principales se apoyan en los ANOVA y en las regresiones, no en pruebas aisladas.
- **Independencia.** Las horas consecutivas de un mismo nivel pueden estar correlacionadas, lo que haría las pruebas algo optimistas.
- **Supuestos.** La normalidad de los residuos se rechazó en 4 de las 24 series del ANOVA entre niveles. En dos de ellas Kruskal-Wallis coincide con el ANOVA. En las otras dos no coincide: en O₃ de R2 (variable D) solo Kruskal-Wallis es significativo y en NO de R3 (variable D) solo lo es el ANOVA. Las conclusiones del subinforme se apoyan en D%, donde ambos contrastes coinciden salvo en O₃ de R3.
- **Referencia.** D mide la diferencia frente al analizador de referencia de cada ronda. Si la referencia cambió entre rondas, parte de la diferencia entre participaciones le corresponde a ella. 
- **Nivel y tiempo.** Los niveles se midieron siempre en el mismo orden descendente; una deriva a lo largo de la jornada se confundiría con un efecto del nivel.
- **Datos de R4.** Los intervalos horarios de R4 se infirieron de los cambios de nivel del calibrador y están pendientes de formalizar en los registros de la ronda.

## 10. Archivos

| Archivo | Contenido |
|---|---|
| `analisis_estadistico.R` | Script que reproduce todas las tablas y figuras |
| `tablas/00_datos_horarios.csv` | Los 145 promedios horarios pareados |
| `tablas/01_t_pareada_por_nivel.csv` | Prueba t pareada por nivel |
| `tablas/02_anova_entre_niveles.csv` | ANOVA de un factor, Shapiro-Wilk y Kruskal-Wallis |
| `tablas/03_t_pares_entre_niveles.csv` | Pruebas t por pares entre niveles |
| `tablas/04_sesgo_global_y_linealidad.csv` | Sesgo relativo medio y regresión |
| `tablas/05a` a `05c` | Invitado2 entre R1 y R2: ANOVA por gas, Tukey y Welch |
| `tablas/06` y `07` | Ozono: participación anterior frente a R4 |
| `tablas/08` a `10` | R4: comparación entre laboratorios y sensibilidad de R4a |
| `tablas/11` | Referencia frente a nominal |
| `figuras/` | Las tres figuras del subinforme |
