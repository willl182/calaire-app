import { TAMANO_TROZO } from '@/lib/archivos'
import { ArchivoError, subirTrozo } from '@/server/files'
import { leerCuerpoAcotado, respuestaError } from '@/server/files-http'

export const dynamic = 'force-dynamic'

// Recibe un trozo (≤ 4 MiB, bajo el límite de 4,5 MB de Vercel) y lo reenvía a la
// sesión resumable de Drive. Cabecera obligatoria: `X-Inicio-Trozo` (byte inicial).
export async function PUT(request: Request, { params }: { params: Promise<{ uploadId: string }> }) {
  try {
    const { uploadId } = await params
    // F4 (#11): cabecera obligatoria (Number(null) sería 0) y cuerpo acotado aunque falte Content-Length.
    const crudo = request.headers.get('x-inicio-trozo')?.trim() ?? ''
    if (!/^\d{1,15}$/.test(crudo)) throw new ArchivoError(400, 'Falta el inicio del trozo.')
    const inicio = Number(crudo)
    const cuerpo = await leerCuerpoAcotado(request, TAMANO_TROZO)
    const reintento = request.headers.get('x-reintento-trozo') === '1'
    return Response.json(await subirTrozo(uploadId, { inicio, cuerpo, ...(reintento ? { reintento } : {}) }))
  } catch (error) {
    return respuestaError(error)
  }
}
