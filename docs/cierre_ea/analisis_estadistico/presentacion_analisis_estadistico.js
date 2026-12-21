// Presentación del subinforme de análisis estadístico · Proyecto 61134
// Mismo estilo que Presentacion_informe_final_61134.pptx (tema, diseños PORTADA / SECCION / CONTENIDO, tarjetas).
// Uso: node presentacion_analisis_estadistico.js <carpeta_salida> [ruta apply_theme.js]
const path = require("path");
const pptxgen = require("pptxgenjs");

const OUT = process.argv[2] || __dirname;
const APPLY = process.argv[3];
const FIG = path.join(__dirname, "figuras");

const THEME = {
  name: "CALAIRE 61134", headFontFace: "Calibri", bodyFontFace: "Calibri",
  colors: { dk1: "1F2A30", lt1: "FFFFFF", dk2: "0E5E63", lt2: "EEF3F3", accent1: "0E7C80", accent2: "C2703D",
            accent3: "6B7F86", accent4: "9CC5C2", accent5: "E3B48F", accent6: "3F4F55", hlink: "0E7C80", folHlink: "6B7F86" },
};
const H = THEME.colors;

const pres = new pptxgen();
pres.layout = "LAYOUT_WIDE";            // 13,333 × 7,5 in
pres.theme = { headFontFace: "Calibri", bodyFontFace: "Calibri" };
pres.title = "Análisis estadístico de las rondas piloto";
pres.company = "Laboratorio CALAIRE";
const C = pres.SchemeColor;

// ---------- Diseños ----------
pres.defineSlideMaster({ title: "PORTADA", background: { color: "FFFFFF" }, objects: [
  { placeholder: { options: { name: "title", type: "title", x: 0.8, y: 2.1, w: 11.7, h: 1.9, fontSize: 38, bold: true, color: C.text2, align: "left", valign: "bottom" }, text: "" } },
  { placeholder: { options: { name: "body", type: "body", x: 0.8, y: 4.3, w: 11.7, h: 1.6, fontSize: 18, color: C.text1, align: "left", valign: "top" }, text: "" } },
] });
pres.defineSlideMaster({ title: "SECCION", background: { color: "FFFFFF" }, objects: [
  { placeholder: { options: { name: "title", type: "title", x: 0.8, y: 2.8, w: 11.7, h: 1.4, fontSize: 40, bold: true, color: C.text2, align: "left" }, text: "" } },
], slideNumber: { x: 12.3, y: 6.9, w: 0.6, h: 0.3, fontSize: 11, color: C.accent3 } });
pres.defineSlideMaster({ title: "CONTENIDO", background: { color: "FFFFFF" }, objects: [
  { placeholder: { options: { name: "title", type: "title", x: 0.6, y: 0.4, w: 12.1, h: 0.9, fontSize: 32, bold: true, color: C.text2, align: "left", valign: "middle", margin: 0 }, text: "" } },
  { text: { text: "Proyecto 61134 · Laboratorio CALAIRE · Análisis estadístico", options: { x: 0.6, y: 6.9, w: 6, h: 0.3, fontSize: 11, color: C.accent3, margin: 0, valign: "middle" } } },
], slideNumber: { x: 12.3, y: 6.9, w: 0.6, h: 0.3, fontSize: 11, color: C.accent3 } });

// ---------- Ayudas ----------
const contenido = (titulo, seccion) => { const s = pres.addSlide({ masterName: "CONTENIDO", sectionTitle: seccion }); s.addText(titulo, { placeholder: "title" }); return s; };
const seccion = (titulo) => { pres.addSection({ title: titulo }); const s = pres.addSlide({ masterName: "SECCION", sectionTitle: titulo }); s.addText(titulo, { placeholder: "title" }); return titulo; };
const tarjeta = (s, x, y, w, h, nombre) => s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.08, fill: { color: C.background2 }, line: { color: C.background2 }, objectName: nombre });
const vinetas = (s, items, o) => s.addText(items.map((t, i) => ({ text: t, options: { bullet: true, breakLine: i < items.length - 1 } })),
  Object.assign({ fontSize: 15, color: C.text1, valign: "top", paraSpaceAfter: 8, isTextBox: true }, o));
