export type SgcFormatoCodigo =
  | 'F-PSEA-03'
  | 'F-PSEA-05'
  | 'F-PSEA-05A'
  | 'F-PSEA-06'
  | 'F-PSEA-07'
  | 'F-PSEA-08'
  | 'F-PSEA-09'
  | 'F-PSEA-10'
  | 'F-PSEA-11'
  | 'F-PSEA-12'
  | 'F-PSEA-13'
  | 'F-PSEA-14'
  | 'F-PSEA-19'
  | 'F-PSEA-20'
  | 'F-PSEA-21'

export type SgcFase = 'planeacion' | 'convocatoria' | 'ejecucion' | 'evaluacion' | 'cierre'
export type SgcModo = 'nativo' | 'nativo_calculado' | 'archivo' | 'no_aplica_inicial'

export type SgcFormato = {
  codigo: SgcFormatoCodigo
  nombre: string
  fase: SgcFase
  modo: SgcModo
  critico: boolean
  bloqueaCierre: boolean
  descripcion: string
}

export type SgcRondaDocumentoEstado = 'disponible' | 'pendiente' | 'no_aplica'

export type SgcResponsable = 'coordinador' | 'participante' | 'automatico'
export type SgcObligatoriedad = 'obligatorio' | 'si_aplica'

export type SgcRondaDocumento = {
  codigo: string
  /** Orden de diligenciamiento dentro de la etapa (1..n). */
  orden: number
  /**
   * Orden logico global por dependencias (barra "Siguiente paso"). No sigue el numero de
   * carpeta: F-PSEA-21 (03) va antes que F-PSEA-19 (02A), F-PSEA-07 se completa antes de
   * F-PSEA-19 y la etapa 05 se intercala antes de F-PSEA-12. Decisiones del usuario 2026-11-24.
   */
  ordenLogico: number
  responsable: SgcResponsable
  /** `si_aplica` no cuenta en el avance hasta que se marque que aplica. */
  obligatoriedad: SgcObligatoriedad
  nombre: string
  estado: SgcRondaDocumentoEstado
  archivoBase?: string
  formatoOperativo?: SgcFormatoCodigo
  nota: string
}

export type SgcRondaEtapa = {
  key: string
  numero: string
  nombre: string
  carpeta: string
  foco: 'planificacion' | 'comunicaciones' | 'inicio' | 'item' | 'datos' | 'homogeneidad' | 'informe' | 'cierre'
  descripcion: string
  documentos: SgcRondaDocumento[]
}

export const SGC_PLAN_BLOQUES = [
  { key: 'a', label: 'a) Personal involucrado en el diseño y la operación del programa de EA.' },
  { key: 'b', label: 'b) Actividades de los proveedores externos de productos y servicios y sus datos de contacto.' },
  { key: 'c', label: 'c) Criterios que deben cumplirse para participar en el programa de EA.' },
  { key: 'd', label: 'd) Número y tipo de participantes esperados.' },
  { key: 'e', label: 'e) Descripción de las actividades a realizar y los resultados que deben informar los participantes.' },
  { key: 'f', label: 'f) Descripción del rango de valores o características esperadas de los ítems de EA.' },
  { key: 'g', label: 'g) Principales fuentes potenciales de errores relacionadas con el área técnica del EA.' },
  { key: 'h', label: 'h) Requisitos para la producción, control de calidad, almacenamiento y distribución de los ítems de EA.' },
  { key: 'i', label: 'i) Disposiciones para evitar colusión o falsificación de resultados entre participantes.' },
  { key: 'j', label: 'j) Descripción de la información a suministrar a los participantes y cronograma de actividades.' },
  { key: 'k', label: 'k) Para EA continuos: frecuencia de distribución de ítems, fechas límite para reporte de resultados y fechas para la ejecución de las mediciones.' },
  { key: 'l', label: 'l) Información sobre métodos o procedimientos que los participantes deben utilizar para almacenar, manipular, preparar, enviar o desechar los ítems, así como para realizar mediciones.' },
  { key: 'm', label: 'm) Procedimientos de medición o métodos de ensayo para las pruebas de homogeneidad y estabilidad de los ítems.' },
  { key: 'n', label: 'n) Preparación de formatos normalizados de informe que deben utilizar los participantes.' },
  { key: 'o', label: 'o) Descripción detallada del análisis estadístico a utilizar.' },
  { key: 'p', label: 'p) Origen, trazabilidad metrológica e incertidumbre de los valores asignados.' },
  { key: 'q', label: 'q) Tratamiento de resultados obtenidos por diferentes métodos de medición que permitan evaluación comparable.' },
  { key: 'r', label: 'r) Criterios para la evaluación del desempeño de los participantes.' },
  { key: 's', label: 's) Descripción de los datos, informes provisionales o información a devolver a los participantes.' },
  { key: 't', label: 't) Descripción del grado en que los resultados serán públicos y las conclusiones basadas en ellos.' },
  { key: 'u', label: 'u) Procedimientos en caso de pérdida, deterioro o daño de los ítems de EA.' },
] as const

