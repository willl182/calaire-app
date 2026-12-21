---
title: "Subinforme de análisis estadístico: referencia CALAIRE y participantes en las rondas de 2026"
subtitle: "Anexo del informe final de cierre · Proyecto 61134 · Laboratorio CALAIRE"
date: "Diciembre de 2026"
lang: es
---

## 1. Objetivo

Describir cómo se comportaron la referencia de CALAIRE y los participantes en cada nivel de concentración, qué puntajes de desempeño obtuvieron los participantes y si eso cambió entre las rondas de abril–mayo, julio y noviembre de 2026.

## 2. Datos y método

| Periodo | Fechas | Gases | Participante | Datos |
|---|---|---|---|---|
| Abril–mayo | 23–24 abr | CO, SO₂ | Invitado2 | Datos ronda 1 |
| | 30 abr – 2 may | O₃, NO, NO₂ | Invitado2 | Datos ronda 2 |
| Julio | 15–16 jul | O₃, NO, NO₂ | Invitado1 | Datos ronda 3 |
| Noviembre | 26–27 nov | O₃ | Invitado1 y Invitado2 | Datos ronda 4 |

- **Unidad de análisis:** el promedio horario de cada equipo. Cada nivel tiene tres horas.
- **Diferencia frente a la referencia:** D = participante − referencia, en la misma hora. D % = 100 · D / referencia.
- **Pruebas** (nivel de significancia 0,05):
  - t de Student pareada: si D es distinta de cero en cada nivel.
  - ANOVA de una vía: si D % cambia entre niveles.
  - Las mismas pruebas se aplican a los puntajes z (sección 6).
- **Comprobación de datos:** los promedios horarios coinciden con los datos minuto a minuto (`data_o3.csv`, `Datos pruebas NO-NOx 1 may_2026.csv` y `O3_consolidado_interno.csv`) con diferencias de 0,03 nmol/mol o menos. En noviembre también coinciden con `pt_app_2026-11-26-27_BORRADOR.csv`.

Con tres horas por nivel, las pruebas solo detectan diferencias que se repiten hora tras hora. Un p pequeño indica que la diferencia es consistente, no que sea grande.

## 3. La referencia de CALAIRE

### 3.1 Ozono: lecturas de la referencia

| Nivel (nmol/mol) | Abril–mayo | Julio | Noviembre |
|---|---|---|---|
| 180 | 181,2 ± 1,6 | 180,9 ± 0,2 | 179,7 ± 0,3 |
| 120 | 120,7 ± 0,6 | 121,5 ± 0,4 | 118,6 ± 0,2 |
| 80 | 80,4 ± 0,0 | 80,7 ± 0,1 | 76,7 ± 0,1 |
| 40 | 39,5 ± 0,1 | 40,4 ± 0,1 | 35,4 ± 0,1 |

Media ± desviación estándar de los tres promedios horarios, en nmol/mol.

![Lecturas de O₃ de la referencia y de los participantes en cada ronda](figuras/S_fig1_o3_lecturas_por_ronda.png)

- **Estabilidad entre horas:** la desviación entre horas fue de 0,35 nmol/mol o menos, salvo en abril en 180 y 120 nmol/mol (1,6 y 0,6 nmol/mol), cuando el sistema aún se estaba estabilizando.

### 3.2 Otros gases

| Gas | Periodo | Nivel alto | Medio-alto | Medio-bajo | Bajo |
|---|---|---|---|---|---|
| NO | Abril–mayo | 179,5 ± 0,6 | 118,8 ± 0,8 | 77,8 ± 0,6 | 37,1 ± 0,1 |
| NO | Julio | 181,7 ± 0,1 | 120,7 ± 0,8 | 80,4 ± 0,1 | 38,6 ± 0,1 |
| NO₂ | Abril–mayo | 140,7 ± 0,3 | 106,1 ± 0,1 | 61,7 ± 0,1 | 32,1 ± 0,1 |
| NO₂ | Julio | 154,0 ± 0,0 | 122,1 ± 0,1 | 66,0 ± 0,2 | 33,5 ± 0,1 |
| CO (µmol/mol) | Abril–mayo | 6,29 ± 0,02 | 4,17 ± 0,02 | 2,77 ± 0,01 | 1,39 ± 0,01 |
| SO₂ | Abril–mayo | 179,1 ± 1,6 | 120,7 ± 0,3 | 80,5 ± 0,1 | 40,5 ± 0,1 |