const dato = (s, x, y, w, h, valor, texto, color, i) => {
  tarjeta(s, x, y, w, h, "dato" + i);
  s.addText(valor, { x: x + 0.3, y: y + 0.2, w: w - 0.6, h: 1.0, fontSize: 40, bold: true, color: color || C.accent1, margin: 0, valign: "top", isTextBox: true });
  s.addText(texto, { x: x + 0.3, y: y + 1.2, w: w - 0.5, h: h - 1.35, fontSize: 15, color: C.text1, margin: 0, valign: "top", isTextBox: true });
};
const cab = (t) => ({ text: t, options: { bold: true, color: C.text2, fill: { color: C.background2 } } });
const tabla = (s, filas, o) => s.addTable(filas, Object.assign({ fontSize: 14, color: C.text1, border: { type: "solid", pt: 0.75, color: "C9D6D6" }, margin: [3, 6, 3, 6], valign: "middle" }, o));
const ejes = { catAxisLabelColor: H.accent3, valAxisLabelColor: H.accent3, catAxisLabelFontFace: "+mn-lt", valAxisLabelFontFace: "+mn-lt",
  catAxisLabelFontSize: 12, valAxisLabelFontSize: 11, valGridLine: { color: "E3E9E9", size: 0.75 }, catGridLine: { style: "none" },
  dataLabelFontFace: "+mn-lt", dataLabelFontSize: 10, dataLabelColor: H.dk1, legendFontFace: "+mn-lt", legendFontSize: 12, legendColor: H.dk1,
  titleFontFace: "+mn-lt", titleFontSize: 13, titleColor: H.dk2, catAxisTitleFontFace: "+mn-lt", valAxisTitleFontFace: "+mn-lt",
  catAxisTitleColor: H.accent3, valAxisTitleColor: H.accent3, catAxisTitleFontSize: 11, valAxisTitleFontSize: 11 };
const NIV = ["180", "120", "80", "40"];

// ---------- 1. Portada ----------
pres.addSection({ title: "Inicio" });
let s = pres.addSlide({ masterName: "PORTADA", sectionTitle: "Inicio" });
s.addText("Análisis estadístico de las rondas piloto: referencia CALAIRE y participantes", { placeholder: "title" });
s.addText([
  { text: "Subinforme del informe final del proyecto 61134", options: { bold: true, breakLine: true } },
  { text: "Rondas de abril–mayo, julio y noviembre de 2026", options: { breakLine: true } },
  { text: "Facultad de Minas · Laboratorio CALAIRE · Medellín · Diciembre de 2026" },
], { placeholder: "body" });

// ---------- 2. Balance ----------
s = contenido("Balance: referencia estable y diferencias pequeñas y constantes", "Inicio");
const bw = 2.85, bg = 0.233;
[["4", "rondas piloto analizadas"], ["≤ 0,35", "nmol/mol de variación entre horas de la referencia de O₃"],
 ["1 a 3", "nmol/mol por encima de la referencia leen los participantes en O₃"], ["49 de 49", "puntajes z satisfactorios"]]
  .forEach(([v, t], i) => dato(s, 0.6 + i * (bw + bg), 1.6, bw, 2.2, v, t, null, i));
vinetas(s, [
  "Medias, desviaciones y diferencias frente a la referencia, por nivel y por ronda.",
  "Puntajes z con σ_pt del método de expertos de pt_app. Pruebas sencillas: t de Student pareada y ANOVA de una vía.",
  "Lecturas de la referencia por nivel y ronda, con su variación entre horas.",
], { x: 0.6, y: 4.2, w: 12.1, h: 2.3 });

