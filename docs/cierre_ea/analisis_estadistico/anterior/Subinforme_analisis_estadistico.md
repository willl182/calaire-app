---
title: "Subinforme de análisis estadístico: efecto de la falla del aire acondicionado en la ronda R4"
subtitle: "Anexo del informe final de cierre · Proyecto 61134 · Laboratorio CALAIRE"
date: "Diciembre de 2026"
lang: es
---

## 1. Pregunta

El 25 de noviembre se dañó el aire acondicionado y la corrida de O₃ se repitió el 26 y el 27 con el aire funcionando. ¿La falla cambió lo que midió cada equipo?

Se compara cada equipo consigo mismo, en el mismo nivel, entre los dos días. Se usan los promedios horarios de los niveles de 180, 120 y 80 nmol/mol, los únicos medidos ambos días.

## 2. Temperatura

El registrador del salón perdió sus datos. Los registros internos del calibrador T700U muestran la diferencia entre los dos días:

| T700U (°C) | 25 nov | 26-27 nov |
|---|---|---|
| Gabinete | 38,7 (35,7 a 40,0) | 27,6 (24,5 a 30,5) |
| Lámpara del fotómetro (consigna 58) | 60,5 (58,6 a 61,6) | 58,0 |

El 25 hizo unos 11 °C más dentro del calibrador, y su lámpara perdió la regulación. La concentración generada fue la misma ambos días (180,0; 120,0 y 80,0 nmol/mol según el propio T700U).

## 3. Comparación de los dos días

| Equipo | Nivel | 25 nov | 26-27 nov | Diferencia | p |
|---|---|---|---|---|---|
| Referencia | 180 | 180,9 | 179,7 | +1,2 | 0,17 |
| | 120 | 118,3 | 118,6 | −0,4 | 0,22 |
| | 80 | 76,2 | 76,7 | −0,5 | 0,29 |
| Invitado1 | 180 | 179,4 | 182,5 | −3,1 | 0,71 |
| | 120 | 119,7 | 118,8 | +0,9 | 0,18 |
| | 80 | 80,5 | 77,8 | +2,7 | 0,059 |
| Invitado2 | 180 | 178,9 | 182,0 | −3,1 | 0,12 |
| | 120 | 119,7 | 120,8 | −1,1 | 0,005 |
| | 80 | 78,8 | 79,3 | −0,6 | 0,41 |

Medias horarias en nmol/mol. Diferencia = 25 menos 26-27. p: prueba t de Welch.

| Equipo | Variación entre horas el 25 | Variación entre horas el 26-27 |
|---|---|---|
| Referencia | 0,69 | 0,21 |
| Invitado1 | 7,84 | 0,60 |
| Invitado2 | 1,37 | 0,37 |

Desviación estándar entre promedios horarios del mismo nivel, en nmol/mol.

![Lectura de cada equipo frente al nivel nominal, por día](figuras/fig2_lecturas_por_equipo_y_dia.png)

## 4. Resultado

**La falla sí afectó las mediciones.**

- **Referencia:** mantuvo su nivel (diferencias de 1,2 nmol/mol o menos, ninguna significativa), pero fue tres veces menos estable entre horas.
- **Invitado1:** su primera hora en 180 nmol/mol fue inestable (165,4 nmol/mol, con variación minuto a minuto de 25,7). En el resto del día leyó más alto que el 26-27, hasta 2,7 nmol/mol en 80.
- **Invitado2:** leyó más bajo el 25 en los tres niveles, hasta 3,1 nmol/mol en 180, y fue tres veces menos estable entre horas.

Los cambios son de 1 a 3 nmol/mol (1 % a 3,5 %), del mismo orden que el sesgo que se quiere evaluar en cada participante. **Los datos del 25 no sirven para la evaluación**, como se decidió en la ronda.

**Limitación.** El 25 se midió de día y el 26-27 de noche, después de reiniciar los equipos, así que no todo el cambio puede atribuirse con certeza a la temperatura.

## 5. Archivos

El script `efecto_aire_acondicionado.R` reproduce las tablas y las figuras. Datos: `data/ultima_ronda/horarios_borrador.csv` y `Datos T700U prueba piloto/`.