Media ± desviación estándar de los promedios horarios de la referencia, en nmol/mol salvo CO.

- La referencia fue estable entre horas: 0,8 nmol/mol o menos en NO y NO₂, y 0,02 µmol/mol o menos en CO. La excepción es el nivel alto de SO₂ (1,6 nmol/mol).
- En NO y NO₂ los niveles de abril y de julio no fueron los mismos, así que la referencia no se compara entre esas rondas.

## 4. Participantes frente a la referencia

### 4.1 Ozono

| Ronda · participante | 180 | 120 | 80 | 40 |
|---|---|---|---|---|
| Abril–mayo · Invitado2 | −0,4 (−0,2 %) ns | +1,8 (+1,5 %) | +1,9 (+2,4 %) | +2,3 (+5,9 %) |
| Julio · Invitado1 | +2,2 (+1,2 %) ns | +2,1 (+1,7 %) | +1,9 (+2,4 %) | +0,9 (+2,2 %) |
| Noviembre · Invitado1 | +2,7 (+1,5 %) ns | +0,2 (+0,1 %) ns | +1,1 (+1,5 %) | +1,1 (+3,1 %) |
| Noviembre · Invitado2 | +2,3 (+1,3 %) | +2,1 (+1,8 %) | +2,6 (+3,4 %) | +2,2 (+6,4 %) |

Diferencia media participante − referencia en nmol/mol y, entre paréntesis, en porcentaje. ns: no significativa (t pareada, p ≥ 0,05). Las demás tienen p < 0,05.

![Diferencia de cada participante frente a la referencia en O₃](figuras/S_fig2_o3_participantes_por_ronda.png)

- Los dos participantes leyeron **por encima de la referencia** en casi todos los niveles y rondas, entre 1 y 3 nmol/mol.
- La diferencia es parecida en nmol/mol en todos los niveles. Por eso, en porcentaje, crece en los niveles bajos (hasta 6 % en 40 nmol/mol para Invitado2). El ANOVA confirma que D % cambia entre niveles en tres de los cuatro casos (p < 0,001); en Invitado1 en julio queda en el límite (p = 0,053).
- En 180 nmol/mol las horas fueron más variables (la desviación de D entre horas fue de 1,2 a 2,5 nmol/mol), y con tres horas la prueba no alcanza a confirmar la diferencia.

### 4.2 NO, NO₂, CO y SO₂ (abril–mayo y julio)

| Gas | Participante | Nivel alto | Medio-alto | Medio-bajo | Bajo | p (ANOVA entre niveles) |
|---|---|---|---|---|---|---|
| NO | Invitado2 (abr–may) | +2,8 % | +2,6 % | +2,5 % | +3,0 % | 0,25 |
| NO | Invitado1 (jul) | −1,0 % | −0,6 % | −0,8 % | −1,6 % | 0,009 |
| NO₂ | Invitado2 (abr–may) | −1,9 % | −3,5 % | −7,7 % | −13,3 % | < 0,001 |
| NO₂ | Invitado1 (jul) | — | +0,7 % | +2,8 % | +5,5 % | 0,001 |
| CO | Invitado2 (abr–may) | +3,1 % | +3,8 % | +3,5 % | +4,9 % | 0,002 |
| SO₂ | Invitado2 (abr–may) | +3,0 % | +2,0 % | +1,1 % | +0,7 % ns | < 0,001 |