// ---------- 3. Datos y método ----------
s = contenido("Datos y método", "Inicio");
tabla(s, [
  [cab("Periodo"), cab("Fechas"), cab("Gases"), cab("Participante"), cab("Datos")],
  ["Abril–mayo", "23–24 abr", "CO, SO₂", "Invitado2", "Ronda 1"],
  ["", "30 abr – 2 may", "O₃, NO, NO₂", "Invitado2", "Ronda 2"],
  ["Julio", "15–16 jul", "O₃, NO, NO₂", "Invitado1", "Ronda 3"],
  ["Noviembre", "26–27 nov", "O₃", "Invitado1 y Invitado2", "Ronda 4"],
], { x: 0.6, y: 1.6, w: 7.4, colW: [1.35, 1.55, 1.35, 1.95, 1.2], rowH: 0.45 });
tarjeta(s, 8.4, 1.6, 4.3, 3.9, "metodo");
s.addText("Cómo se analizó", { x: 8.7, y: 1.8, w: 3.8, h: 0.4, fontSize: 18, bold: true, color: C.accent1, margin: 0, isTextBox: true });
vinetas(s, [
  "Unidad: promedio horario de cada equipo, tres horas por nivel.",
  "D = participante − referencia en la misma hora; D % = 100 · D / referencia.",
  "t pareada: si D es distinta de cero en cada nivel.",
  "ANOVA de una vía: si D % y z cambian entre niveles.",
], { x: 8.7, y: 2.35, w: 3.8, h: 4.0, fontSize: 14 });
s.addText("Los promedios horarios coinciden con los datos minuto a minuto (diferencias de 0,03 nmol/mol o menos).",
  { x: 0.6, y: 4.3, w: 7.4, h: 0.8, fontSize: 13, italic: true, color: C.accent3, margin: 0, isTextBox: true });

s = contenido("Noviembre: lecturas del día excluido (25) y del día válido (26–27)", "Inicio");
{
  const nv = (t) => ({ text: t, options: { bold: true } });
  const al = (t) => ({ text: t, options: { color: C.accent2, bold: true } });
  tabla(s, [
    [cab("Nivel"), cab("Hora"), cab("Ref. 25"), cab("Ref. 26–27"), cab("Inv1 25"), cab("Inv1 26–27"), cab("Inv2 25"), cab("Inv2 26–27")],
    [nv("180"), "1", "179,8", "179,5", al("165,4"), "182,7", "176,7", "181,4"],
    ["", "2", "181,2", "179,7", al("188,8"), "183,3", "179,3", "182,2"],
    ["", "3", "181,8", "180,0", "184,0", "181,4", "180,8", "182,4"],
    [nv("120"), "1", "118,7", "118,8", "118,9", "118,6", "119,5", "120,9"],
    ["", "2", "118,1", "118,7", "120,0", "119,0", "119,6", "120,5"],
    ["", "3", "118,0", "118,4", "120,4", "118,7", "119,9", "120,9"],
    [nv("80"), "1", "75,9", "76,7", "80,2", "77,9", "78,3", "79,4"],
    ["", "2", "76,5", "76,7", "80,8", "77,7", "79,2", "79,0"],
    ["", "3", "—", "76,8", "—", "77,8", "—", "79,6"],
    [nv("40"), "1", "—", "35,5", "—", "36,4", "—", "37,7"],
    ["", "2", "—", "35,3", "—", "36,5", "—", "37,3"],
    ["", "3", "—", "35,3", "—", "36,5", "—", "37,9"],
    [nv("0"), "1", "−0,4", "−0,4", "0,5", "−0,1", "−0,5", "0,9"],
  ], { x: 0.6, y: 1.45, w: 8.6, colW: [0.8, 0.7, 1.1, 1.25, 1.1, 1.25, 1.1, 1.3], rowH: 0.33, fontSize: 12, align: "center" });
}
s.addText("Promedios horarios de O₃ en nmol/mol. 25 nov: sin aire acondicionado; 26–27 nov: con aire.",
  { x: 0.6, y: 6.15, w: 8.6, h: 0.35, fontSize: 11, italic: true, color: C.accent3, margin: 0, isTextBox: true });
vinetas(s, [
  "El 25 no se alcanzó a medir 40 nmol/mol y 80 solo tuvo dos horas.",
  "El 25 el gabinete del calibrador estuvo a 38,6 °C, frente a 27,6 °C el 26–27.",
  "Invitado1 en 180 nmol/mol pasó de 165,4 a 188,8 entre horas el 25.",
  "Para el análisis solo se usan las lecturas del 26–27.",
], { x: 9.5, y: 1.5, w: 3.2, h: 4.9, fontSize: 14 });

