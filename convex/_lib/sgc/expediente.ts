// Logica pura del expediente documental SGC de ronda (sin ctx de Convex) para poder testearla
// directamente. La politica de cada documento (orden, responsable, obligatoriedad, critico,
// bloqueaCierre) se lee SIEMPRE del catalogo, no de la copia guardada en `sgcDriveRecursos`:
// asi las rondas ya inicializadas toman los cambios del catalogo sin reinicializar.

import {
  getSgcRondaDocumento,
  SGC_DOCUMENTOS_ORDEN_LOGICO,
  SGC_RONDA_ETAPAS,
  type SgcObligatoriedad,
  type SgcResponsable,
  type SgcRondaEtapa,
} from './catalog'
import { tieneArchivoRef } from '../archivoRef'

export type SgcPoliticaDocumento = {
  enCatalogo: boolean
  orden: number | null
  ordenLogico: number | null
  responsable: SgcResponsable | null
  obligatoriedad: SgcObligatoriedad | null
  etapaKey: string | null
}

type RecursoBase = {
  codigo: string
  tipo?: string
  critico?: boolean | null
  bloqueaCierre?: boolean | null
}

/**
 * Sobrepone la politica vigente del catalogo al recurso guardado. Las carpetas y los recursos
 * fuera del catalogo conservan sus valores guardados y quedan con `enCatalogo: false`.
 */
export function enriquecerRecursoConCatalogo<T extends RecursoBase>(recurso: T): T & { politica: SgcPoliticaDocumento } {
  const documento = recurso.tipo === 'carpeta' ? null : getSgcRondaDocumento(recurso.codigo)
  if (!documento) {
    return {
      ...recurso,
      politica: { enCatalogo: false, orden: null, ordenLogico: null, responsable: null, obligatoriedad: null, etapaKey: null },
    }
  }
  return {
    ...recurso,
    critico: documento.critico,
    bloqueaCierre: documento.bloqueaCierre,
    politica: {
      enCatalogo: true,
      orden: documento.orden,
      ordenLogico: documento.ordenLogico,
      responsable: documento.responsable,
      obligatoriedad: documento.obligatoriedad,
      etapaKey: documento.etapaKey,
    },
  }
}

// ---------------------------------------------------------------------------
// Sincronizacion expediente guardado <-> catalogo (B1.3)
// ---------------------------------------------------------------------------

export const DRIVE_ROOT_CODIGO = 'DRIVE_ROOT'

export type RecursoGuardado = {
  _id: string
  codigo: string
  tipo: string
  parentId?: string | null
}

export type SincronizacionExpediente = {
  inicializado: boolean
  sincronizado: boolean
  carpetasFaltantes: Array<{ key: string; numero: string; carpeta: string; nombre: string }>
  documentosFaltantes: Array<{ codigo: string; nombre: string; etapaKey: string; carpeta: string }>
  documentosEnOtraCarpeta: Array<{ codigo: string; etapaKey: string; carpeta: string }>
  recursosFueraDeCatalogo: Array<{ codigo: string; tipo: string }>
}

function norm(codigo: string) {
  return codigo.trim().toUpperCase()
}

/**
 * Compara el expediente guardado de la ronda con el catalogo vigente: carpetas y documentos
 * faltantes (p. ej. `02A_inicio_ronda`, F-PSEA-19/20/21 en expedientes antiguos), documentos
 * colgados de otra carpeta y recursos que ya no estan en el catalogo (solo informativo).
 */
