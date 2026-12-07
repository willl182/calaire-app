import 'server-only'
import { createHash } from 'node:crypto'
import { anyApi, type FunctionReference } from 'convex/server'
import { datosErrorArchivo, inferirMimeType } from '@/lib/archivos'
import { ArchivoError, carpetaArchivos, servidor, servirAcceso, subirBytesADrive, validarFirma, type Acceso } from '@/server/files'
import { leerCuerpoAcotado, respuestaError } from '@/server/files-http'
import { esTimeoutAlmacen, GoogleDriveHttpError, trashGoogleDriveFile } from '@/server/google-drive'
import { errorEstructuradoAgente, getConvex } from './index'

// F4 (#6 y punto 3): archivos de la API de agentes con el servicio común de Drive.
// La autenticación es la misma API key (scope `calaire.agent.admin`) que el resto de
// `/agent/v1`; Convex la valida en cada llamada junto con el secreto de servidor.
//
//   POST /agent/v1/sgc/evidencias/:serieId/archivo   cuerpo binario, `Content-Type` y
//        `X-Nombre-Archivo` (codificado con encodeURIComponent). Máx. 4 MB (cuerpo de Vercel).
//   GET  /agent/v1/sgc/evidencias/:evidenciaVersionId/archivo   descarga (reenvía `Range`).

// Módulo `convex/agent/index.ts` ⇒ nombre canónico `agent/index:<fn>`.
const agentApi = anyApi.agent.index as unknown as Record<string, FunctionReference<'query'> | FunctionReference<'mutation'>>
/** Límite del cuerpo en Vercel (4,5 MB) con margen; la evidencia admite hasta 10 MB en la app. */
export const MAXIMO_CUERPO_AGENTE = 4 * 1024 * 1024

const mutacion = <T>(nombre: string, args: Record<string, unknown>) => getConvex().mutation(agentApi[nombre] as FunctionReference<'mutation'>, args) as Promise<T>
const consulta = <T>(nombre: string, args: Record<string, unknown>) => getConvex().query(agentApi[nombre] as FunctionReference<'query'>, args) as Promise<T>

/** Reconoce las rutas de archivo; el resto sigue por el router JSON. */
export function rutaArchivoAgente(method: string, segmentos: string[]) {
  if (segmentos.length === 4 && segmentos[0] === 'sgc' && segmentos[1] === 'evidencias' && segmentos[3] === 'archivo') {
    if (method === 'POST') return { tipo: 'subir' as const, id: segmentos[2] }
    if (method === 'GET') return { tipo: 'descargar' as const, id: segmentos[2] }
  }
  return null
}

function errorAgente(error: unknown, operacion: 'guardar' | 'leer'): Response {
  const datos = error instanceof ArchivoError
    ? { codigo: error.status, mensaje: error.message }
    : datosErrorArchivo(error)
  const estructurada = datos && errorEstructuradoAgente(datos.codigo, datos.mensaje)
  if (estructurada) return Response.json(estructurada.data, { status: estructurada.status })
  if (error instanceof ArchivoError) return respuestaError(error)
  if (esTimeoutAlmacen(error)) return respuestaError(new ArchivoError(504, 'El almacén tardó demasiado en responder. Intente de nuevo.'))
  if (error instanceof GoogleDriveHttpError) return respuestaError(new ArchivoError(502, `No fue posible ${operacion} el archivo. Intente de nuevo.`))
  if (datos && [400, 410, 415].includes(datos.codigo)) {
    return respuestaError(new ArchivoError(datos.codigo, datos.mensaje))
  }
  const mensaje = error instanceof Error ? error.message : ''
  if (/API key/i.test(mensaje)) return Response.json({ error: 'unauthorized', message: mensaje }, { status: 401 })
  if (/Scope|Permisos insuficientes/i.test(mensaje)) return Response.json({ error: 'forbidden', message: 'Permisos insuficientes.' }, { status: 403 })
  if (/(?:Serie de evidencia|Ronda) no encontrada/i.test(mensaje)) return respuestaError(new ArchivoError(404, 'Evidencia o ronda no encontrada.'))
  if (/La subida no existe o ya terminó/i.test(mensaje)) return respuestaError(new ArchivoError(409, 'La subida no existe o ya terminó.'))
  if (/ArgumentValidationError|Validator|does not match/i.test(mensaje)) {
    return respuestaError(new ArchivoError(400, 'Parámetros inválidos.'))
  }
  console.error('[agent/archivos]', error)
  return respuestaError(new ArchivoError(500, 'No fue posible completar la operación con el archivo.'))
}