// ---------- 4–7. Referencia ----------
let sec = seccion("La referencia de CALAIRE");

s = contenido("Ozono: lecturas de la referencia por nivel y ronda", sec);
tabla(s, [
  [cab("Nivel (nmol/mol)"), cab("Abril–mayo"), cab("Julio"), cab("Noviembre")],
  ["180", "181,2 ± 1,6", "180,9 ± 0,2", "179,7 ± 0,3"],
  ["120", "120,7 ± 0,6", "121,5 ± 0,4", "118,6 ± 0,2"],
  ["80", "80,4 ± 0,0", "80,7 ± 0,1", "76,7 ± 0,1"],
  ["40", "39,5 ± 0,1", "40,4 ± 0,1", "35,4 ± 0,1"],
], { x: 0.6, y: 1.6, w: 7.0, colW: [1.9, 1.7, 1.7, 1.7], rowH: 0.5, fontSize: 15 });
s.addText("Media ± desviación estándar de los tres promedios horarios, en nmol/mol.", { x: 0.6, y: 4.3, w: 7.0, h: 0.4, fontSize: 12, italic: true, color: C.accent3, margin: 0, isTextBox: true });
vinetas(s, [
  "Entre horas la referencia varió 0,35 nmol/mol o menos.",
  "La excepción es el inicio de la ronda de abril: 1,6 y 0,6 nmol/mol en 180 y 120 nmol/mol, mientras el sistema se estabilizaba.",
], { x: 8.1, y: 1.6, w: 4.6, h: 4.9 });

s = contenido("Ozono: lecturas de cada equipo por nivel y ronda", sec);
s.addImage({ path: path.join(FIG, "S_fig1_o3_lecturas_por_ronda.png"), x: 0.6, y: 1.45, w: 12.1, h: 5.11, altText: "Lecturas de O₃ de la referencia y de los participantes por nivel y ronda" });

s = contenido("Otros gases: referencia estable entre horas", sec);
tabla(s, [
  [cab("Gas"), cab("Periodo"), cab("Nivel alto"), cab("Medio-alto"), cab("Medio-bajo"), cab("Bajo")],
  ["NO", "Abril–mayo", "179,5 ± 0,6", "118,8 ± 0,8", "77,8 ± 0,6", "37,1 ± 0,1"],
  ["NO", "Julio", "181,7 ± 0,1", "120,7 ± 0,8", "80,4 ± 0,1", "38,6 ± 0,1"],
  ["NO₂", "Abril–mayo", "140,7 ± 0,3", "106,1 ± 0,1", "61,7 ± 0,1", "32,1 ± 0,1"],
  ["NO₂", "Julio", "154,0 ± 0,0", "122,1 ± 0,1", "66,0 ± 0,2", "33,5 ± 0,1"],
  ["CO (µmol/mol)", "Abril–mayo", "6,29 ± 0,02", "4,17 ± 0,02", "2,77 ± 0,01", "1,39 ± 0,01"],
  ["SO₂", "Abril–mayo", "179,1 ± 1,6", "120,7 ± 0,3", "80,5 ± 0,1", "40,5 ± 0,1"],
], { x: 0.6, y: 1.6, w: 8.2, colW: [1.6, 1.4, 1.3, 1.3, 1.3, 1.3], rowH: 0.45 });
s.addText("Media ± desviación estándar de los promedios horarios, en nmol/mol salvo CO.", { x: 0.6, y: 4.95, w: 8.2, h: 0.4, fontSize: 12, italic: true, color: C.accent3, margin: 0, isTextBox: true });
vinetas(s, [
  "NO y NO₂: 0,8 nmol/mol o menos entre horas.",
  "CO: 0,02 µmol/mol o menos.",
  "La excepción es el nivel alto de SO₂ (1,6 nmol/mol).",
  "En NO y NO₂ los niveles de abril y julio no fueron los mismos: no se comparan entre rondas.",
], { x: 9.2, y: 1.6, w: 3.5, h: 4.9, fontSize: 14 });

// ---------- 8–10. Participantes ----------
sec = seccion("Participantes frente a la referencia");

