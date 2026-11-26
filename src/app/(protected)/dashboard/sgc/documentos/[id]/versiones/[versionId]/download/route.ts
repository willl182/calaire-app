import { redirect } from 'next/navigation'
import { canViewSgcMaestro, requireAuth } from '@/server/auth'
import { fetchQuery } from 'convex/nextjs'
import { api } from '@/convex/_generated/api'
import type { Id } from '@/convex/_generated/dataModel'
import { consultarDescarga, responderDescarga } from '@/server/files'
import { respuestaError } from '@/server/files-http'

export async function GET(request: Request, { params }: { params: Promise<{ id: string; versionId: string }> }) {
  const auth = await requireAuth()
  if (!auth.user) redirect('/login')
  if (!canViewSgcMaestro(auth)) redirect('/denied?reason=role')
  try {
    const { id, versionId } = await params
    const referencia = await consultarDescarga((token, servidor) => fetchQuery(api.sgc.index.getDocumentoSgcVersionDescarga, {
      servidor,
      documentoId: id as Id<'documentosSgc'>,
      versionId: versionId as Id<'documentoSgcVersiones'>,
    }, { token }))
    return await responderDescarga(referencia, request)
  } catch (error) {
    return respuestaError(error)
  }
}
