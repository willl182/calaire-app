import { TAMANO_TROZO } from '@/lib/archivos'
import { ArchivoError, subirTrozo } from '@/server/files'
import { respuestaError } from '@/server/files-http'

export const dynamic = 'force-dynamic'

// Recibe un trozo (≤ 4 MiB, bajo el límite de 4,5 MB de Vercel) y lo reenvía a la
// sesión resumable de Drive. Cabecera obligatoria: `X-Inicio-Trozo` (byte inicial).
export async function PUT(request: Request, { params }: { params: Promise<{ uploadId: string }> }) {
  try {
    const { uploadId } = await params
    const inicio = Number(request.headers.get('x-inicio-trozo'))
    if (!Number.isInteger(inicio) || inicio < 0) throw new ArchivoError(400, 'Falta el inicio del trozo.')
    const declarado = Number(request.headers.get('content-length') ?? 0)
    if (declarado > TAMANO_TROZO) throw new ArchivoError(413, 'El trozo de la subida no tiene un tamaño válido.')
    const cuerpo = new Uint8Array(await request.arrayBuffer())
    return Response.json(await subirTrozo(uploadId, { inicio, cuerpo }))
  } catch (error) {
    return respuestaError(error)
  }
}