export function compararExpedienteConCatalogo(
  recursos: readonly RecursoGuardado[],
  etapas: readonly SgcRondaEtapa[] = SGC_RONDA_ETAPAS
): SincronizacionExpediente {
  const porCodigo = new Map(recursos.map((recurso) => [norm(recurso.codigo), recurso]))
  const root = porCodigo.get(DRIVE_ROOT_CODIGO)
  const carpetasFaltantes: SincronizacionExpediente['carpetasFaltantes'] = []
  const documentosFaltantes: SincronizacionExpediente['documentosFaltantes'] = []
  const documentosEnOtraCarpeta: SincronizacionExpediente['documentosEnOtraCarpeta'] = []
  const codigosCatalogo = new Set<string>([DRIVE_ROOT_CODIGO])

  for (const etapa of etapas) {
    const carpetaCodigo = norm(etapa.key)
    codigosCatalogo.add(carpetaCodigo)
    const carpeta = porCodigo.get(carpetaCodigo)
    const carpetaValida = carpeta && carpeta.tipo === 'carpeta' ? carpeta : null
    if (!carpetaValida) {
      carpetasFaltantes.push({ key: etapa.key, numero: etapa.numero, carpeta: etapa.carpeta, nombre: etapa.nombre })
    }
    for (const documento of etapa.documentos) {
      const codigo = norm(documento.codigo)
      codigosCatalogo.add(codigo)
      const recurso = porCodigo.get(codigo)
      if (!recurso) {
        documentosFaltantes.push({ codigo, nombre: documento.nombre, etapaKey: etapa.key, carpeta: etapa.carpeta })
      } else if (carpetaValida && (recurso.parentId ?? null) !== carpetaValida._id) {
        documentosEnOtraCarpeta.push({ codigo, etapaKey: etapa.key, carpeta: etapa.carpeta })
      }
    }
  }

  const recursosFueraDeCatalogo = recursos
    .filter((recurso) => !codigosCatalogo.has(norm(recurso.codigo)))
    .map((recurso) => ({ codigo: recurso.codigo, tipo: recurso.tipo }))

  const inicializado = Boolean(root)
  return {
    inicializado,
    sincronizado:
      inicializado &&
      carpetasFaltantes.length === 0 &&
      documentosFaltantes.length === 0 &&
      documentosEnOtraCarpeta.length === 0,
    carpetasFaltantes,
    documentosFaltantes,
    documentosEnOtraCarpeta,
    recursosFueraDeCatalogo,
  }
}

// ---------------------------------------------------------------------------
// Estado real de Drive por ronda (B1.5)
// ---------------------------------------------------------------------------

export type EstadoDriveRonda = {
  expedienteInicializado: boolean
  /** La carpeta raiz de la ronda existe en Google Drive (tiene `driveFolderId`). */
  carpetaRondaCreada: boolean
  carpetaRondaId: string | null
  carpetaRondaUrl: string | null
  carpetas: { total: number; creadasEnDrive: number }
  documentos: { total: number; conEnlace: number }
}

type RecursoDrive = {
  codigo: string
  tipo: string
  driveFolderId?: string | null
  driveFileId?: string | null
  webUrl?: string | null
}

/** Distingue "expediente en la app" de "carpeta de la ronda creada en Drive". */
export function calcularEstadoDriveRonda(recursos: readonly RecursoDrive[]): EstadoDriveRonda {
  const root = recursos.find((recurso) => norm(recurso.codigo) === DRIVE_ROOT_CODIGO) ?? null
  const carpetas = recursos.filter((recurso) => recurso.tipo === 'carpeta' && recurso !== root)
  const documentos = recursos.filter((recurso) => recurso.tipo !== 'carpeta')
  return {
    expedienteInicializado: Boolean(root),
    carpetaRondaCreada: Boolean(root?.driveFolderId),
    carpetaRondaId: root?.driveFolderId ?? null,
    carpetaRondaUrl: root?.driveFolderId ? root.webUrl ?? null : null,
    carpetas: { total: carpetas.length, creadasEnDrive: carpetas.filter((c) => Boolean(c.driveFolderId)).length },
    documentos: {
      total: documentos.length,
      conEnlace: documentos.filter((d) => Boolean(d.driveFileId || d.webUrl?.trim())).length,
    },
  }
}

// ---------------------------------------------------------------------------
// Avance y checklist del expediente (B1.4)
// ---------------------------------------------------------------------------

export type SgcNivelPendiente = 'bloqueante' | 'critico' | 'advertencia'
export type SgcAvanceEstado = 'completo' | 'en_proceso' | 'pendiente' | 'no_aplica'

export type RecursoAvanceInput = {
  codigo: string
  tipo?: string
  estado: string
  notas?: string | null
  webUrl?: string | null
  definitivo?: { webUrl?: string | null; storageId?: string | null; archivoId?: string | null } | null
  usadoEnRonda?: boolean | null
  aplica?: boolean | null
  aprobadoAt?: number | null
}

export type EstadosNativosExpediente = {
  planFinalizado: boolean
  revisionFinalizada: boolean
  participantesReclamados: number
  actaInicioEstado: 'borrador' | 'docx_generado' | 'pdf_firmado_cargado' | 'publicado' | null
  relacionInstrumentosEstado: 'borrador' | 'pendiente_validacion' | 'validado' | 'requiere_ajustes' | null
  informePublicado: boolean
  automaticos?: Partial<Record<string, { cumplido: boolean; motivo: string }>>
}