export async function subirEvidenciaAgente(apiKey: string, serieId: string, request: Request): Promise<Response> {
  let pendiente: string | null = null
  let driveFileId: string | null = null
  try {
    const crudo = request.headers.get('x-nombre-archivo')
    let nombre = ''
    try {
      nombre = crudo ? decodeURIComponent(crudo).trim() : ''
    } catch {
      nombre = ''
    }
    if (!nombre) throw new ArchivoError(400, 'Falta la cabecera X-Nombre-Archivo.')
    const bytes = await leerCuerpoAcotado(request, MAXIMO_CUERPO_AGENTE)
    if (bytes.byteLength === 0) throw new ArchivoError(400, 'El archivo está vacío.')
    const mimeType = inferirMimeType(nombre, request.headers.get('content-type')?.split(';')[0])
    validarFirma(mimeType, bytes)
    const base = { apiKey, servidor: servidor() }
    const creado = await mutacion<{ archivoId: string; rondaCodigo: string }>('crearArchivoEvidencia', { ...base, serieId, nombre, mimeType, tamano: bytes.byteLength })
    pendiente = creado.archivoId
    const carpeta = await carpetaArchivos(['Rondas', creado.rondaCodigo, 'SGC', 'Evidencias'])
    const subido = await subirBytesADrive({ nombre, mimeType, bytes, carpeta, archivoId: creado.archivoId })
    driveFileId = subido.fileId
    const hash = createHash('sha256').update(bytes).digest('hex')
    const evidenciaVersionId = await mutacion<string>('registrarEvidenciaArchivo', {
      ...base, serieId, archivoId: creado.archivoId, driveFileId: subido.fileId, driveFolderId: carpeta, tamano: subido.size, hash,
    })
    return Response.json({ evidenciaVersionId, archivoId: creado.archivoId, nombre, mimeType, tamano: bytes.byteLength, hash }, { status: 201 })
  } catch (error) {
    // H2 (punto 7): solo se manda a la papelera de Drive cuando Convex confirmó de forma
    // inequívoca el descarte. Si `registrarEvidenciaArchivo` ya aplicó (y se perdió la
    // respuesta), el descarte devuelve `descartado: false` y el binario vigente se conserva.
    let descarteConfirmado = false
    if (pendiente) {
      try {
        const res = await mutacion<{ descartado?: boolean; motivo?: string } | null>('descartarArchivoEvidencia', {
          apiKey,
          servidor: servidor(),
          archivoId: pendiente,
          ...(driveFileId ? { driveFileId } : {}),
        })
        descarteConfirmado = Boolean(res && res.descartado === true)
        if (!descarteConfirmado) {
          console.error('[agent/archivos] descarte no confirmado; se conserva el binario en Drive', { archivoId: pendiente, driveFileId, res })
        }
      } catch (e) {
        console.error('[agent/archivos] no se confirmó el descarte; se conserva el binario en Drive', { archivoId: pendiente, driveFileId }, e)
      }
    }
    if (descarteConfirmado && driveFileId && pendiente) {
      try {
        try {
          await trashGoogleDriveFile(driveFileId)
        } catch (e) {
          if (!(e instanceof GoogleDriveHttpError && e.status === 404)) throw e
        }
        await mutacion('confirmarPapeleraEvidencia', { apiKey, servidor: servidor(), archivoId: pendiente }).catch(() => undefined)
      } catch (e) {
        console.error('[agent/archivos] no se mandó a la papelera', driveFileId, e)
      }
    }
    return errorAgente(error, 'guardar')
  }
}

export async function descargarEvidenciaAgente(apiKey: string, evidenciaVersionId: string, request: Request): Promise<Response> {
  try {
    const acceso = await consulta<(Acceso & { archivoId: string | null }) | null>('accesoEvidencia', { apiKey, servidor: servidor(), evidenciaVersionId })
    if (!acceso) throw new ArchivoError(404, 'Archivo no encontrado.')
    return await servirAcceso(acceso.archivoId, acceso, { range: request.headers.get('range') })
  } catch (error) {
    return errorAgente(error, 'leer')
  }
}
