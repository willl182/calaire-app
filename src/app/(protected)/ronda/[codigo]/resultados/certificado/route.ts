import { requireAuth } from '@/server/auth'
import { respuestaDesdeUrl } from '@/server/files'
import { respuestaError } from '@/server/files-http'
import { getMyPtCertificateDownload, getRondaByCodigo } from '@/server/rondas'

export async function GET(request: Request, { params }: { params: Promise<{ codigo: string }> }) {
  await requireAuth()
  try {
    const { codigo } = await params
    const ronda = await getRondaByCodigo(codigo)
    if (!ronda) return Response.json({ error: 'not_found' }, { status: 404 })
    const range = request.headers.get('range')
    const certificate = await getMyPtCertificateDownload(ronda.id, range === null || /^bytes=0+-/i.test(range.trim()))
    if (!certificate?.url) return Response.json({ error: 'not_available' }, { status: 404 })
    return await respuestaDesdeUrl(certificate.url, { nombre: certificate.nombreArchivo, mimeType: 'application/pdf' }, { range })
  } catch (error) {
    return respuestaError(error)
  }
}
