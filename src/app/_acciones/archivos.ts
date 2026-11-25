'use server'

import { retirar } from '@/server/files'

/**
 * F4 (#17): descarta un archivo recién subido cuyo registro en el dominio falló, para no
 * dejarlo huérfano en Drive. Convex solo lo permite si es propio y no está vinculado.
 */
export async function descartarArchivoSubidoAction(archivoId: string) {
  if (!/^[a-z0-9]{10,64}$/i.test(archivoId)) return { ok: false as const }
  try {
    await retirar(archivoId, { soloSinVincular: true })
    return { ok: true as const }
  } catch (error) {
    console.error('[archivos] no se descartó el archivo subido', archivoId, error)
    return { ok: false as const }
  }
}
