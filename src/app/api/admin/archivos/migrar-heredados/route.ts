import { getAuthUser } from '@/server/auth'
import { withAuth } from '@workos-inc/authkit-nextjs'
import { ArchivoError, copiarHeredadosADrive } from '@/server/files'
import { respuestaError } from '@/server/files-http'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// F4 (punto 4): punto de entrada de la fase 2 de la migración (Convex Storage → Drive).
// Solo administradores (aquí y en Convex). En seco por defecto; por lotes con `cursor`;
// idempotente. Ver `_workspace/progreso/F4.md` para cómo ejecutarlo en cada entorno.
//
//   POST /api/admin/archivos/migrar-heredados
//   Content-Type: application/json
//   { "ejecutar": false, "limite": 20, "cursor": null }
export async function POST(request: Request) {
  try {
    // JSON obligatorio: un formulario de otro sitio no puede enviar este tipo (CSRF).
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
      throw new ArchivoError(415, 'Envíe el cuerpo como application/json.')
    }
    const usuario = await getAuthUser()
    if (!usuario) throw new ArchivoError(401, 'Inicie sesión para continuar.')
    const { role } = await withAuth()
    if (role !== 'admin') throw new ArchivoError(403, 'Solo administración puede migrar archivos.')

    const cuerpo = (await request.json().catch(() => ({}))) as { ejecutar?: unknown; limite?: unknown; cursor?: unknown }
    const limite = typeof cuerpo.limite === 'number' && Number.isInteger(cuerpo.limite) ? Math.min(Math.max(cuerpo.limite, 1), 50) : 20
    const cursor = typeof cuerpo.cursor === 'string' && cuerpo.cursor ? cuerpo.cursor : null
    const resultado = await copiarHeredadosADrive({ dryRun: cuerpo.ejecutar !== true, limite, cursor })
    return Response.json(resultado)
  } catch (error) {
    return respuestaError(error)
  }
}
