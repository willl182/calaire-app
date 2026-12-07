// Reglas de la migración de `_storage` que comparten Convex y Next (sin dependencias).

/** Tope por archivo que la fase 2 copia por defecto: el binario se mantiene en memoria durante la subida. */
export const MAX_BYTES_ARCHIVO_MIGRACION = 64 * 1024 * 1024
/** Tope absoluto por lote de la fase 2 y por archivo en la reverificación, que no retiene el binario. */
export const MAX_BYTES_MIGRACION_DRIVE = 200 * 1024 * 1024

/** Confirmación literal exigida para borrar binarios sin referencia aprobados uno por uno por su id. */
export const CONFIRMACION_BORRAR_SIN_REFERENCIA = 'BORRAR_SIN_REFERENCIA'

/**
 * SHA-256 en hexadecimal a partir de hexadecimal o base64. La documentación de Convex describe
 * `_storage.sha256` en ambas codificaciones; 64 y 44 caracteres no se confunden.
 * Devuelve `null` si no es un resumen reconocible, y entonces no se autoriza ningún borrado.
 */
export function normalizarSha256(valor: string | null | undefined): string | null {
  if (!valor) return null
  if (/^[0-9a-f]{64}$/i.test(valor)) return valor.toLowerCase()
  if (!/^[A-Za-z0-9+/_-]{43}=?$/.test(valor)) return null
  const binario = atob(valor.replace(/-/g, '+').replace(/_/g, '/').replace(/=$/, '') + '=')
  return Array.from(binario, (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('')
}

/**
 * Coteja los SHA-256 conocidos de una copia (registro y Drive) con el del original.
 * Todos deben coincidir. Sin ninguno no hay prueba de que la copia contenga los mismos bytes.
 */
export function motivoCopiaDiscordante(original: string, resumenes: ReadonlyArray<string | null | undefined>) {
  const conocidos = resumenes.filter((r): r is string => Boolean(r))
  if (conocidos.some((r) => normalizarSha256(r) !== original)) return 'referencia_discordante' as const
  return conocidos.length ? null : ('sha256_sin_verificar' as const)
}