export type SgcAvanceItem = {
  codigo: string
  nombre: string
  etapaKey: string
  etapaNumero: string
  carpeta: string
  orden: number
  ordenLogico: number
  responsable: SgcResponsable
  obligatoriedad: SgcObligatoriedad
  /** Un "si aplica" solo aplica si se marco explicitamente; los obligatorios siempre aplican. */
  aplica: boolean
  cuentaEnAvance: boolean
  estado: SgcAvanceEstado
  /** Sub-estado legible, p. ej. F-PSEA-19 "diligenciada_por_subir" / "subida". */
  subestado: string | null
  nivel: SgcNivelPendiente | null
  motivo: string
  destino: string
}

export type SgcAvanceExpediente = {
  completos: number
  total: number
  porcentaje: number
  items: SgcAvanceItem[]
  bloqueantes: SgcAvanceItem[]
  criticos: SgcAvanceItem[]
  advertencias: SgcAvanceItem[]
}

export type PendienteCierre = {
  clave: string
  codigo: string | null
  motivo: string
  responsable: SgcResponsable
  destino: string
}

const DOCUMENTOS_NATIVOS = new Set([
  'F-PSEA-03', 'F-PSEA-04', 'F-PSEA-05', 'F-PSEA-06', 'F-PSEA-13', 'F-PSEA-19', 'F-PSEA-21',
  'EVID-COM', 'EVID-ENVIO', 'EVID-CIERRE',
])

export function tieneEvaluacionNativa(codigo: string) {
  return DOCUMENTOS_NATIVOS.has(norm(codigo))
}

/** Un pendiente operativo queda visible cuando el documento asociado ya está completo. */
export function combinarPendientesCierre(items: readonly SgcAvanceItem[], checklist: readonly PendienteCierre[]) {
  const documentales = items
    .filter((item) => item.nivel === 'bloqueante' && item.codigo !== 'EVID-CIERRE')
    .map(({ codigo, motivo, responsable, destino }) => ({ clave: codigo, codigo, motivo, responsable, destino }))
  const codigos = new Set(documentales.map(({ codigo }) => codigo))
  return [...documentales, ...checklist.filter(({ codigo }) => codigo === null || !codigos.has(codigo))]
}

const DESTINOS_ESPECIFICOS: Record<string, string> = {
  'F-PSEA-03': '/participantes',
  'F-PSEA-04': '/participantes',
  'F-PSEA-05A': '/participantes',
  'F-PSEA-06': '/sgc/f-psea-06',
  'F-PSEA-13': '/sgc/f-psea-13',
  'F-PSEA-19': '/sgc/f-psea-19',
  'F-PSEA-21': '/sgc/f-psea-21',
  'EVID-ENVIO': '/resultados',
}

export function destinoDocumento(rondaId: string, codigo: string) {
  const base = `/dashboard/rondas/${rondaId}`
  const especifico = DESTINOS_ESPECIFICOS[norm(codigo)]
  return especifico ? `${base}${especifico}` : `${base}/sgc#doc-${norm(codigo)}`
}

type Evaluacion = { estado: SgcAvanceEstado; subestado?: string | null; motivo: string }

export function evaluarRotulado(recurso: Pick<RecursoAvanceInput, 'definitivo' | 'usadoEnRonda'>): Evaluacion {
  if (!tieneArchivoRef(recurso.definitivo?.storageId, recurso.definitivo?.archivoId)) {
    return { estado: 'pendiente', motivo: 'Cargue el archivo definitivo de rotulado.' }
  }
  return recurso.usadoEnRonda
    ? { estado: 'completo', motivo: 'Uso confirmado en la ronda.' }
    : { estado: 'en_proceso', motivo: 'Archivo cargado. Falta confirmar su uso en la ronda.' }
}