D % medio por nivel. Todas las diferencias con la referencia son significativas (t pareada, p < 0,05) salvo la marcada ns.

![Diferencia de cada participante frente a la referencia en NO, NO₂, CO y SO₂](figuras/S_fig3_otros_gases.png)

- **Invitado2 (abril–mayo):** leyó por encima de la referencia en NO, CO y SO₂ (entre +0,7 % y +4,9 %) y por debajo en NO₂ (entre −2,7 y −4,7 nmol/mol, es decir, de −1,9 % a −13,3 %). En NO la diferencia es un porcentaje casi fijo (ANOVA p = 0,25): un error de ganancia de cerca de +2,7 %.
- **Invitado1 (julio):** leyó ligeramente por debajo en NO (−0,6 a −1,8 nmol/mol) y por encima en NO₂ (+0,8 a +1,9 nmol/mol).
- NO y NO₂ los midió un participante distinto en cada ronda, así que para esos gases no se puede ver cómo cambió un mismo laboratorio entre rondas.

### 4.3 CO y SO₂ (abril)

| Gas | Nivel | Referencia | Invitado2 | D % | z |
|---|---|---|---|---|---|
| CO (µmol/mol) | 0 | −0,02 | 0,04 | — | 0,59 |
| | 6,3 | 6,29 | 6,49 | +3,1 % | 0,78 |
| | 4,2 | 4,17 | 4,32 | +3,8 % | 0,79 |
| | 2,8 | 2,77 | 2,87 | +3,5 % | 0,59 |
| | 1,4 | 1,39 | 1,46 | +4,9 % | 0,52 |
| SO₂ (nmol/mol) | 0 | −0,03 | 0,27 | — | 0,30 |
| | 179 | 179,1 | 184,5 | +3,0 % | 1,10 |
| | 119 | 120,7 | 123,1 | +2,0 % | 0,66 |
| | 80 | 80,5 | 81,4 | +1,1 % | 0,33 |
| | 40 | 40,5 | 40,8 | +0,7 % ns | 0,16 |

Medias de los promedios horarios. z con σ_pt de expertos (sección 6). ns: diferencia no significativa (t pareada).

- **CO:** Invitado2 leyó entre 3 % y 5 % por encima de la referencia en todos los niveles. Sus puntajes z van de 0,52 a 0,79.
- **SO₂:** la diferencia baja con la concentración, de +3,0 % en el nivel alto a +0,7 % en el bajo. Sus puntajes z van de 0,16 a 1,10.
- Los diez puntajes de CO y SO₂ son satisfactorios.

## 5. Cambios entre rondas (ozono, mismo participante)

| Participante | Nivel | D % antes | D % noviembre | Cambio |
|---|---|---|---|---|
| Invitado2 (abril–mayo → noviembre) | 180 | −0,2 % | +1,3 % | +1,5 |
| | 120 | +1,5 % | +1,8 % | +0,3 |
| | 80 | +2,4 % | +3,4 % | +1,1 |
| | 40 | +5,9 % | +6,4 % | +0,5 |
| Invitado1 (julio → noviembre) | 180 | +1,2 % | +1,5 % | +0,3 |
| | 120 | +1,7 % | +0,1 % | −1,6 |
| | 80 | +2,4 % | +1,5 % | −0,9 |
| | 40 | +2,2 % | +3,1 % | +0,8 |

Cambio en puntos porcentuales.

- **Invitado2** se comportó casi igual en abril y en noviembre: lee unos 2 nmol/mol por encima de la referencia. Los cambios por nivel son de 1,5 puntos o menos.
- **Invitado1** también mantuvo una diferencia positiva y pequeña. En noviembre bajó en 120 y 80 nmol/mol (hasta 1,6 puntos) y subió algo en 180 y 40. Los cambios van en sentidos distintos según el nivel, así que no muestran una deriva del equipo.
- **Noviembre, Invitado1 frente a Invitado2** (misma hora, t pareada): Invitado2 leyó entre 1,2 y 2,0 nmol/mol más que Invitado1 en 120, 80 y 40 nmol/mol (p entre 0,006 y 0,022). En 180 nmol/mol leyeron lo mismo (diferencia 0,4 nmol/mol, p = 0,62).

