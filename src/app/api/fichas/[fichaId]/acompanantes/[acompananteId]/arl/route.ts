import { fetchQuery } from 'convex/nextjs'
import { api } from '@/convex/_generated/api'
import type { Id } from '@/convex/_generated/dataModel'
import { consultarDescarga, responderDescarga } from '@/server/files'
import { respuestaError } from '@/server/files-http'

export async function GET(request: Request, { params }: { params: Promise<{ fichaId: string; acompananteId: string }> }) {
  try {
    const { fichaId, acompananteId } = await params
    const referencia = await consultarDescarga((token, servidor) => fetchQuery(api.fichas.index.getAcompananteArlDescarga, {
      servidor,
      fichaId: fichaId as Id<'fichasRegistro'>,
      acompananteId: acompananteId as Id<'fichasAcompanantes'>,
    }, { token }))
    return await responderDescarga(referencia, request)
  } catch (error) {
    return respuestaError(error)
  }
}