s = contenido("Ozono: los participantes leen entre 1 y 3 nmol/mol por encima", sec);
s.addChart(pres.charts.BAR, [
  { name: "Invitado1 · julio", labels: NIV, values: [2.21, 2.06, 1.91, 0.89] },
  { name: "Invitado1 · noviembre", labels: NIV, values: [2.73, 0.17, 1.11, 1.08] },
  { name: "Invitado2 · abril–mayo", labels: NIV, values: [-0.40, 1.79, 1.91, 2.32] },
  { name: "Invitado2 · noviembre", labels: NIV, values: [2.28, 2.13, 2.63, 2.25] },
], Object.assign({ x: 0.6, y: 1.45, w: 8.0, h: 5.1, barDir: "col", barGapWidthPct: 60,
  chartColors: [H.accent4, H.accent1, H.accent5, H.accent2], showLegend: true, legendPos: "t",
  showValue: true, dataLabelPosition: "outEnd", dataLabelFormatCode: "0.0", valAxisLabelFormatCode: "0.0",
  showCatAxisTitle: true, catAxisTitle: "Nivel de O₃ (nmol/mol)", showValAxisTitle: true, valAxisTitle: "Participante − referencia (nmol/mol)",
  valAxisMinVal: -1, valAxisMaxVal: 3.5, valAxisMajorUnit: 1 }, ejes));
vinetas(s, [
  "Diferencias consistentes hora a hora (t pareada, p < 0,05) en 12 de los 16 casos.",
  "Como la diferencia es casi fija en nmol/mol, en porcentaje pesa más en los niveles bajos: en 40 nmol/mol llega a 3 % (Invitado1) y 6 % (Invitado2).",
  "En 180 nmol/mol las horas fueron más variables y la prueba no siempre confirma la diferencia.",
], { x: 9.0, y: 1.6, w: 3.7, h: 4.9, fontSize: 14 });

s = contenido("CO y SO₂ (abril): lecturas, diferencias y puntajes", sec);
const coso = (x, titulo, filas) => {
  s.addText(titulo, { x, y: 1.5, w: 5.9, h: 0.45, fontSize: 18, bold: true, color: C.accent1, margin: 0, isTextBox: true });
  tabla(s, [[cab("Nivel"), cab("Referencia"), cab("Invitado2"), cab("D %"), cab("z")], ...filas],
    { x, y: 2.05, w: 5.9, colW: [1.0, 1.45, 1.35, 1.05, 1.05], rowH: 0.45 });
};
coso(0.6, "CO (µmol/mol)", [
  ["0", "−0,02", "0,04", "—", "0,59"], ["6,3", "6,29", "6,49", "+3,1 %", "0,78"], ["4,2", "4,17", "4,32", "+3,8 %", "0,79"],
  ["2,8", "2,77", "2,87", "+3,5 %", "0,59"], ["1,4", "1,39", "1,46", "+4,9 %", "0,52"]]);
coso(6.8, "SO₂ (nmol/mol)", [
  ["0", "−0,03", "0,27", "—", "0,30"], ["179", "179,1", "184,5", "+3,0 %", "1,10"], ["119", "120,7", "123,1", "+2,0 %", "0,66"],
  ["80", "80,5", "81,4", "+1,1 %", "0,33"], ["40", "40,5", "40,8", "+0,7 % ns", "0,16"]]);
vinetas(s, [
  "CO: Invitado2 leyó entre 3 % y 5 % por encima de la referencia en todos los niveles; puntajes z entre 0,52 y 0,79.",
  "SO₂: la diferencia baja con la concentración, de +3,0 % a +0,7 % (no significativa en 40); puntajes z entre 0,16 y 1,10.",
  "Los diez puntajes de CO y SO₂ son satisfactorios.",
], { x: 0.6, y: 4.95, w: 12.1, h: 1.7, fontSize: 14, paraSpaceAfter: 4 });

