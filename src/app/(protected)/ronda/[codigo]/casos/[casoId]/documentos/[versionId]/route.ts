import { respuestaDesdeUrl } from '@/server/files'
import { respuestaError } from '@/server/files-http'
import { getPtCaseDocument } from '@/server/rondas'

export async function GET(request: Request, { params }: { params: Promise<{ casoId: string; versionId: string }> }) {
  const { casoId, versionId } = await params
  let file: Awaited<ReturnType<typeof getPtCaseDocument>>
  try {
    // Autorización por caso/versión en Convex: cualquier fallo se responde igual (sin filtrar si existe).
    file = await getPtCaseDocument(casoId, versionId)
  } catch {
    return Response.json({ error: 'not_found_or_forbidden' }, { status: 404 })
  }
  if (!file?.url) return Response.json({ error: 'not_found_or_forbidden' }, { status: 404 })
  try {
    // URL propia `/api/archivos/<id>` (Drive) o URL firmada heredada de Storage.
    return await respuestaDesdeUrl(file.url, { nombre: file.nombreArchivo, mimeType: file.contentType }, { range: request.headers.get('range') })
  } catch (error) {
    return respuestaError(error)
  }
}
