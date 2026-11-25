import { respuestaDesdeUrl } from '@/server/files'
import { getPtCaseDocument } from '@/server/rondas'

export async function GET(_request: Request, { params }: { params: Promise<{ casoId: string; versionId: string }> }) {
  const { casoId, versionId } = await params
  try {
    const file = await getPtCaseDocument(casoId, versionId)
    if (!file.url) throw new Error('missing')
    return await respuestaDesdeUrl(file.url, { nombre: file.nombreArchivo, mimeType: file.contentType })
  } catch { return Response.json({ error: 'not_found_or_forbidden' }, { status: 404 }) }
}
