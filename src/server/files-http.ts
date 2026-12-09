import 'server-only'
import { ArchivoError } from '@/server/files'

/** Convierte cualquier error en una respuesta JSON en español sin detalles internos. */
export function respuestaError(error: unknown): Response {
  if (error instanceof ArchivoError) {
    return Response.json(
      { error: error.message, ...error.extra },
      { status: error.status, ...(error.headers ? { headers: error.headers } : {}) },
    )
  }
  console.error('[archivos] error inesperado', error)
  return Response.json({ error: 'No fue posible completar la operación con el archivo.' }, { status: 500 })
}

/**
 * Lee el cuerpo sin pasar de `maximo` bytes aunque falte `Content-Length` o mienta
 * (corta el stream en cuanto se excede). F4 (#11).
 */
export async function leerCuerpoAcotado(request: Request, maximo: number): Promise<Uint8Array> {
  const declarado = request.headers.get('content-length')
  if (declarado !== null && (!/^\d+$/.test(declarado.trim()) || Number(declarado) > maximo)) {
    throw new ArchivoError(413, 'El cuerpo de la petición supera el tamaño permitido.')
  }
  if (!request.body) return new Uint8Array(0)
  const partes: Uint8Array[] = []
  let total = 0
  const lector = request.body.getReader()
  for (;;) {
    const { done, value } = await lector.read()
    if (done) break
    total += value.byteLength
    if (total > maximo) {
      await lector.cancel().catch(() => undefined)
      throw new ArchivoError(413, 'El cuerpo de la petición supera el tamaño permitido.')
    }
    partes.push(value)
  }
  const cuerpo = new Uint8Array(total)
  let posicion = 0
  for (const parte of partes) {
    cuerpo.set(parte, posicion)
    posicion += parte.byteLength
  }
  return cuerpo
}
