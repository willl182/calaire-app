// Reglas puras de visibilidad del expediente Drive para el participante.
//
// Decision de producto (Fase 8): el participante es SOLO visualizador y nunca
// recibe un enlace de Google Drive. Ni el enlace de trabajo editable (`webUrl`)
// ni un definitivo que sea enlace externo de Drive se exponen. El participante
// unicamente ve los archivos que el administrador sube manualmente a la app
// (Drive via `/api/archivos` o heredado via proxy del servidor).
//
// Estas funciones son puras (sin dependencias de Convex) para poder testearlas.
// `convex/sgc/drive.ts`, `convex/sgc/actaInicio.ts` y `convex/archivos/index.ts`
// las comparten como condicion unica de visibilidad.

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
 * `storageId` de Convex o un `archivoId` (Drive vía `/api/archivos`, F2). Un definitivo con `webUrl` es un enlace externo de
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
 * H3 (punto 3): condicion unica de visibilidad del PDF firmado del acta F-PSEA-19
 * para participantes (listado, URL de descarga y acceso directo `/api/archivos/<id>`):
 *  - el acta esta publicada (`publicaParticipante === true`) y tiene PDF vigente,
 *  - si se comprueba un `archivoId` concreto, debe ser el `pdfArchivoId` vigente, y
 *  - si existe el recurso Drive F-PSEA-19 de la ronda, sigue visible para participantes
 *    (ni retirado, ni `no_aplica`, ni `reemplazado`, ni despublicado, ni sin archivo).
 */
export function esActaInicioVisibleParaParticipante(args: {
  acta: ActaInicioVisibility | null | undefined
  recursoF19?: DriveVisibilityRecurso | null
  archivoId?: unknown
}): boolean {
  const { acta, recursoF19, archivoId } = args
  if (!acta?.publicaParticipante) return false
  if (!acta.pdfArchivoId && !acta.pdfStorageId) return false
  if (archivoId !== undefined && acta.pdfArchivoId !== archivoId) return false
  if (recursoF19) {
    if (!esRecursoVisibleParaParticipante(recursoF19)) return false
    const definitivo = recursoF19.definitivo
    if (acta.pdfArchivoId) return definitivo?.archivoId === acta.pdfArchivoId
    return definitivo?.storageId === acta.pdfStorageId
  }
  return true
}
