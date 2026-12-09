import { requireAuth } from '@/server/auth'
import { respuestaDesdeUrl } from '@/server/files'
import { respuestaError } from '@/server/files-http'
import { getMyPtCertificateDownload, getRondaByCodigo } from '@/server/rondas'

export async function GET(request: Request, { params }: { params: Promise<{ codigo: string }> }) {
  await requireAuth()
  const { codigo } = await params
  const ronda = await getRondaByCodigo(codigo)
  if (!ronda) return Response.json({ error: 'not_found' }, { status: 404 })
  const certificate = await getMyPtCertificateDownload(ronda.id)
  if (!certificate?.url) return Response.json({ error: 'not_available' }, { status: 404 })
  try {
    return await respuestaDesdeUrl(certificate.url, { nombre: certificate.nombreArchivo, mimeType: 'application/pdf' }, { range: request.headers.get('range') })
  } catch (error) {
    return respuestaError(error)
  }
}