s = contenido("NO, NO₂, CO y SO₂: diferencias frente a la referencia", sec);
const neg = (t) => ({ text: t, options: { color: C.accent2, bold: true } });
tabla(s, [
  [cab("Gas"), cab("Participante"), cab("Nivel alto"), cab("Medio-alto"), cab("Medio-bajo"), cab("Bajo")],
  ["NO", "Invitado2 (abr–may)", "+2,8 %", "+2,6 %", "+2,5 %", "+3,0 %"],
  ["NO", "Invitado1 (jul)", "−1,0 %", "−0,6 %", "−0,8 %", "−1,6 %"],
  ["NO₂", "Invitado2 (abr–may)", neg("−1,9 %"), neg("−3,5 %"), neg("−7,7 %"), neg("−13,3 %")],
  ["NO₂", "Invitado1 (jul)", "—", "+0,7 %", "+2,8 %", "+5,5 %"],
  ["CO", "Invitado2 (abr–may)", "+3,1 %", "+3,8 %", "+3,5 %", "+4,9 %"],
  ["SO₂", "Invitado2 (abr–may)", "+3,0 %", "+2,0 %", "+1,1 %", "+0,7 % ns"],
], { x: 0.6, y: 1.6, w: 8.2, colW: [0.9, 2.3, 1.25, 1.25, 1.25, 1.25], rowH: 0.45 });
s.addText("D % medio por nivel. Todas significativas (t pareada, p < 0,05) salvo la marcada ns.", { x: 0.6, y: 4.95, w: 8.2, h: 0.4, fontSize: 12, italic: true, color: C.accent3, margin: 0, isTextBox: true });
vinetas(s, [
  "Invitado2 lee por encima en NO, CO y SO₂, y por debajo en NO₂ (−2,7 a −4,7 nmol/mol).",
  "En NO de Invitado2 la diferencia es un porcentaje casi fijo: error de ganancia de cerca de +2,7 %.",
  "Invitado1 lee algo por debajo en NO y por encima en NO₂.",
], { x: 9.2, y: 1.6, w: 3.5, h: 4.9, fontSize: 14 });

// ---------- 11–12. Entre rondas ----------
sec = seccion("Cambios entre rondas");

s = contenido("Ozono: cada participante mantuvo su diferencia entre rondas", sec);
const barras = (x, titulo, antes, nov, cAntes, cNov, etAntes) => s.addChart(pres.charts.BAR, [
  { name: etAntes, labels: NIV, values: antes }, { name: "Noviembre", labels: NIV, values: nov },
], Object.assign({ x, y: 1.45, w: 6.0, h: 3.9, barDir: "col", barGapWidthPct: 70, chartColors: [cAntes, cNov],
  showTitle: true, title: titulo, showLegend: true, legendPos: "t", showValue: true, dataLabelPosition: "outEnd",
  dataLabelFormatCode: "0.0", valAxisLabelFormatCode: "0", valAxisMinVal: -1, valAxisMaxVal: 7, valAxisMajorUnit: 1,
  showCatAxisTitle: true, catAxisTitle: "Nivel de O₃ (nmol/mol)", showValAxisTitle: true, valAxisTitle: "D (%)" }, ejes));
barras(0.6, "Invitado2", [-0.22, 1.48, 2.37, 5.86], [1.27, 1.80, 3.43, 6.35], H.accent5, H.accent2, "Abril–mayo");
barras(6.75, "Invitado1", [1.22, 1.70, 2.36, 2.20], [1.52, 0.14, 1.45, 3.05], H.accent4, H.accent1, "Julio");
vinetas(s, [
  "Invitado2: casi igual en abril y noviembre; cambios de 1,5 puntos o menos.",
  "Invitado1: bajó en 120 y 80, subió algo en 180 y 40; sin deriva del equipo.",
  "Noviembre, a la misma hora: Invitado2 leyó entre 1,2 y 2,0 nmol/mol más que Invitado1 en 120, 80 y 40; en 180, lo mismo.",
], { x: 0.6, y: 5.5, w: 12.1, h: 1.3, fontSize: 14, paraSpaceAfter: 4 });

// ---------- Puntajes ----------
sec = seccion("Puntajes de desempeño (z)");

