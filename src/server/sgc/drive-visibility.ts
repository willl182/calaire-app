// Reglas puras de visibilidad del expediente Drive para el participante.
//
// Decision de producto (Fase 8): el participante es SOLO visualizador y nunca
// recibe un enlace de Google Drive. Ni el enlace de trabajo editable (`webUrl`)
// ni un definitivo que sea enlace externo de Drive se exponen. El participante
// unicamente ve los archivos que el administrador sube manualmente a la app
// (Drive via `/api/archivos` o heredado via proxy del servidor).
//
// Estas funciones evalúan la publicación. `convex/sgc/shared.ts` añade el estado
// de la ronda y el catálogo de códigos permitidos para las vistas y descargas.

const ESTADOS_NO_PUBLICABLES = new Set(['retirado', 'reemplazado', 'no_aplica'])

export type DriveVisibilityDefinitivo =
  | { storageId: unknown; webUrl?: undefined; archivoId?: undefined }
  | { archivoId: unknown; webUrl?: undefined; storageId?: undefined }
  | { webUrl: string; storageId?: undefined; archivoId?: undefined }
  | null
  | undefined

export type DriveVisibilityRecurso = {
  tipo: string
  estado: string
  publicaParticipante?: boolean | null
  definitivo?: DriveVisibilityDefinitivo
}

export type ActaInicioVisibility = {
  publicaParticipante?: boolean | null
  pdfArchivoId?: unknown
  pdfStorageId?: unknown
}

/**
 * Un definitivo solo es "archivo subido por el admin" cuando referencia un
 * `storageId` heredado o un `archivoId`. Un definitivo con `webUrl` es un enlace externo de
 * Drive y NO se comparte con el participante.
 */
export function definitivoEsArchivoSubido(definitivo: DriveVisibilityDefinitivo): boolean {
  return Boolean(
    definitivo &&
      typeof definitivo === 'object' &&
      (('storageId' in definitivo && definitivo.storageId) || ('archivoId' in definitivo && definitivo.archivoId))
  )
}

/**
 * El participante solo ve un recurso Drive cuando:
 *  - no es una carpeta,
 *  - el admin lo marco como publicable (`publicaParticipante`),
 *  - su estado no es retirado/reemplazado/no_aplica, y
 *  - tiene un definitivo cargado como archivo en la app (Drive o heredado).
 */
export function esRecursoVisibleParaParticipante(recurso: DriveVisibilityRecurso): boolean {
  if (recurso.tipo === 'carpeta') return false
  if (!recurso.publicaParticipante) return false
  if (ESTADOS_NO_PUBLICABLES.has(recurso.estado)) return false
  return definitivoEsArchivoSubido(recurso.definitivo)
}

/**
 * Comprueba que el PDF del acta F-PSEA-19 está publicado y vigente.
 *  - El acta está publicada (`publicaParticipante === true`) y tiene PDF vigente.
 *  - Si existe el recurso Drive F-PSEA-19 de la ronda, sigue visible para participantes
 *    (ni retirado, ni `no_aplica`, ni `reemplazado`, ni despublicado, ni sin archivo).
 */
export function esActaInicioVisibleParaParticipante(args: {
  acta: ActaInicioVisibility | null | undefined
  recursoF19?: DriveVisibilityRecurso | null
  /**
   * El definitivo del recurso y el PDF del acta son el mismo binario aunque sus
   * identificadores difieran (la migración de lo heredado crea un registro por campo).
   */
  mismoBinario?: boolean
}): boolean {
  const { acta, recursoF19 } = args
  if (!acta?.publicaParticipante) return false
  if (!acta.pdfArchivoId && !acta.pdfStorageId) return false
  if (recursoF19) {
    if (!esRecursoVisibleParaParticipante(recursoF19)) return false
    const definitivo = recursoF19.definitivo
    if (args.mismoBinario) return true
    if (acta.pdfArchivoId) return definitivo?.archivoId === acta.pdfArchivoId
    return definitivo?.storageId === acta.pdfStorageId
  }
  return true
}
