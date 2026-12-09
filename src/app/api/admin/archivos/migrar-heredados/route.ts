import { getAuthUser } from '@/server/auth'
import { withAuth } from '@workos-inc/authkit-nextjs'
import {
  ArchivoError,
  copiarHeredadosADrive,
  depurarStorageHeredado,
  MAX_BYTES_LOTE_MIGRACION,
} from '@/server/files'
import { respuestaError } from '@/server/files-http'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const headers = { 'Cache-Control': 'no-store' }

// F4 (punto 4) / Hito 4: punto de entrada de la migración de `_storage`:
// - fase 2 (por defecto): copia verificada de Convex Storage a Google Drive.
// - fase 3 (explícita, `fase: 3`): borrado verificado en dos pasos de originales en `_storage`
//   ya copiados a Drive (exige confirmación explícita `dryRun: false` y verificación en Drive;
//   opcionalmente `reverificarSinResumen: true` para regularizar copias previas sin resumen).
//
// Autorización: se exige deliberadamente `role === 'admin'` (más estricto que
// `ADMIN_ROLES` en Convex, que incluye `admin_sgc` y `coordinador_proceso`),
// porque migrar y depurar `_storage` es una operación de infraestructura y no
// una tarea funcional del SGC (coherente con `isAdmin()` en `src/server/auth`
// y con `depurarStorageMigrado` en Convex).
//
// Los IDs de Drive y Storage permiten reconciliar archivos desde el rol admin.
// Las respuestas de la migración no exponen URLs de los binarios.
//
//   POST /api/admin/archivos/migrar-heredados
//   Content-Type: application/json
//   Fase 2: { "fase": 2, "ejecutar": false, "limite": 20, "cursor": null, "maxBytes": 209715200 }
//   Fase 3: { "fase": 3, "dryRun": true, "limite": 10, "cursor": null, "antiguedadMinimaDias": 7 }
export async function POST(request: Request) {
  try {
    // JSON obligatorio: un formulario de otro sitio no puede enviar este tipo (CSRF).
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
      throw new ArchivoError(415, 'Envíe el cuerpo como application/json.')
    }
    const usuario = await getAuthUser()
    if (!usuario) throw new ArchivoError(401, 'Inicie sesión para continuar.')
    const { role } = await withAuth()
    if (String(role ?? '').toLowerCase() !== 'admin') {
      throw new ArchivoError(403, 'Solo administración puede migrar archivos.')
    }

    const cuerpo = (await request.json().catch(() => ({}))) as {
      fase?: unknown
      ejecutar?: unknown
      dryRun?: unknown
      limite?: unknown
      cursor?: unknown
      maxBytes?: unknown
      antiguedadMinimaDias?: unknown
      reverificarSinResumen?: unknown
    }

    const fase = cuerpo.fase === undefined ? 2 : cuerpo.fase
    if (fase !== 2 && fase !== 3) {
      throw new ArchivoError(400, 'Fase de migración no válida. Use 2 (copia a Drive) o 3 (depuración de _storage).')
    }

    const cursor = typeof cuerpo.cursor === 'string' && cuerpo.cursor ? cuerpo.cursor : null

    if (fase === 3) {
      const limite =
        typeof cuerpo.limite === 'number' && Number.isInteger(cuerpo.limite)
          ? Math.min(Math.max(cuerpo.limite, 1), 20)
          : 10
      let antiguedadMinimaDias = 7
      if (cuerpo.antiguedadMinimaDias !== undefined) {
        if (
          typeof cuerpo.antiguedadMinimaDias !== 'number' ||
          !Number.isFinite(cuerpo.antiguedadMinimaDias) ||
          cuerpo.antiguedadMinimaDias < 1
        ) {
          throw new ArchivoError(400, 'antiguedadMinimaDias debe ser un número mayor o igual a 1.')
        }
        antiguedadMinimaDias = cuerpo.antiguedadMinimaDias
      }
      // En fase 3 SOLO `dryRun: false` explícito autoriza el borrado real (o guardado de reverificación).
      const dryRun = cuerpo.dryRun !== false
      const reverificarSinResumen = cuerpo.reverificarSinResumen === true
      const resultado = await depurarStorageHeredado({
        dryRun,
        limite,
        cursor,
        antiguedadMinimaDias,
        ...(reverificarSinResumen ? { reverificarSinResumen: true } : {}),
      })
      return Response.json(resultado, { headers })
    }

    const limite =
      typeof cuerpo.limite === 'number' && Number.isInteger(cuerpo.limite)
        ? Math.min(Math.max(cuerpo.limite, 1), 50)
        : 20

    let maxBytes: number | undefined
    if (cuerpo.maxBytes !== undefined) {
      if (typeof cuerpo.maxBytes !== 'number' || !Number.isInteger(cuerpo.maxBytes) || cuerpo.maxBytes < 1) {
        throw new ArchivoError(400, 'maxBytes debe ser un entero positivo.')
      }
      maxBytes = Math.min(cuerpo.maxBytes, MAX_BYTES_LOTE_MIGRACION)
    }

    const dryRun = !(cuerpo.ejecutar === true || cuerpo.dryRun === false)
    const resultado = await copiarHeredadosADrive({
      dryRun,
      limite,
      cursor,
      ...(maxBytes !== undefined ? { maxBytes } : {}),
    })
    return Response.json(resultado, { headers })
  } catch (error) {
    const respuesta = respuestaError(error)
    respuesta.headers.set('Cache-Control', headers['Cache-Control'])
    return respuesta
  }
}
