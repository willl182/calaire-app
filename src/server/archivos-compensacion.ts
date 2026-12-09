import { retirar } from '@/server/files'

/** Detecta el error interno que lanza `redirect()` de Next para no tragárselo ni compensar en éxito. */
export function esRedirectNext(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('digest' in error)) return false
  const digest = (error as { digest?: unknown }).digest
  return typeof digest === 'string' && digest.startsWith('NEXT_REDIRECT')
}

/**
 * Retira un archivo recién subido (solo si es propio y sin vincular) cuando falla
 * la acción que debía registrarlo en el dominio. Nunca lanza.
 */
export async function retirarArchivoHuerfano(archivoId: string | null | undefined, contexto: string) {
  const id = archivoId?.trim()
  if (!id) return
  await retirar(id, { soloSinVincular: true }).catch((error) => {
    console.error(`[${contexto}] no se retiró el archivo huérfano`, id, error)
  })
}

/** Retira varios archivos recién subidos que quedaron sin vincular tras un fallo parcial. */
export async function retirarArchivosHuerfanos(archivoIds: ReadonlyArray<string | null | undefined>, contexto: string) {
  for (const id of archivoIds) {
    await retirarArchivoHuerfano(id, contexto)
  }
}
