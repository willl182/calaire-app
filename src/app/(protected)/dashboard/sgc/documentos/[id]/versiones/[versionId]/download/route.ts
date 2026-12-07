import { redirect } from 'next/navigation'
import { canViewSgcMaestro } from '@/server/auth'
import { withAuth } from '@workos-inc/authkit-nextjs'
import { fetchQuery } from 'convex/nextjs'
import { api } from '@/convex/_generated/api'
import type { Id } from '@/convex/_generated/dataModel'
import { consultarDescarga, responderDescarga } from '@/server/files'
import { respuestaError } from '@/server/files-http'

export async function GET(request: Request, { params }: { params: Promise<{ id: string; versionId: string }> }) {
  const auth = await withAuth()
  if (!auth.user) return Response.json({ error: 'Inicie sesión para continuar.' }, { status: 401 })
  if (!canViewSgcMaestro(auth)) return Response.json({ error: 'No tiene permiso para esta operación.' }, { status: 403 })
  const { id, versionId } = await params
  try {
    const referencia = await consultarDescarga((token, servidor) => fetchQuery(api.sgc.index.getDocumentoSgcVersionDescarga, {
      servidor,
      documentoId: id as Id<'documentosSgc'>,
      versionId: versionId as Id<'documentoSgcVersiones'>,
    }, { token }))
    if (referencia) return await responderDescarga(referencia, request)
  } catch (error) {
    return respuestaError(error)
  }
  redirect(`/dashboard/sgc/documentos/${encodeURIComponent(id)}?error=${encodeURIComponent('La versión no tiene archivo oficial disponible.')}`)
}
