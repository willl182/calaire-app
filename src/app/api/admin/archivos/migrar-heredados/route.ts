import { getAuthUser } from '@/server/auth'
import { withAuth } from '@workos-inc/authkit-nextjs'
import { CONFIRMACION_BORRAR_SIN_REFERENCIA, MAX_BYTES_MIGRACION_DRIVE } from '@/lib/archivos-migracion'
import type { Id } from '@/convex/_generated/dataModel'
import {
  borrarStorageSinReferencia,
  copiarHeredadosADrive,
  depurarStorageHeredado,
  inventariarStorage,
  reconciliarVinculosDrive,
  type AprobacionVinculo,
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
// - `fase: 'vinculos'`: fija `calaireArchivoId` en los binarios de Drive subidos por versiones previas
//   cuya identidad queda acreditada; el resto va a `revisionManual` y se fija con `aprobados`.
// - `fase: 'inventario'`: SOLO LECTURA. Lista binarios de `_storage` sin referencia.
// - `fase: 'borrar_sin_referencia'`: borra binarios aprobados uno por uno por su `storageId`.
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
//     Aprobación explícita de casos en revisión manual, ligada al binario revisado (máx. 20):
//     { "fase": "vinculos", "dryRun": false, "aprobados": [{ "archivoId": "...", "driveFileId": "...", "md5": "...", "sha256": "..." }] }
//     Cada tupla se copia de `revisionManual[].aprobacion` del informe en seco; si el binario de Drive
//     cambió desde entonces, se rechaza.
//     CONCURRENCIA: la fase de vínculos exige ejecutarse con la aplicación SIN tráfico de subidas y
//     sin otra ejecución concurrente de la propia fase (cada archivo se reclama en Convex; un
//     conflicto detectado tras escribir detiene el lote con `vinculo_en_conflicto`).
//   Inventario (solo lectura): { "fase": "inventario", "limite": 20, "cursor": null }
//   Borrado aprobado: { "fase": "borrar_sin_referencia", "storageIds": ["<storageId>", ...], "dryRun": true, "antiguedadMinimaDias": 7 }
//     (máx. 20). Para borrar: "dryRun": false y "confirmacion": "BORRAR_SIN_REFERENCIA".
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

const MAX_IDS_APROBADOS = 20
const ID_CONVEX = /^[A-Za-z0-9_-]{10,64}$/

/** Lista explícita de identificadores aprobados por el operador: 1 a 20 cadenas con forma de id. */
function idsAprobados(valor: unknown, nombre: string): string[] {
  if (!Array.isArray(valor) || valor.length === 0 || valor.length > MAX_IDS_APROBADOS) {
    throw new ArchivoError(400, `${nombre} debe ser una lista de 1 a ${MAX_IDS_APROBADOS} identificadores.`)
  }
  if (!valor.every((id) => typeof id === 'string' && ID_CONVEX.test(id))) {
    throw new ArchivoError(400, `${nombre} contiene identificadores no válidos.`)
  }
  return [...new Set(valor as string[])]
}

const DRIVE_FILE_ID = /^[A-Za-z0-9_-]{10,200}$/
const MD5 = /^[0-9a-f]{32}$/i
const SHA256 = /^[0-9a-f]{64}$/i

/**
 * N2: aprobaciones de vínculos ligadas al binario revisado. Cada elemento es la tupla
 * `{ archivoId, driveFileId, md5, sha256? }` del informe en seco (`revisionManual[].aprobacion`).
 */
function aprobacionesVinculo(valor: unknown): AprobacionVinculo[] {
  if (!Array.isArray(valor) || valor.length === 0 || valor.length > MAX_IDS_APROBADOS) {
    throw new ArchivoError(400, `aprobados debe ser una lista de 1 a ${MAX_IDS_APROBADOS} aprobaciones.`)
  }
  const porId = new Map<string, AprobacionVinculo>()
  for (const item of valor as unknown[]) {
    const a = item as Record<string, unknown> | null
    const valida = !!a && typeof a === 'object' && !Array.isArray(a) &&
      typeof a.archivoId === 'string' && ID_CONVEX.test(a.archivoId) &&
      typeof a.driveFileId === 'string' && DRIVE_FILE_ID.test(a.driveFileId) &&
      typeof a.md5 === 'string' && MD5.test(a.md5) &&
      (a.sha256 === undefined || a.sha256 === null || (typeof a.sha256 === 'string' && SHA256.test(a.sha256)))
    if (!valida) {
      throw new ArchivoError(400, 'Cada aprobación debe ser { archivoId, driveFileId, md5, sha256? } tomada del informe en seco.')
    }
    const aprobacion: AprobacionVinculo = {
      archivoId: a.archivoId as Id<'archivos'>,
      driveFileId: a.driveFileId as string,
      md5: (a.md5 as string).toLowerCase(),
      ...(typeof a.sha256 === 'string' ? { sha256: a.sha256.toLowerCase() } : {}),
    }
    const previa = porId.get(aprobacion.archivoId)
    if (previa && JSON.stringify(previa) !== JSON.stringify(aprobacion)) {
      throw new ArchivoError(400, 'Un mismo archivoId aparece aprobado con datos distintos.')
    }
    porId.set(aprobacion.archivoId, aprobacion)
  }
  return [...porId.values()]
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

    // Un cuerpo que no se puede interpretar no es una petición de fase 2 en seco.
    const bruto: unknown = await request.json().catch(() => undefined)
    if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) {
      throw new ArchivoError(400, 'El cuerpo debe ser un objeto JSON válido.')
    }
    const cuerpo = bruto as {
      fase?: unknown
      aprobados?: unknown
      storageIds?: unknown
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
    if (fase !== 2 && fase !== 3 && fase !== 'vinculos' && fase !== 'inventario' && fase !== 'borrar_sin_referencia') {
      throw new ArchivoError(400, "Fase de migración no válida. Use 'vinculos', 2 (copia a Drive), 3 (depuración de _storage), 'inventario' o 'borrar_sin_referencia'.")
    }

    const cursor = typeof cuerpo.cursor === 'string' && cuerpo.cursor ? cuerpo.cursor : null

    if (fase === 'vinculos') {
      const dryRun = cuerpo.dryRun !== false
      if (cuerpo.aprobados !== undefined) {
        const aprobados = aprobacionesVinculo(cuerpo.aprobados)
        return Response.json(await reconciliarVinculosDrive({ dryRun, aprobados }), { headers })
      }
      const limite = enteroAcotado(cuerpo.limite, 20, 50)
      return Response.json(await reconciliarVinculosDrive({ dryRun, limite, cursor }), { headers })
    }

    if (fase === 'inventario') {
      if (cuerpo.dryRun === false || cuerpo.confirmacion !== undefined) {
        throw new ArchivoError(400, "El inventario es de solo lectura. Para borrar use fase 'borrar_sin_referencia' con los storageIds aprobados.")
      }
      return Response.json(await inventariarStorage({ limite: enteroAcotado(cuerpo.limite, 20, 50), cursor }), { headers })
    }

    if (fase === 'borrar_sin_referencia') {
      const storageIds = idsAprobados(cuerpo.storageIds, 'storageIds')
      const dryRun = cuerpo.dryRun !== false
      if (!dryRun && cuerpo.confirmacion !== CONFIRMACION_BORRAR_SIN_REFERENCIA) {
        throw new ArchivoError(400, `Para borrar envíe confirmacion: "${CONFIRMACION_BORRAR_SIN_REFERENCIA}".`)
      }
      const resultado = await borrarStorageSinReferencia({
        storageIds,
        dryRun,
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
