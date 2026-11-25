// Constantes y utilidades de archivos compartidas entre cliente y servidor (F1).

/** Trozo de subida: 4 MiB (múltiplo de 256 KiB, exigido por Drive; bajo el límite de 4,5 MB de Vercel). */
export const TAMANO_TROZO = 4 * 1024 * 1024
export const MULTIPLO_TROZO_DRIVE = 256 * 1024
export const TAMANO_MAXIMO_POR_DEFECTO = 100 * 1024 * 1024

export const TIPOS_PERMITIDOS_POR_DEFECTO = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'image/png',
  'image/jpeg',
] as const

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
