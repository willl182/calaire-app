import { responderDescarga } from '@/server/files'
import { respuestaError } from '@/server/files-http'
import { resolverDescargaSgc } from '@/server/sgc/descargas'

export async function GET(request: Request, { params }: { params: Promise<{ tipo: string; id: string; archivo: string }> }) {
  try {
    const { tipo, id, archivo } = await params
    return await responderDescarga(await resolverDescargaSgc(tipo, id, archivo), request)
  } catch (error) {
    return respuestaError(error)
  }
}