export type SgcPlanBloqueKey = typeof SGC_PLAN_BLOQUES[number]['key']
export type SgcPlanBloques = Partial<Record<SgcPlanBloqueKey, string>>

export const SGC_LEYENDA_CODIGO_PROVISIONAL =
  'Codigo documental pendiente de confirmacion contra lista maestra SGC.'

export const SGC_FORMATOS_FASE_1: SgcFormato[] = [
  {
    codigo: 'F-PSEA-03',
    nombre: 'Registro de participación y carga de datos del participante',
    fase: 'planeacion',
    modo: 'nativo',
    critico: true,
    bloqueaCierre: true,
    descripcion: 'Registro nativo de participación, datos del laboratorio, equipos y condiciones aceptadas.',
  },
  {
    codigo: 'F-PSEA-06',
    nombre: 'Planificación de ronda EA',
    fase: 'planeacion',
    modo: 'nativo',
    critico: true,
    bloqueaCierre: true,
    descripcion: 'Plan finalizado, responsable, fecha, bloques ISO/IEC 17043 y snapshot.',
  },
  {
    codigo: 'F-PSEA-05',
    nombre: 'Ficha básica de ronda EA',
    fase: 'convocatoria',
    modo: 'nativo_calculado',
    critico: true,
    bloqueaCierre: true,
    descripcion: 'Caratula de ronda, alcance, fechas, participantes previstos y registros asociados.',
  },
  {
    codigo: 'F-PSEA-05A',
    nombre: 'Fichas de inscripción',
    fase: 'convocatoria',
    modo: 'nativo_calculado',
    critico: true,
    bloqueaCierre: true,
    descripcion: 'Fichas enviadas o justificación documental.',
  },
  {
    codigo: 'F-PSEA-07',
    nombre: 'Preparación y control del ítem',
    fase: 'convocatoria',
    modo: 'nativo_calculado',
    critico: true,
    bloqueaCierre: true,
    descripcion: 'Control de preparación del ítem y códigos de participante unicos y sin provisionales.',
  },
  {
    codigo: 'F-PSEA-08',
    nombre: 'Datos reportados por participante',
    fase: 'ejecucion',
    modo: 'archivo',
    critico: true,
    bloqueaCierre: true,
    descripcion: 'Copia o exportación oficial de los datos reportados por participante.',
  },
  {
    codigo: 'F-PSEA-09',
    nombre: 'Datos de participantes exportados para análisis PT',
    fase: 'ejecucion',
    modo: 'archivo',
    critico: true,
    bloqueaCierre: true,
    descripcion: 'Exportación oficial desde calaire-app hacia pt_app.',
  },
  {
    codigo: 'F-PSEA-10',
    nombre: 'Registro de preprocesamiento de datos',
    fase: 'evaluacion',
    modo: 'archivo',
    critico: true,
    bloqueaCierre: true,
    descripcion: 'Registro trazable de preprocesamiento, exclusiones y transformaciones.',
  },
  {
    codigo: 'F-PSEA-11',
    nombre: 'Homogeneidad y estabilidad del ítem',
    fase: 'evaluacion',
    modo: 'no_aplica_inicial',
    critico: true,
    bloqueaCierre: true,
    descripcion: 'Revisión nativa o evidencia documentada de homogeneidad y estabilidad.',
  },
  {
    codigo: 'F-PSEA-12',
    nombre: 'Datos oficiales consolidados para evaluación de aptitud',
    fase: 'evaluacion',
    modo: 'nativo_calculado',
    critico: true,
    bloqueaCierre: true,
    descripcion: 'Dataset oficial consolidado con envios finales completos o justificados.',
  },
  {
    codigo: 'F-PSEA-13',
    nombre: 'Informe final de resultados',
    fase: 'cierre',
    modo: 'nativo',
    critico: true,
    bloqueaCierre: true,
    descripcion: 'Revisión finalizada, métricas revisadas, snapshot e informe final de resultados.',
  },
  {
    codigo: 'F-PSEA-14',
    nombre: 'Registro caso de queja o NC según aplique',
    fase: 'cierre',
    modo: 'archivo',
    critico: true,
    bloqueaCierre: true,
    descripcion: 'Registro de queja, trabajo no conforme, no conformidad o acción correctiva; admite no aplica justificado cuando no existe caso.',
  },
  {
    codigo: 'F-PSEA-19',
    nombre: 'Acta de inicio de ronda',
    fase: 'convocatoria',
    modo: 'nativo',
    critico: true,
    bloqueaCierre: false,
    descripcion: 'Acta presencial generada, firmada manualmente, escaneada y publicada cuando corresponda.',
  },
  {
    codigo: 'F-PSEA-20',
    nombre: 'Rotulado anónimo',
    fase: 'convocatoria',
    modo: 'archivo',
    critico: true,
    bloqueaCierre: false,
    descripcion: 'Formato manual interno para evidenciar el rotulado anónimo usado en la ronda.',
  },
  {
    codigo: 'F-PSEA-21',
    nombre: 'Relación de instrumentos Calaire usados',
    fase: 'convocatoria',
    modo: 'nativo',
    critico: true,
    bloqueaCierre: false,
    descripcion: 'Registro nativo interno de instrumentos Calaire, identificación, fotos y validación.',
  },
]

