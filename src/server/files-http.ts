import 'server-only'
import { ArchivoError } from '@/server/files'

/** Convierte cualquier error en una respuesta JSON en español sin detalles internos. */
export function respuestaError(error: unknown): Response {
  if (error instanceof ArchivoError) {
    return Response.json({ error: error.message, ...error.extra }, { status: error.status })
  }
  console.error('[archivos] error inesperado', error)
  return Response.json({ error: 'No fue posible completar la operación con el archivo.' }, { status: 500 })
}