function evaluarDocumento(
  codigo: string,
  recurso: RecursoAvanceInput | undefined,
  nativos: EstadosNativosExpediente,
  bloqueantesCierre: number
): Evaluacion {
  const automatico = nativos.automaticos?.[codigo]

  switch (codigo) {
    case 'F-PSEA-06':
      return nativos.planFinalizado
        ? { estado: 'completo', motivo: 'Plan de ronda finalizado.' }
        : { estado: 'pendiente', motivo: 'Finalice el plan de ronda (F-PSEA-06).' }
    case 'F-PSEA-03':
    case 'F-PSEA-04':
      return {
        estado: automatico?.cumplido ? 'completo' : 'pendiente',
        motivo: automatico?.motivo ?? 'Faltan datos de las fichas de los cupos reclamados.',
      }
    case 'F-PSEA-05':
      if (!automatico?.cumplido) {
        return { estado: 'pendiente', subestado: 'faltan_datos', motivo: automatico?.motivo ?? 'Faltan datos de la ronda.' }
      }
      return recurso?.aprobadoAt
        ? { estado: 'completo', motivo: 'Ficha básica de ronda revisada.' }
        : { estado: 'pendiente', motivo: automatico.motivo }
    case 'EVID-COM':
      return nativos.participantesReclamados > 0
        ? { estado: 'completo', motivo: 'Todos los cupos reclamados registran ingreso a la app.' }
        : { estado: 'pendiente', motivo: 'Ningún cupo reclamado todavía.' }
    case 'F-PSEA-19': {
      // Solo "subida" (PDF firmado) cuenta; publicar no cuenta (decision 10).
      const acta = nativos.actaInicioEstado
      if (acta === 'pdf_firmado_cargado' || acta === 'publicado') {
        return { estado: 'completo', subestado: 'subida', motivo: 'Acta firmada cargada.' }
      }
      if (acta === 'borrador' || acta === 'docx_generado') {
        return { estado: 'en_proceso', subestado: 'diligenciada_por_subir', motivo: 'Acta diligenciada: falta subir el PDF firmado.' }
      }
      return { estado: 'pendiente', subestado: null, motivo: 'Inicialice el acta de inicio de ronda.' }
    }
    case 'F-PSEA-21':
      if (nativos.relacionInstrumentosEstado === 'validado') return { estado: 'completo', motivo: 'Relación de instrumentos validada.' }
      return nativos.relacionInstrumentosEstado
        ? { estado: 'en_proceso', subestado: nativos.relacionInstrumentosEstado, motivo: 'Relación de instrumentos sin validar.' }
        : { estado: 'pendiente', motivo: 'Registre la relación de instrumentos Calaire.' }
    case 'F-PSEA-13':
      return nativos.revisionFinalizada
        ? { estado: 'completo', motivo: 'Revisión final del informe finalizada.' }
        : { estado: 'pendiente', motivo: 'Finalice la revisión del informe (F-PSEA-13).' }
    case 'EVID-ENVIO':
      // Publicar el informe en el portal cuenta como evidencia (decision 15).
      return nativos.informePublicado
        ? { estado: 'completo', motivo: 'Informe publicado en el portal.' }
        : { estado: 'pendiente', motivo: 'Se cumple al publicar el informe en el portal.' }
    case 'EVID-CIERRE': {
      // Checklist automatico + aprobacion explicita del coordinador (decision 17).
      if (bloqueantesCierre > 0) {
        return { estado: 'pendiente', subestado: 'bloqueado', motivo: `El checklist de cierre tiene ${bloqueantesCierre} bloqueante(s).` }
      }
      if (!recurso?.aprobadoAt) return { estado: 'pendiente', motivo: 'Checklist completo. Falta la aprobación del coordinador.' }
      return { estado: 'completo', motivo: 'Cierre aprobado por el coordinador.' }
    }
    default: {
      if (!recurso) return { estado: 'pendiente', motivo: 'Recurso faltante. Actualice el expediente.' }
      if (recurso.estado === 'retirado') return { estado: 'pendiente', motivo: 'Recurso retirado.' }
      if (recurso.estado === 'no_aplica') {
        return recurso.notas?.trim()
          ? { estado: 'no_aplica', motivo: recurso.notas.trim() }
          : { estado: 'pendiente', motivo: 'Falta justificar por qué el documento no aplica.' }
      }
      if (codigo === 'F-PSEA-20') return evaluarRotulado(recurso)
      const archivoSubido = tieneArchivoRef(recurso.definitivo?.storageId, recurso.definitivo?.archivoId)
      const tieneDocumento = archivoSubido || Boolean(recurso.webUrl?.trim())
      if (recurso.estado === 'reemplazado') {
        return tieneDocumento && recurso.notas?.trim()
          ? { estado: 'completo', motivo: 'Documento reemplazado con respaldo vigente y motivo.' }
          : { estado: 'pendiente', motivo: 'Falta el archivo o enlace vigente, o el motivo del reemplazo.' }
      }
      if (!tieneDocumento) return { estado: 'pendiente', motivo: 'Falta el enlace editable.' }
      if (recurso.estado === 'diligenciado') return { estado: 'completo', motivo: 'Documento diligenciado.' }
      return {
        estado: 'en_proceso',
        motivo: `${archivoSubido ? 'Archivo cargado' : 'Enlace disponible'}. Falta marcar el documento como diligenciado.`,
      }
    }
  }
}