export function getSgcFormato(codigo: SgcFormatoCodigo) {
  return SGC_FORMATOS_FASE_1.find((formato) => formato.codigo === codigo) ?? null
}

const SGC_RONDA_ETAPAS_BASE: SgcRondaEtapa[] = [
  {
    key: 'planificacion',
    numero: '01',
    nombre: 'Planificación de ronda',
    carpeta: '01_planificacion_ronda',
    foco: 'planificacion',
    descripcion: 'Define alcance, calendario, participantes previstos, recursos, responsabilidades y criterios de evaluación.',
    documentos: [
      { codigo: 'F-PSEA-01', orden: 2, ordenLogico: 20, responsable: 'coordinador', obligatoriedad: 'obligatorio', nombre: 'Calendario global de ronda', estado: 'pendiente', nota: 'Formato maestro XLSX pendiente de integrar como evidencia de ronda.' },
      { codigo: 'F-PSEA-02', orden: 3, ordenLogico: 30, responsable: 'coordinador', obligatoriedad: 'obligatorio', nombre: 'Cronograma detallado de ronda', estado: 'pendiente', nota: 'Formato maestro XLSX pendiente de integrar como evidencia de ronda.' },
      { codigo: 'F-PSEA-03', orden: 5, ordenLogico: 50, responsable: 'participante', obligatoriedad: 'obligatorio', nombre: 'Registro de participación y carga de datos del participante', estado: 'disponible', formatoOperativo: 'F-PSEA-03', nota: 'Se gestiona desde fichas y datos nativos de participantes.' },
      { codigo: 'F-PSEA-04', orden: 6, ordenLogico: 60, responsable: 'automatico', obligatoriedad: 'obligatorio', nombre: 'Equipos e instrumentos exportados desde F-PSEA-03', estado: 'pendiente', nota: 'Exportación operativa pendiente de exponerse en el expediente.' },
      { codigo: 'F-PSEA-05', orden: 4, ordenLogico: 40, responsable: 'automatico', obligatoriedad: 'obligatorio', nombre: 'Ficha básica de ronda EA', estado: 'disponible', archivoBase: 'F-PSEA-05 Ficha basica de ronda EA', formatoOperativo: 'F-PSEA-05', nota: 'Existe en docs/EA-PP-2026-R1 y se cubre con datos nativos de ronda.' },
      { codigo: 'F-PSEA-06', orden: 1, ordenLogico: 10, responsable: 'coordinador', obligatoriedad: 'obligatorio', nombre: 'Planificación de ronda EA', estado: 'disponible', archivoBase: 'F-PSEA-06 Planificacion de ronda EA', formatoOperativo: 'F-PSEA-06', nota: 'Existe en docs/EA-PP-2026-R1 y se diligencia en el plan nativo.' },
      { codigo: 'F-PSEA-16', orden: 7, ordenLogico: 70, responsable: 'coordinador', obligatoriedad: 'obligatorio', nombre: 'Matriz de competencia y autorización', estado: 'pendiente', nota: 'Obligatorio en cada ronda (decisión 2026-11-24). Procedimiento fuente P-PSEA-20.' },
      { codigo: 'F-PSEA-17', orden: 8, ordenLogico: 80, responsable: 'coordinador', obligatoriedad: 'si_aplica', nombre: 'Evaluación de proveedores críticos, si aplica', estado: 'pendiente', nota: 'Aplica si la ronda usa proveedores críticos.' },
    ],
  },
  {
    key: 'comunicaciones',
    numero: '02',
    nombre: 'Comunicaciones con participantes',
    carpeta: '02_comunicaciones_participantes',
    foco: 'comunicaciones',
    descripcion: 'Conserva convocatorias, aclaraciones, respuestas, acuses y comunicaciones formales emitidas durante la ronda.',
    documentos: [
      { codigo: 'I-PSEA-02', orden: 1, ordenLogico: 90, responsable: 'coordinador', obligatoriedad: 'obligatorio', nombre: 'Instructivo participante calaire-app con anexos A y B', estado: 'disponible', archivoBase: 'I-PSEA-02 Instructivo participante calaire-app', nota: 'Versión congelada y publicada para la ronda.' },
      { codigo: 'F-PSEA-18', orden: 2, ordenLogico: 100, responsable: 'coordinador', obligatoriedad: 'obligatorio', nombre: 'Formato de comunicación oficial al participante', estado: 'pendiente', nota: 'Pendiente de enlazar con publicaciones, plantillas y notificaciones.' },
      { codigo: 'EVID-COM', orden: 3, ordenLogico: 110, responsable: 'automatico', obligatoriedad: 'obligatorio', nombre: 'Respuestas o acuses de recibo del participante', estado: 'pendiente', nota: 'No se exige acuse separado: se da por cumplido cuando los participantes ingresan a la app (decisión 2026-11-24).' },
      { codigo: 'EVID-ACL', orden: 4, ordenLogico: 120, responsable: 'coordinador', obligatoriedad: 'si_aplica', nombre: 'Comunicaciones de aclaración o cambios, si aplica', estado: 'pendiente', nota: 'Se conserva cuando existan aclaraciones o cambios.' },
    ],
  },
  {
    key: 'inicio_ronda',
    numero: '02A',
    nombre: 'Inicio de ronda',
    carpeta: '02A_inicio_ronda',
    foco: 'inicio',
    descripcion: 'Documenta el inicio presencial de la ronda y el acta firmada por participantes y organizadores.',
    documentos: [
      { codigo: 'F-PSEA-19', orden: 1, ordenLogico: 180, responsable: 'coordinador', obligatoriedad: 'obligatorio', nombre: 'Acta de inicio de ronda', estado: 'disponible', archivoBase: 'F-PSEA-19 Acta de inicio de ronda', formatoOperativo: 'F-PSEA-19', nota: 'Se genera desde datos de ronda, se firma a mano y se publica solo como PDF firmado.' },
    ],
  },
  {
    key: 'preparacion_item',
    numero: '03',
    nombre: 'Preparación del ítem',
    carpeta: '03_preparacion_item',
    foco: 'item',
    descripcion: 'Agrupa la preparación, control y verificaciones técnicas del ítem de ensayo de aptitud.',
    documentos: [
      { codigo: 'F-PSEA-07', orden: 4, ordenLogico: 160, responsable: 'coordinador', obligatoriedad: 'obligatorio', nombre: 'Preparación y control del ítem', estado: 'disponible', archivoBase: 'F-PSEA-07 Preparacion y control del item', formatoOperativo: 'F-PSEA-07', nota: 'Existe en docs/EA-PP-2026-R1; la vista valida códigos y trazabilidad operativa.' },
      { codigo: 'F-PSEA-20', orden: 2, ordenLogico: 140, responsable: 'coordinador', obligatoriedad: 'obligatorio', nombre: 'Rotulado anónimo', estado: 'disponible', archivoBase: 'F-PSEA-20 Rotulado anonimo', formatoOperativo: 'F-PSEA-20', nota: 'Placeholder maestro y archivo manual interno usado en la ronda.' },
      { codigo: 'F-PSEA-21', orden: 1, ordenLogico: 130, responsable: 'coordinador', obligatoriedad: 'obligatorio', nombre: 'Relación de instrumentos Calaire usados', estado: 'disponible', archivoBase: 'F-PSEA-21 Relacion de instrumentos Calaire usados', formatoOperativo: 'F-PSEA-21', nota: 'Registro nativo interno con identificación, dos fotos por instrumento y validación.' },
      { codigo: 'EVID-CERT', orden: 3, ordenLogico: 150, responsable: 'coordinador', obligatoriedad: 'si_aplica', nombre: 'Certificados de gases, equipos o patrones usados', estado: 'pendiente', nota: 'Evidencia técnica pendiente de carga cuando aplique.' },
      { codigo: 'EVID-MONT', orden: 5, ordenLogico: 170, responsable: 'coordinador', obligatoriedad: 'si_aplica', nombre: 'Evidencia de montaje, configuración o verificación técnica', estado: 'pendiente', nota: 'Evidencia técnica pendiente de carga cuando aplique.' },
    ],
  },
  {
    key: 'datos',
    numero: '04',
    nombre: 'Datos y preprocesamiento',
    carpeta: '04_datos_y_preprocesamiento',
    foco: 'datos',
    descripcion: 'Controla el flujo oficial de datos desde lo reportado por participantes hasta el dataset consolidado.',
    documentos: [
      { codigo: 'F-PSEA-08', orden: 1, ordenLogico: 190, responsable: 'participante', obligatoriedad: 'obligatorio', nombre: 'Datos reportados por participante', estado: 'disponible', archivoBase: 'F-PSEA-08 Datos reportados por participante', formatoOperativo: 'F-PSEA-08', nota: 'Existe en docs/EA-PP-2026-R1; admite evidencia cargada.' },
      { codigo: 'F-PSEA-09', orden: 2, ordenLogico: 200, responsable: 'automatico', obligatoriedad: 'obligatorio', nombre: 'Datos de participantes exportados para análisis PT', estado: 'disponible', archivoBase: 'F-PSEA-09 Datos de participantes exportados para analisis PT', formatoOperativo: 'F-PSEA-09', nota: 'Existe en docs/EA-PP-2026-R1; admite evidencia cargada.' },
      { codigo: 'F-PSEA-10', orden: 4, ordenLogico: 220, responsable: 'coordinador', obligatoriedad: 'obligatorio', nombre: 'Registro de preprocesamiento de datos', estado: 'disponible', archivoBase: 'F-PSEA-10 Registro de preprocesamiento de datos', formatoOperativo: 'F-PSEA-10', nota: 'Existe en docs/EA-PP-2026-R1; admite evidencia cargada.' },
      { codigo: 'F-PSEA-12', orden: 5, ordenLogico: 280, responsable: 'coordinador', obligatoriedad: 'obligatorio', nombre: 'Datos oficiales consolidados para evaluación de aptitud', estado: 'disponible', archivoBase: 'F-PSEA-12 Datos oficiales consolidados para evaluacion de aptitud', formatoOperativo: 'F-PSEA-12', nota: 'Existe en docs/EA-PP-2026-R1; se cubre con envios finales y dataset consolidado.' },
      { codigo: 'EVID-CSV', orden: 3, ordenLogico: 210, responsable: 'automatico', obligatoriedad: 'si_aplica', nombre: 'Archivos CSV o exportaciones conservadas para trazabilidad', estado: 'pendiente', nota: 'Pendiente de exponer descargas conservadas como evidencia.' },
    ],
  },
  {
    key: 'homogeneidad',
    numero: '05',
    nombre: 'Homogeneidad y estabilidad',
    carpeta: '05_homogeneidad_estabilidad',
    foco: 'homogeneidad',
    descripcion: 'Documenta muestreo, análisis, resultados y conclusiones sobre homogeneidad y estabilidad del ítem.',
    documentos: [
      { codigo: 'F-PSEA-11', orden: 5, ordenLogico: 270, responsable: 'coordinador', obligatoriedad: 'si_aplica', nombre: 'Homogeneidad y estabilidad del ítem', estado: 'disponible', archivoBase: 'F-PSEA-11 Homogeneidad y estabilidad del item', formatoOperativo: 'F-PSEA-11', nota: 'Existe en docs/EA-PP-2026-R1; se revisa con el registro nativo de H/E.' },
      { codigo: 'F-PSEA-11A', orden: 1, ordenLogico: 230, responsable: 'coordinador', obligatoriedad: 'si_aplica', nombre: 'Datos preprocesados de homogeneidad', estado: 'pendiente', nota: 'Subformato/anexo pendiente.' },
      { codigo: 'F-PSEA-11B', orden: 2, ordenLogico: 240, responsable: 'coordinador', obligatoriedad: 'si_aplica', nombre: 'Datos preprocesados de estabilidad', estado: 'pendiente', nota: 'Subformato/anexo pendiente.' },
      { codigo: 'F-PSEA-11C', orden: 3, ordenLogico: 250, responsable: 'coordinador', obligatoriedad: 'si_aplica', nombre: 'Resultados de homogeneidad', estado: 'pendiente', nota: 'Subformato/anexo pendiente.' },
      { codigo: 'F-PSEA-11D', orden: 4, ordenLogico: 260, responsable: 'coordinador', obligatoriedad: 'si_aplica', nombre: 'Resultados de estabilidad', estado: 'pendiente', nota: 'Subformato/anexo pendiente.' },
    ],
  },
  {
    key: 'analisis_informe',
    numero: '06',
    nombre: 'Análisis e informe',
    carpeta: '06_analisis_e_informe',
    foco: 'informe',
    descripcion: 'Conserva el informe final, evidencia de envío y salidas generadas para comunicar resultados.',
    documentos: [
      { codigo: 'F-PSEA-13', orden: 2, ordenLogico: 300, responsable: 'coordinador', obligatoriedad: 'obligatorio', nombre: 'Informe final de resultados', estado: 'disponible', archivoBase: 'F-PSEA-13 Informe final de resultados', formatoOperativo: 'F-PSEA-13', nota: 'Existe en docs/EA-PP-2026-R1; la vista permite revisión final y snapshot.' },
      { codigo: 'EVID-ENVIO', orden: 3, ordenLogico: 310, responsable: 'automatico', obligatoriedad: 'obligatorio', nombre: 'Evidencia de envío del informe final al participante', estado: 'pendiente', nota: 'Pendiente de enlazar con publicaciones/notificaciones.' },
      { codigo: 'EVID-SALIDAS', orden: 1, ordenLogico: 290, responsable: 'coordinador', obligatoriedad: 'obligatorio', nombre: 'Salidas, gráficas o tablas generadas para el informe', estado: 'pendiente', nota: 'Pendiente de carga o sincronización desde pt_app.' },
    ],
  },
  {
    key: 'cierre',
    numero: '07',
    nombre: 'Cierre SGC',
    carpeta: '07_cierre_sgc',
    foco: 'cierre',
    descripcion: 'Reúne evidencia de cierre, casos, quejas, no conformidades, acciones correctivas y apelaciones.',
    documentos: [
      { codigo: 'EVID-CIERRE', orden: 3, ordenLogico: 340, responsable: 'automatico', obligatoriedad: 'obligatorio', nombre: 'Evidencia de cierre de ronda', estado: 'pendiente', nota: 'Se completa al cerrar documentalmente la ronda.' },
      { codigo: 'F-PSEA-14', orden: 1, ordenLogico: 320, responsable: 'coordinador', obligatoriedad: 'si_aplica', nombre: 'Registro caso de queja o no conformidad, si aplica', estado: 'disponible', archivoBase: 'F-PSEA-14 Registro caso de queja o NC segun aplique', formatoOperativo: 'F-PSEA-14', nota: 'Existe en docs/EA-PP-2026-R1; admite evidencia cargada cuando aplique.' },
      { codigo: 'F-PSEA-15', orden: 2, ordenLogico: 330, responsable: 'coordinador', obligatoriedad: 'si_aplica', nombre: 'Registro de apelación, si aplica', estado: 'pendiente', nota: 'Aplica si existe apelación.' },
    ],
  },
]

