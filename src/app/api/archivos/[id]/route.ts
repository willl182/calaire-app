import { abrirDescarga } from '@/server/files'
import { respuestaError } from '@/server/files-http'

export const dynamic = 'force-dynamic'

// Descarga con permiso de Convex y proxy en streaming (el navegador nunca ve Drive).
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const inline = new URL(request.url).searchParams.get('ver') === '1'
    return await abrirDescarga(id, { range: request.headers.get('range'), inline })
  } catch (error) {
    return respuestaError(error)
  }
}
