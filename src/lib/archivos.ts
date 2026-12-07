// Constantes y utilidades de archivos compartidas entre cliente y servidor (F1).

/** Trozo de subida: 4 MiB (múltiplo de 256 KiB, exigido por Drive; bajo el límite de 4,5 MB de Vercel). */
export const TAMANO_TROZO = 4 * 1024 * 1024
export const MULTIPLO_TROZO_DRIVE = 256 * 1024
export const TAMANO_MAXIMO_POR_DEFECTO = 100 * 1024 * 1024
/** Límite del CSV de puntajes PT enviado por server action (margen bajo `serverActions.bodySizeLimit: "4mb"` para multipart). */
export const TAMANO_MAXIMO_CSV_PUNTAJES = 3 * 1024 * 1024
/** Presupuesto agregado máximo de binarios que se acumulan en memoria al generar el ZIP del expediente de caso. */
export const LIMITE_BYTES_EXPEDIENTE_ZIP = 50 * 1024 * 1024

export const TIPOS_PERMITIDOS_POR_DEFECTO = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'image/png',
  'image/jpeg',
] as const

/**
 * Lista blanca global (F4): todo tipo que algún flujo admite. Convex la aplica a
 * cualquier registro nuevo; cada flujo restringe además con `tiposPermitidos`.
 */
export const TIPOS_ARCHIVO_ADMITIDOS = [
  ...TIPOS_PERMITIDOS_POR_DEFECTO,
  'image/webp',
  'application/vnd.ms-excel',
  'text/markdown',
  'text/plain',
] as const

/** Versiones oficiales de documentos SGC (incluye Markdown y texto plano). */
export const TIPOS_DOCUMENTO_SGC = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'text/markdown',
  'text/plain',
  'image/png',
  'image/jpeg',
] as const

const TIPO_POR_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  csv: 'text/csv',
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}

/**
 * Tipo del archivo: el del navegador si es conocido; si viene vacío o genérico
 * (frecuente con `.md`, `.csv` o `.txt`), se deduce de la extensión.
 */
export function inferirMimeType(nombre: string, tipoNavegador?: string | null) {
  const tipo = tipoNavegador?.trim().toLowerCase() ?? ''
  if (tipo && tipo !== 'application/octet-stream' && esTipoArchivoAdmitido(tipo)) return tipo
  const extension = nombre.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? ''
  return TIPO_POR_EXTENSION[extension] ?? (tipo || 'application/octet-stream')
}

export function datosErrorArchivo(error: unknown) {
  if (!(error instanceof Error) || !('data' in error)) return null
  const data = error.data
  if (typeof data !== 'object' || data === null ||
      !('codigo' in data) || typeof data.codigo !== 'number' ||
      !('mensaje' in data) || typeof data.mensaje !== 'string') return null
  const archivoId = 'archivoId' in data && typeof data.archivoId === 'string' ? data.archivoId : undefined
  return { codigo: data.codigo, mensaje: data.mensaje, archivoId }
}

export function mensajeErrorArchivo(error: unknown, respaldo: string) {
  const datos = datosErrorArchivo(error)
  if (datos) return datos.mensaje
  if (error instanceof Error && 'data' in error && typeof error.data === 'string') return error.data
  if (error instanceof Error && !/Server Error/.test(error.message)) return error.message
  return respaldo
}

export function esTipoArchivoAdmitido(mimeType: string) {
  return (TIPOS_ARCHIVO_ADMITIDOS as readonly string[]).includes(mimeType)
}

/** Solo se aceptan URL de sesión resumable de la API de subida de Google Drive. */
export function esUrlSesionDrive(url: string) {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && u.hostname === 'www.googleapis.com' && u.pathname.startsWith('/upload/drive/v3/') && !u.username && !u.password && !u.port
  } catch {
    return false
  }
}

export type VisibilidadArchivo = 'interna' | 'participante' | 'publica'

export function urlDescargaArchivo(archivoId: string) {
  return `/api/archivos/${encodeURIComponent(archivoId)}`
}

export function urlSubidaArchivo(uploadId: string) {
  return `/api/archivos/subidas/${encodeURIComponent(uploadId)}`
}

/** `Content-Disposition` con respaldo ASCII y nombre UTF-8 (RFC 6266/5987). */
export function contentDisposition(nombre: string, tipo: 'attachment' | 'inline' = 'attachment') {
  const ascii = nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\]/g, '_')
  const utf8 = encodeURIComponent(nombre).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `${tipo}; filename="${ascii}"; filename*=UTF-8''${utf8}`
}

export function formatearTamano(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`
}

/**
 * Ola F: un campo de archivo de dominio está lleno si tiene la referencia nueva
 * (`...ArchivoId`, Drive) o la heredada (`...StorageId`, Convex Storage).
 */
export function tieneArchivoRef(ref: { archivoId?: string | null; storageId?: string | null } | null | undefined): boolean {
  return Boolean(ref && (ref.archivoId || ref.storageId))
}

/** Exportación generada vigente: hay archivo (Drive o heredado) y corresponde a la revisión actual. */
export function exportacionVigente(
  ref: { archivoId?: string | null; storageId?: string | null; revision?: number | null },
  revisionActual: number | null | undefined,
): boolean {
  return tieneArchivoRef(ref) && ref.revision != null && ref.revision === revisionActual
}

/** Orden compartido por Next y Convex para resolver carpetas homónimas. */
export function compararCarpetasDrive(a: { id: string; createdTime?: string }, b: { id: string; createdTime?: string }) {
  if (a.createdTime !== b.createdTime) {
    if (!a.createdTime) return 1
    if (!b.createdTime) return -1
    return a.createdTime < b.createdTime ? -1 : 1
  }
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1
}
