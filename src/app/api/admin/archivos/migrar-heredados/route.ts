import { getAuthUser } from '@/server/auth'
import { withAuth } from '@workos-inc/authkit-nextjs'
import { CONFIRMACION_BORRAR_SIN_REFERENCIA, MAX_BYTES_MIGRACION_DRIVE } from '@/lib/archivos-migracion'
import {
  copiarHeredadosADrive,
  depurarStorageHeredado,
  inventariarStorage,
  reconciliarVinculosDrive,
} from '@/server/archivos-migracion'
import { ArchivoError } from '@/server/files'
import { respuestaError } from '@/server/files-http'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const headers = { 'Cache-Control': 'no-store' }

// F4 (punto 4) / Hito 4: punto de entrada de la migración de `_storage`:
// - fase 2 (por defecto): copia verificada de Convex Storage a Google Drive.
// - fase 3 (explícita, `fase: 3`): borrado verificado en dos pasos de originales en `_storage`
//   ya copiados a Drive (exige confirmación explícita `dryRun: false` y verificación en Drive;
//   opcionalmente `reverificarSinResumen: true` para regularizar copias previas sin resumen).
//   Al terminar los archivos activos, el cursor sigue con los retirados y fallidos.
// - `fase: 'vinculos'`: fija `calaireArchivoId` en los binarios de Drive subidos por versiones previas.
// - `fase: 'inventario'`: binarios de `_storage` sin referencia.
//
// ORDEN DE DESPLIEGUE: ejecute `fase: 'vinculos'` (en seco y luego en real, hasta `terminado: true`)
// ANTES de abrir la versión nueva a los usuarios; sin ese vínculo, la descarga de los archivos
// anteriores responde 404. El orden completo está en `convex/archivos/migracion.ts`.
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
//           (opcional "maxBytesArchivo": tope por archivo, 64 MiB por defecto)
//   Fase 3: { "fase": 3, "dryRun": true, "limite": 10, "cursor": null, "antiguedadMinimaDias": 7 }
//   Vínculos: { "fase": "vinculos", "dryRun": true, "limite": 20, "cursor": null }
//   Inventario: { "fase": "inventario", "dryRun": true, "limite": 20, "cursor": null, "antiguedadMinimaDias": 7 }
//     Para borrar: "dryRun": false y "confirmacion": "BORRAR_SIN_REFERENCIA".
function enteroAcotado(valor: unknown, defecto: number, maximo: number) {
  return typeof valor === 'number' && Number.isInteger(valor) ? Math.min(Math.max(valor, 1), maximo) : defecto
}

function bytesOpcionales(valor: unknown, nombre: string) {
  if (valor === undefined) return undefined
  if (typeof valor !== 'number' || !Number.isInteger(valor) || valor < 1) {
    throw new ArchivoError(400, `${nombre} debe ser un entero positivo.`)
  }
  return Math.min(valor, MAX_BYTES_MIGRACION_DRIVE)
}

function diasMinimos(valor: unknown) {
  if (valor === undefined) return 7
  if (typeof valor !== 'number' || !Number.isFinite(valor) || valor < 1) {
    throw new ArchivoError(400, 'antiguedadMinimaDias debe ser un número mayor o igual a 1.')
  }
  return valor
}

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
      maxBytesArchivo?: unknown
      confirmacion?: unknown
      antiguedadMinimaDias?: unknown
      reverificarSinResumen?: unknown
    }

    const fase = cuerpo.fase === undefined ? 2 : cuerpo.fase
    if (fase !== 2 && fase !== 3 && fase !== 'vinculos' && fase !== 'inventario') {
      throw new ArchivoError(400, "Fase de migración no válida. Use 'vinculos', 2 (copia a Drive), 3 (depuración de _storage) o 'inventario'.")
    }

    const cursor = typeof cuerpo.cursor === 'string' && cuerpo.cursor ? cuerpo.cursor : null

    if (fase === 'vinculos') {
      const limite = enteroAcotado(cuerpo.limite, 20, 50)
      return Response.json(await reconciliarVinculosDrive({ dryRun: cuerpo.dryRun !== false, limite, cursor }), { headers })
    }

    if (fase === 'inventario') {
      const dryRun = cuerpo.dryRun !== false
      if (!dryRun && cuerpo.confirmacion !== CONFIRMACION_BORRAR_SIN_REFERENCIA) {
        throw new ArchivoError(400, `Para borrar envíe confirmacion: "${CONFIRMACION_BORRAR_SIN_REFERENCIA}".`)
      }
      const resultado = await inventariarStorage({
        dryRun,
        limite: enteroAcotado(cuerpo.limite, 20, 50),
        cursor,
        antiguedadMinimaDias: diasMinimos(cuerpo.antiguedadMinimaDias),
        ...(dryRun ? {} : { confirmacion: CONFIRMACION_BORRAR_SIN_REFERENCIA }),
      })
      return Response.json(resultado, { headers })
    }

    if (fase === 3) {
      const limite = enteroAcotado(cuerpo.limite, 10, 20)
      const antiguedadMinimaDias = diasMinimos(cuerpo.antiguedadMinimaDias)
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

    const limite = enteroAcotado(cuerpo.limite, 20, 50)
    const maxBytes = bytesOpcionales(cuerpo.maxBytes, 'maxBytes')
    const maxBytesArchivo = bytesOpcionales(cuerpo.maxBytesArchivo, 'maxBytesArchivo')
    const dryRun = !(cuerpo.ejecutar === true || cuerpo.dryRun === false)
    const resultado = await copiarHeredadosADrive({
      dryRun,
      limite,
      cursor,
      ...(maxBytes !== undefined ? { maxBytes } : {}),
      ...(maxBytesArchivo !== undefined ? { maxBytesArchivo } : {}),
    })
    return Response.json(resultado, { headers })
  } catch (error) {
    const respuesta = respuestaError(error)
    respuesta.headers.set('Cache-Control', headers['Cache-Control'])
    return respuesta
  }
}