## 6. Puntajes de desempeño (z)

### 6.1 Método

- **Valor asignado (x_pt):** media de la referencia en el nivel.
- **Desviación para la evaluación (σ_pt):** modelo de expertos de pt_app. O₃: 0,020·x_pt + 1 (modelo de ERLAP); NO: 0,024·x_pt + 1; NO₂: 0,028·x_pt + 1,4; SO₂: 0,022·x_pt + 1, en nmol/mol; CO: 0,024·x_pt + 0,1 µmol/mol.
- **Puntaje:** z = (x − x_pt) / σ_pt, con x la media del participante en el nivel. Satisfactorio si |z| ≤ 2; cuestionable si 2 < |z| < 3; no satisfactorio si |z| ≥ 3.
- **Por qué z:** la incertidumbre de la referencia es despreciable frente a σ_pt. Calculada con los datos (desviación de los promedios horarios / √3), es como máximo el 20 % de σ_pt, por debajo del límite de 30 % de ISO 13528.
- En abril y julio los informes de ronda usaron ζ o Eₙ con fines formativos. Aquí todas las rondas se recalculan con z para compararlas con el mismo criterio. Los valores de noviembre coinciden con los del informe final.

### 6.2 Ozono

| Ronda · participante | 0 | 180 | 120 | 80 | 40 |
|---|---|---|---|---|---|
| Abril–mayo · Invitado2 | 0,25 | −0,09 | 0,52 | 0,73 | 1,29 |
| Julio · Invitado1 | 0,67 | 0,48 | 0,60 | 0,73 | 0,49 |
| Noviembre · Invitado1 | 0,34 | 0,59 | 0,05 | 0,44 | 0,63 |
| Noviembre · Invitado2 | 1,37 | 0,50 | 0,63 | 1,04 | 1,32 |

Puntaje z por nivel (nmol/mol). Todos satisfactorios.

### 6.3 NO, NO₂, CO y SO₂

| Gas | Participante | Cero | Nivel alto | Medio-alto | Medio-bajo | Bajo |
|---|---|---|---|---|---|---|
| NO | Invitado2 (abr–may) | −0,83 | 0,95 | 0,82 | 0,67 | 0,59 |
| NO | Invitado1 (jul) | 0,24 | −0,34 | −0,19 | −0,23 | −0,32 |
| NO₂ | Invitado2 (abr–may) | −0,29 | −0,51 | −0,84 | −1,52 | −1,85 |
| NO₂ | Invitado1 (jul) | −0,68 | — | 0,18 | 0,57 | 0,78 |
| CO | Invitado2 (abr–may) | 0,59 | 0,78 | 0,79 | 0,59 | 0,52 |
| SO₂ | Invitado2 (abr–may) | 0,30 | 1,10 | 0,66 | 0,33 | 0,16 |

Puntaje z por nivel. Todos satisfactorios.

![Puntajes z por gas, nivel y ronda](figuras/S_fig4_puntajes_z.png)

- **Los 49 puntajes son satisfactorios.** El mayor en valor absoluto es −1,85 (NO₂, Invitado2, nivel bajo). En O₃ el mayor es 1,37 (Invitado2, nivel cero de noviembre).
- **El puntaje sigue a la diferencia con la referencia.** Como σ_pt tiene una parte fija, una diferencia casi constante en nmol/mol da puntajes más altos en los niveles bajos. El ANOVA con los puntajes horarios muestra cambios entre niveles en la mayoría de los casos (p ≤ 0,003); no los muestra en NO (los dos participantes) ni en O₃ de Invitado1 en julio.
- **NO₂ de Invitado2** es el caso que más se acerca al límite: su puntaje crece en valor absoluto al bajar el nivel, de −0,51 a −1,85.