/**
 * Avance del expediente. Excluye los "si aplica" no activados (pueden quedar en no aplica sin
 * justificacion). Clasifica cada pendiente: bloqueante (obligatorio que bloquea cierre), critico
 * (critico que no bloquea, o "si aplica" activado) y advertencia (resto).
 */
export function calcularAvanceExpediente(
  rondaId: string,
  recursos: readonly RecursoAvanceInput[],
  nativos: EstadosNativosExpediente,
  checklist: readonly PendienteCierre[] = []
): SgcAvanceExpediente {
  const porCodigo = new Map(
    recursos.filter((recurso) => recurso.tipo !== 'carpeta').map((recurso) => [norm(recurso.codigo), recurso])
  )
  const evaluarItem = (documento: (typeof SGC_DOCUMENTOS_ORDEN_LOGICO)[number], bloqueantesCierre = 0): SgcAvanceItem => {
    const codigo = norm(documento.codigo)
    const recurso = porCodigo.get(codigo)
    const siAplica = documento.obligatoriedad === 'si_aplica'
    const aplica = !siAplica || recurso?.aplica === true
    const base = {
      codigo,
      nombre: documento.nombre,
      etapaKey: documento.etapaKey,
      etapaNumero: documento.etapaNumero,
      carpeta: documento.carpeta,
      orden: documento.orden,
      ordenLogico: documento.ordenLogico,
      responsable: documento.responsable,
      obligatoriedad: documento.obligatoriedad,
      aplica,
      destino: destinoDocumento(rondaId, codigo),
    }
    if (!aplica || (siAplica && recurso?.estado === 'no_aplica')) {
      return {
        ...base,
        aplica: false,
        cuentaEnAvance: false,
        estado: 'no_aplica' as const,
        subestado: null,
        nivel: null,
        motivo: 'Documento opcional no aplicable.',
      }
    }
    const evaluacion = evaluarDocumento(codigo, recurso, nativos, bloqueantesCierre)
    let nivel: SgcNivelPendiente | null = null
    if (evaluacion.estado !== 'completo' && evaluacion.estado !== 'no_aplica') {
      nivel = documento.bloqueaCierre ? 'bloqueante' : documento.critico || siAplica ? 'critico' : 'advertencia'
    }
    return {
      ...base,
      aplica: evaluacion.estado !== 'no_aplica',
      cuentaEnAvance: evaluacion.estado !== 'no_aplica',
      estado: evaluacion.estado,
      subestado: evaluacion.subestado ?? null,
      nivel,
      motivo: evaluacion.motivo,
    }
  }
  const items = SGC_DOCUMENTOS_ORDEN_LOGICO
    .filter(({ codigo }) => codigo !== 'EVID-CIERRE')
    .map((documento) => evaluarItem(documento))
  const cierre = getSgcRondaDocumento('EVID-CIERRE')
  if (cierre) items.push(evaluarItem(cierre, combinarPendientesCierre(items, checklist).length))

  const cuentan = items.filter((item) => item.cuentaEnAvance)
  const completos = cuentan.filter((item) => item.estado === 'completo').length
  return {
    completos,
    total: cuentan.length,
    porcentaje: cuentan.length === 0 ? 0 : Math.round((completos / cuentan.length) * 100),
    items,
    bloqueantes: items.filter((item) => item.nivel === 'bloqueante'),
    criticos: items.filter((item) => item.nivel === 'critico'),
    advertencias: items.filter((item) => item.nivel === 'advertencia'),
  }
}

// ---------------------------------------------------------------------------
// Siguiente paso (B1.6)
// ---------------------------------------------------------------------------

export type PasoPrevioKey = 'crear_ronda' | 'configuracion_pt' | 'codigos_replica' | 'hitos' | 'expediente' | 'invitaciones'