s = contenido("Cómo se calculó el puntaje z", sec);
[["z = (x − x_pt) / σ_pt", "x: media del participante en el nivel. x_pt: media de la referencia."],
 ["σ_pt de expertos", "Modelo de pt_app. O₃: 0,020·x_pt + 1 (ERLAP); NO: 0,024·x_pt + 1; NO₂: 0,028·x_pt + 1,4; SO₂: 0,022·x_pt + 1; CO: 0,024·x_pt + 0,1 µmol/mol."],
 ["Criterio", "|z| ≤ 2 satisfactorio; 2 a 3 cuestionable; ≥ 3 no satisfactorio."]]
  .forEach(([t, d], i) => {
    const x = 0.6 + i * 4.1;
    tarjeta(s, x, 1.6, 3.85, 2.6, "metodo_z" + i);
    s.addText(t, { x: x + 0.3, y: 1.8, w: 3.3, h: 0.8, fontSize: 20, bold: true, color: C.accent1, margin: 0, valign: "top", isTextBox: true });
    s.addText(d, { x: x + 0.3, y: 2.65, w: 3.3, h: 1.8, fontSize: 14, color: C.text1, margin: 0, valign: "top", isTextBox: true });
  });
vinetas(s, [
  "Se usa z porque la incertidumbre de la referencia es despreciable: como máximo el 20 % de σ_pt (ISO 13528 pide ≤ 30 %).",
  "Todas las rondas se recalculan con el mismo criterio. Los valores de noviembre coinciden con los del informe final.",
], { x: 0.6, y: 4.6, w: 12.1, h: 1.5 });

s = contenido("Ozono: todos los puntajes z son satisfactorios", sec);
s.addChart(pres.charts.BAR, [
  { name: "Invitado1 · julio", labels: ["0", ...NIV], values: [0.67, 0.48, 0.60, 0.73, 0.49] },
  { name: "Invitado1 · noviembre", labels: ["0", ...NIV], values: [0.34, 0.59, 0.05, 0.44, 0.63] },
  { name: "Invitado2 · abril–mayo", labels: ["0", ...NIV], values: [0.25, -0.09, 0.52, 0.73, 1.29] },
  { name: "Invitado2 · noviembre", labels: ["0", ...NIV], values: [1.37, 0.50, 0.63, 1.04, 1.32] },
], Object.assign({ x: 0.6, y: 1.45, w: 8.0, h: 5.1, barDir: "col", barGapWidthPct: 60,
  chartColors: [H.accent4, H.accent1, H.accent5, H.accent2], showLegend: true, legendPos: "t",
  showValue: true, dataLabelPosition: "outEnd", dataLabelFormatCode: "0.00", valAxisLabelFormatCode: "0",
  showCatAxisTitle: true, catAxisTitle: "Nivel de O₃ (nmol/mol)", showValAxisTitle: true, valAxisTitle: "z",
  valAxisMinVal: -2, valAxisMaxVal: 2, valAxisMajorUnit: 1 }, ejes));
vinetas(s, [
  "Los 20 puntajes de O₃ quedan entre −0,09 y 1,37, dentro de ±2.",
  "Entre rondas: Invitado2 subió en promedio 0,43 (p = 0,10) e Invitado1 bajó 0,18 (p = 0,24). Ninguno es un cambio significativo.",
  "En noviembre, Invitado2 tuvo en promedio 0,56 más que Invitado1 (p = 0,038).",
], { x: 9.0, y: 1.6, w: 3.7, h: 4.9, fontSize: 14 });

s = contenido("NO, NO₂, CO y SO₂: puntajes z por nivel", sec);
const alerta = (t) => ({ text: t, options: { color: C.accent2, bold: true } });
tabla(s, [
  [cab("Gas"), cab("Participante"), cab("Cero"), cab("Alto"), cab("Medio-alto"), cab("Medio-bajo"), cab("Bajo")],
  ["NO", "Invitado2 (abr–may)", "−0,83", "0,95", "0,82", "0,67", "0,59"],
  ["NO", "Invitado1 (jul)", "0,24", "−0,34", "−0,19", "−0,23", "−0,32"],
  ["NO₂", "Invitado2 (abr–may)", "−0,29", "−0,51", "−0,84", alerta("−1,52"), alerta("−1,85")],
  ["NO₂", "Invitado1 (jul)", "−0,68", "—", "0,18", "0,57", "0,78"],
  ["CO", "Invitado2 (abr–may)", "0,59", "0,78", "0,79", "0,59", "0,52"],
  ["SO₂", "Invitado2 (abr–may)", "0,30", "1,10", "0,66", "0,33", "0,16"],
], { x: 0.6, y: 1.6, w: 8.2, colW: [0.8, 2.2, 1.0, 1.0, 1.1, 1.1, 1.0], rowH: 0.45 });
s.addText("Todos satisfactorios (|z| ≤ 2).", { x: 0.6, y: 4.95, w: 8.2, h: 0.4, fontSize: 12, italic: true, color: C.accent3, margin: 0, isTextBox: true });
vinetas(s, [
  "El puntaje sigue a la diferencia con la referencia: como σ_pt tiene una parte fija, crece en los niveles bajos.",
  "NO₂ de Invitado2 es el más cercano al límite: −1,85 en el nivel bajo.",
], { x: 9.2, y: 1.6, w: 3.5, h: 4.9, fontSize: 14 });