### 6.4 Ozono entre rondas

| Participante | Nivel | z antes | z noviembre | Cambio |
|---|---|---|---|---|
| Invitado2 (abril–mayo → noviembre) | 0 | 0,25 | 1,37 | +1,12 |
| | 180 | −0,09 | 0,50 | +0,58 |
| | 120 | 0,52 | 0,63 | +0,11 |
| | 80 | 0,73 | 1,04 | +0,31 |
| | 40 | 1,29 | 1,32 | +0,02 |
| Invitado1 (julio → noviembre) | 0 | 0,67 | 0,34 | −0,33 |
| | 180 | 0,48 | 0,59 | +0,12 |
| | 120 | 0,60 | 0,05 | −0,55 |
| | 80 | 0,73 | 0,44 | −0,29 |
| | 40 | 0,49 | 0,63 | +0,14 |

- **Invitado2:** sus puntajes subieron en promedio 0,43 entre abril y noviembre, sobre todo en el nivel cero. El cambio no es significativo (t pareada sobre los cinco niveles, p = 0,10).
- **Invitado1:** sus puntajes bajaron en promedio 0,18 entre julio y noviembre. Tampoco es significativo (p = 0,24).
- **Noviembre, a la misma hora:** el puntaje de Invitado2 fue en promedio 0,56 mayor que el de Invitado1 (t pareada, p = 0,038). Los dos quedaron satisfactorios en todos los niveles.

## 7. Conclusiones

1. La referencia de CALAIRE fue estable entre horas. En O₃ la desviación entre horas fue de 0,35 nmol/mol o menos, salvo el inicio de la ronda de abril; en NO y SO₂ llegó a 0,8 y 1,6 nmol/mol en algunos niveles.
2. En O₃ los dos participantes leen de forma consistente entre 1 y 3 nmol/mol por encima de la referencia. Esa diferencia es estable entre rondas: los cambios observados son de 1,6 puntos porcentuales o menos.
3. Como la diferencia es casi fija en nmol/mol, pesa más en los niveles bajos: en 40 nmol/mol llega a 3 % (Invitado1) y 6 % (Invitado2).
4. En los demás gases las diferencias con la referencia fueron de 3 % o menos en NO y SO₂ y de 5 % o menos en CO. El NO₂ tuvo las mayores diferencias en los niveles bajos (hasta −13 % en abril y +5,5 % en julio).
5. Los 49 puntajes z son satisfactorios (|z| ≤ 2; el mayor, −1,85 en NO₂). En O₃ los puntajes de cada participante no cambiaron de forma significativa entre rondas.

## 8. Archivos

- Script: `docs/cierre_ea/analisis_estadistico/analisis_descriptivo_rondas.R`. Se ejecuta desde la raíz de calaire-app.
- Tablas (`tablas/`): `S0_datos_horarios.csv`, `S1_descriptiva_por_nivel.csv`, `S2_referencia_por_nivel.csv`, `S4_participante_vs_referencia_t_pareada.csv`, `S5_anova_Dpct_entre_niveles.csv`, `S6_o3_cambio_entre_rondas.csv`, `S7_nov_invitado1_vs_invitado2_t_pareada.csv`; puntajes: `S8_puntajes_z.csv`, `S9_puntajes_z_resumen.csv`, `S10_anova_z_entre_niveles.csv`, `S11_o3_z_entre_rondas.csv`, `S12_o3_z_entre_rondas_t_pareada.csv` y `S13_nov_z_invitado2_vs_invitado1.csv`.
- Figuras (`figuras/`): `S_fig1_o3_lecturas_por_ronda.png`, `S_fig2_o3_participantes_por_ronda.png`, `S_fig3_otros_gases.png` y `S_fig4_puntajes_z.png`.
- El efecto de la falla del aire acondicionado del 25 de noviembre está en `efecto_aire_acondicionado.R`.