export type PasoPrevio = {
  key: PasoPrevioKey
  nombre: string
  completo: boolean
  motivo: string
  destino: string
  responsable: SgcResponsable
}

export type PasosPreviosInput = {
  /** Contaminantes definidos al crear la ronda. */
  contaminantes: number
  /** Resultado de `getNivelesPTDescuadres` (vacio = cuadra). */
  descuadresPT: Array<{ contaminante: string; niveles: number; nivelesPT: number }>
  participantes: number
  participantesSinCodigoReplica: number
  participantesSinCodigo: number
  hitoInicioConFecha: boolean
  expedienteInicializado: boolean
}

export type SiguientePaso =
  | { tipo: 'previo'; paso: PasoPrevio }
  | { tipo: 'documento'; documento: SgcAvanceItem }
  | { tipo: 'ninguno' }

/**
 * Pasos previos no SGC, en orden: crear ronda, Configuracion PT, codigos de participante y de
 * replica, hitos, expediente e invitaciones (antes de F-PSEA-03). Los hitos van en paralelo
 * al expediente y no bloquean inicializarlo (decision 2).
 */
export function calcularPasosPrevios(rondaId: string, input: PasosPreviosInput): PasoPrevio[] {
  const base = `/dashboard/rondas/${rondaId}`
  const ptOk = input.contaminantes > 0 && input.descuadresPT.length === 0
  const codigosOk =
    input.participantes > 0 && input.participantesSinCodigoReplica === 0 && input.participantesSinCodigo === 0
  return [
    {
      key: 'crear_ronda',
      nombre: 'Crear ronda',
      completo: true,
      motivo: 'Ronda creada.',
      destino: base,
      responsable: 'coordinador',
    },
    {
      key: 'configuracion_pt',
      nombre: 'Configuración PT (niveles por gas)',
      completo: ptOk,
      motivo: ptOk
        ? 'Niveles PT cuadran con la ronda.'
        : input.contaminantes === 0
        ? 'La ronda no tiene contaminantes definidos.'
        : `Niveles PT sin cuadrar: ${input.descuadresPT.map((d) => `${d.contaminante} ${d.nivelesPT}/${d.niveles}`).join(', ')}.`,
      destino: `${base}/configuracion-pt`,
      responsable: 'coordinador',
    },
    {
      key: 'codigos_replica',
      nombre: 'Códigos de participante y de réplica',
      completo: codigosOk,
      motivo: codigosOk
        ? 'Todos los cupos tienen código y réplica.'
        : input.participantes === 0
        ? 'Registre los cupos (participantes y referencia).'
        : `Cupos sin código: ${input.participantesSinCodigo}, sin réplica: ${input.participantesSinCodigoReplica}.`,
      destino: `${base}/participantes`,
      responsable: 'automatico',
    },
    {
      key: 'hitos',
      nombre: 'Hitos del calendario (INICIO_RONDA con fecha)',
      completo: input.hitoInicioConFecha,
      motivo: input.hitoInicioConFecha ? 'Hito de inicio con fecha.' : 'Registre el hito INICIO_RONDA con fecha.',
      destino: `${base}/sgc#hitos`,
      responsable: 'coordinador',
    },
    {
      key: 'expediente',
      nombre: 'Inicializar expediente SGC',
      completo: input.expedienteInicializado,
      motivo: input.expedienteInicializado ? 'Expediente inicializado.' : 'Inicialice el expediente documental.',
      destino: `${base}/sgc#expediente`,
      responsable: 'coordinador',
    },
    {
      key: 'invitaciones',
      nombre: 'Cupos registrados',
      completo: input.participantes > 0,
      motivo:
        input.participantes === 0
          ? 'No hay cupos registrados.'
          : `Total de cupos registrados: ${input.participantes}.`,
      destino: `${base}/participantes`,
      responsable: 'coordinador',
    },
  ]
}

/** Primer pendiente: pasos previos y luego el primer documento obligatorio en orden logico. */
export function calcularSiguientePaso(pasosPrevios: readonly PasoPrevio[], avance: SgcAvanceExpediente): SiguientePaso {
  const previo = pasosPrevios.find((paso) => !paso.completo)
  if (previo) return { tipo: 'previo', paso: previo }
  const documento = avance.items.find(
    (item) => item.obligatoriedad === 'obligatorio' && item.cuentaEnAvance && item.estado !== 'completo'
  )
  return documento ? { tipo: 'documento', documento } : { tipo: 'ninguno' }
}