s = contenido("Puntajes z por gas, nivel y ronda", sec);
s.addImage({ path: path.join(FIG, "S_fig4_puntajes_z.png"), x: 0.6, y: 1.5, w: 12.1, h: 4.84, altText: "Puntajes z por gas, nivel y ronda; franja de zona satisfactoria |z| ≤ 2" });
s.addText("Los 49 puntajes quedan dentro de la franja satisfactoria (|z| ≤ 2). El más cercano al límite: NO₂ de Invitado2 en el nivel bajo (−1,85).", { x: 0.6, y: 6.4, w: 12.1, h: 0.45, fontSize: 14, color: C.text1, margin: 0, isTextBox: true });

// ---------- 13. Conclusiones ----------
sec = "Conclusiones"; pres.addSection({ title: sec });
s = contenido("Conclusiones", sec);
[["Referencia estable", "En O₃ varió 0,35 nmol/mol o menos entre horas; en NO y SO₂, hasta 0,8 y 1,6 nmol/mol en algunos niveles."],
 ["Ozono, diferencia constante", "Los participantes leen 1 a 3 nmol/mol por encima de la referencia, con cambios entre rondas de 1,6 puntos o menos."],
 ["Pesa más en niveles bajos", "En 40 nmol/mol la diferencia llega a 3 % (Invitado1) y 6 % (Invitado2)."],
 ["Otros gases", "NO y SO₂ dentro de 3 %, CO dentro de 5 %; NO₂ con las mayores diferencias en niveles bajos."],
 ["Puntajes z", "Los 49 son satisfactorios (el mayor, −1,85 en NO₂). En O₃ no cambiaron de forma significativa entre rondas."]]
  .forEach(([t, d], i) => {
    const y = 1.45 + i * 0.86;
    s.addShape(pres.shapes.OVAL, { x: 0.6, y: y + 0.05, w: 0.6, h: 0.6, fill: { color: C.accent1 }, line: { color: C.accent1 }, objectName: "numero" + (i + 1) });
    s.addText(String(i + 1), { x: 0.6, y: y + 0.05, w: 0.6, h: 0.6, fontSize: 18, bold: true, color: C.background1, align: "center", valign: "middle", margin: 0, isTextBox: true });
    s.addText(t, { x: 1.45, y, w: 3.6, h: 0.7, fontSize: 17, bold: true, color: C.text2, valign: "middle", margin: 0, isTextBox: true });
    s.addText(d, { x: 5.2, y, w: 7.5, h: 0.7, fontSize: 15, color: C.text1, valign: "middle", margin: 0, isTextBox: true });
  });

// ---------- 14. Cierre ----------
s = pres.addSlide({ masterName: "PORTADA", sectionTitle: sec });
s.addText("La referencia es estable y las diferencias de los participantes son pequeñas y consistentes", { placeholder: "title" });
s.addText("Gracias · Laboratorio CALAIRE · Universidad Nacional de Colombia, Sede Medellín", { placeholder: "body" });

(async () => {
  const f = path.join(OUT, "Presentacion_analisis_estadistico.pptx");
  await pres.writeFile({ fileName: f });
  if (APPLY) await require(APPLY).applyTheme(f, THEME);
  console.log("Escrito:", f);
})();