/** Expediente por etapa con los documentos ordenados por `orden` (orden de diligenciamiento). */
export const SGC_RONDA_ETAPAS: SgcRondaEtapa[] = SGC_RONDA_ETAPAS_BASE.map((etapa) => ({
  ...etapa,
  documentos: [...etapa.documentos].sort((a, b) => a.orden - b.orden),
}))

export type SgcRondaDocumentoCatalogo = SgcRondaDocumento & {
  etapaKey: string
  etapaNumero: string
  etapaNombre: string
  carpeta: string
  critico: boolean
  bloqueaCierre: boolean
}

function normalizarCodigo(codigo: string) {
  return codigo.trim().toUpperCase()
}

/** Todos los documentos del expediente en orden logico global (dependencias, no carpeta). */
export const SGC_DOCUMENTOS_ORDEN_LOGICO: SgcRondaDocumentoCatalogo[] = SGC_RONDA_ETAPAS.flatMap((etapa) =>
  etapa.documentos.map((documento) => {
    const formato = documento.formatoOperativo ? getSgcFormato(documento.formatoOperativo) : null
    return {
      ...documento,
      etapaKey: etapa.key,
      etapaNumero: etapa.numero,
      etapaNombre: etapa.nombre,
      carpeta: etapa.carpeta,
      critico: formato?.critico ?? false,
      // Un "si aplica" nunca bloquea el cierre (F-PSEA-14/15 abiertos no bloquean, decision 16).
      bloqueaCierre: documento.obligatoriedad === 'obligatorio' && (formato?.bloqueaCierre ?? true),
    }
  })
).sort((a, b) => a.ordenLogico - b.ordenLogico)

const DOCUMENTO_POR_CODIGO = new Map(SGC_DOCUMENTOS_ORDEN_LOGICO.map((doc) => [normalizarCodigo(doc.codigo), doc]))

/** Politica vigente (orden, responsable, obligatoriedad) de un documento, siempre desde el catalogo. */
export function getSgcRondaDocumento(codigo: string): SgcRondaDocumentoCatalogo | null {
  return DOCUMENTO_POR_CODIGO.get(normalizarCodigo(codigo)) ?? null
}
