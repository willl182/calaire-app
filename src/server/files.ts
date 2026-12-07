import 'server-only'
import { fetchMutation, fetchQuery } from 'convex/nextjs'
import { api } from '@/convex/_generated/api'
import type { Id } from '@/convex/_generated/dataModel'
import type { FunctionArgs, FunctionReturnType } from 'convex/server'
import {
  contentDisposition,
  MULTIPLO_TROZO_DRIVE,
  TAMANO_MAXIMO_POR_DEFECTO,
  TAMANO_TROZO,
  datosErrorArchivo,
  TIPOS_PERMITIDOS_POR_DEFECTO,
  urlDescargaArchivo,
  type VisibilidadArchivo,
} from '@/lib/archivos'
import { withAuth } from '@workos-inc/authkit-nextjs'
import { createHash, randomUUID } from 'node:crypto'
import {
  createGoogleDriveFolder,
  createGoogleDriveResumableSession,
  findGoogleDriveFileByCalaireId,
  findGoogleDriveFolder,
  esTimeoutAlmacen,
  fetchCabeceras,
  getGoogleDriveResumableStatus,
  type GoogleDriveChunkResult,
  fetchGoogleDriveFileMedia,
  getGoogleDriveFileAppProperties,
  getGoogleDriveFileMetadata,
  GoogleDriveHttpError,
  googleDriveRootFolderId,
  trashGoogleDriveFile,
  uploadGoogleDriveChunk,
} from '@/server/google-drive'

// F1 (DIAG 4.6): módulo único de archivos. Drive es el almacén; Convex guarda
// metadatos y permisos. El navegador nunca habla con Drive: sube por trozos a
// `/api/archivos/subidas/<uploadId>` y descarga desde `/api/archivos/<id>`.

/** Error con estado HTTP y mensaje en español apto para mostrar al usuario. */
export class ArchivoError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly extra: Record<string, unknown> = {},
    public readonly headers?: Record<string, string>,
  ) {
    super(message)
    this.name = 'ArchivoError'
  }
}

function errorRangoInvalido(upstream: Response): ArchivoError {
  const contentRange = upstream.headers.get('content-range')
  return new ArchivoError(
    416,
    'Rango de bytes no válido.',
    {},
    contentRange ? { 'Content-Range': contentRange } : undefined,
  )
}

export type DestinoArchivo = {
  visibilidad: VisibilidadArchivo
  /** Carpeta de Drive destino ya resuelta. Tiene prioridad sobre `ruta`. */
  carpetaDriveId?: string | null
  /** Ruta bajo «Archivos de la aplicación» en la raíz (p. ej. `['R-2026-01', 'SGC', 'F-PSEA-19']`). Se crea si no existe. */
  ruta?: readonly string[]
  rondaId?: string | null
  rondaParticipanteId?: string | null
  entidadTipo?: string | null
  entidadId?: string | null
}

export type IniciarSubidaArgs = {
  nombre: string
  mimeType: string
  tamano: number
  destino: DestinoArchivo
  tiposPermitidos?: readonly string[]
  tamanoMaximo?: number
}

export type ResultadoTrozo =
  | { completo: false; recibidos: number }
  | { completo: true; archivoId: string; url: string }

function traducirErrorConvex(error: unknown): ArchivoError {
  if (error instanceof ArchivoError) return error
  const datos = datosErrorArchivo(error)
  if (datos && [400, 401, 403, 404, 409, 410, 415].includes(datos.codigo)) {
    return new ArchivoError(datos.codigo, datos.mensaje)
  }
  const message = error instanceof Error ? error.message : ''
  if (/Permisos|acceso/i.test(message)) return new ArchivoError(403, 'No tiene permiso para esta operación.')
  if (/Autenticacion/i.test(message)) return new ArchivoError(401, 'Inicie sesión para continuar.')
  if (/La subida caducó/i.test(message)) return new ArchivoError(410, 'La subida caducó; vuelva a subir el archivo.')
  if (/ya no está pendiente/i.test(message)) return new ArchivoError(409, 'La subida ya terminó o fue cancelada.')
  if (/no encontrad|Validator|does not match|ArgumentValidationError/i.test(message)) {
    return new ArchivoError(404, 'Archivo no encontrado.')
  }
  console.error('[archivos] error de Convex', error)
  return new ArchivoError(500, 'No fue posible completar la operación con el archivo.')
}

/**
 * F4 (críticos #1–#3): secreto compartido con Convex. Sin él, ninguna función de
 * `convex/archivos` responde, así que el navegador no puede llamarlas directamente.
 */
/** Secreto compartido con Convex (también lo usa la API de agentes). */
export function servidor() {
  const secreto = process.env.ARCHIVOS_SERVER_SECRET?.trim()
  if (!secreto || secreto.length < 32) {
    console.error('[archivos] falta ARCHIVOS_SERVER_SECRET (mínimo 32 caracteres) en el servidor de Next')
    throw new ArchivoError(500, 'El servicio de archivos no está configurado.')
  }
  return secreto
}

async function tokenUsuario() {
  // Sin `ensureSignedIn`: en un route handler debe responder 401, no redirigir.
  const { accessToken: token } = await withAuth()
  if (!token) throw new ArchivoError(401, 'Inicie sesión para continuar.')
  return token
}

async function convex<T>(fn: (token: string) => Promise<T>, token?: string): Promise<T> {
  const t = token ?? (await tokenUsuario())
  try {
    return await fn(t)
  } catch (error) {
    throw traducirErrorConvex(error)
  }
}

// ---------------------------------------------------------------------------
// Cachés de descarga por instancia.
// - Permiso: 30 s por (token de sesión, archivo). Un visor de PDF pide varios
//   rangos seguidos; así solo el primero consulta Convex. Solo se cachean
//   permisos del equipo. El acceso de participantes se comprueba en cada petición.
// - Vínculo binario↔registro: el `appProperties.calaireArchivoId` de Drive no
//   cambia, así que se verifica una vez por par de ids.
// ---------------------------------------------------------------------------

export type Acceso = { proveedor: 'drive' | 'convex'; driveFileId: string | null; storageUrl: string | null; nombre: string; mimeType: string; tamano: number }
const TTL_PERMISO_MS = 30_000
const MAX_ENTRADAS = 500
type CachesDescarga = { permisos: Map<string, { acceso: Acceso; expira: number }>; vinculos: Set<string> }
const CLAVE_CACHES = Symbol.for('calaire.archivos.descarga')
function cachesDescarga(): CachesDescarga {
  const g = globalThis as typeof globalThis & { [CLAVE_CACHES]?: CachesDescarga }
  g[CLAVE_CACHES] ??= { permisos: new Map(), vinculos: new Set() }
  return g[CLAVE_CACHES]
}

function clavePermiso(token: string, id: string) {
  return `${createHash('sha256').update(token).digest('base64url').slice(0, 22)}:${id}`
}

/** Solo para tests. */
export function limpiarCachesDescarga() {
  cachesDescarga().permisos.clear()
  cachesDescarga().vinculos.clear()
}

function olvidarPermisos(id: string) {
  for (const clave of cachesDescarga().permisos.keys()) if (clave.endsWith(`:${id}`)) cachesDescarga().permisos.delete(clave)
}

async function accesoConCache(id: string, token: string): Promise<{ acceso: Acceso | null; desdeCache: boolean }> {
  const { permisos } = cachesDescarga()
  const clave = clavePermiso(token, id)
  const guardado = permisos.get(clave)
  if (guardado && guardado.expira > Date.now()) return { acceso: guardado.acceso, desdeCache: true }
  const acceso = (await convex((t) => fetchQuery(api.archivos.index.accesoArchivo, { servidor: servidor(), archivoId: archivoId(id) }, { token: t }), token))
  if (acceso?.cacheable && !acceso.storageUrl) {
    // Las URL firmadas de Storage caducan: lo heredado no se cachea.
    if (permisos.size >= MAX_ENTRADAS) permisos.delete(permisos.keys().next().value!)
    permisos.set(clave, { acceso, expira: Date.now() + TTL_PERMISO_MS })
  } else {
    permisos.delete(clave)
  }
  return { acceso, desdeCache: false }
}

/**
 * El binario de Drive debe llevar `appProperties.calaireArchivoId` igual al id del
 * registro. Impide que un `driveFileId` arbitrario (confirmado llamando a Convex sin
 * pasar por Next) sirva cualquier archivo al que llegue la cuenta de servicio.
 */
async function verificarVinculo(id: string, driveFileId: string) {
  const { vinculos } = cachesDescarga()
  const clave = `${id}:${driveFileId}`
  if (vinculos.has(clave)) return true
  const props = await getGoogleDriveFileAppProperties(driveFileId)
  if (props.calaireArchivoId !== id) return false
  if (vinculos.size >= MAX_ENTRADAS * 4) vinculos.clear()
  vinculos.add(clave)
  return true
}

export const CARPETA_ARCHIVOS_APP = 'Archivos de la aplicación'
const TTL_CARPETA_MS = 5 * 60_000
const carpetasCache = new Map<string, { id: string; expira: number }>()
/** F4 (#12): una sola búsqueda/creación en vuelo por carpeta dentro de esta instancia. */
const carpetasEnCurso = new Map<string, Promise<string>>()

/**
 * Busca la carpeta y, si no existe, la crea. Tras crear vuelve a buscar: si otra
 * instancia creó una homónima a la vez, se adopta la más antigua que Drive lista.
 * Drive no ofrece creación atómica por nombre y puede quedar una carpeta homónima.
 */
async function buscarOCrearCarpeta(nombre: string, padre: string) {
  const existente = await findGoogleDriveFolder({ name: nombre, parentId: padre })
  if (existente) return existente.id
  const creada = await createGoogleDriveFolder({ name: nombre, parentId: padre })
  // Si el listado responde pero aún no refleja la carpeta (consistencia eventual de Drive),
  // se usa la recién creada: existe. Si el listado falla, se propaga el error.
  const masAntigua = await findGoogleDriveFolder({ name: nombre, parentId: padre })
  return masAntigua?.id ?? creada.id
}

function nombreCarpetaSeguro(nombre: string) {
  return nombre.replace(/[\\/]/g, '-').trim().slice(0, 120) || 'sin-nombre'
}

/** Busca o crea `raíz / Archivos de la aplicación / ...ruta` y devuelve el id de la última carpeta. */
export async function carpetaArchivos(ruta: readonly string[]): Promise<string> {
  let padre = googleDriveRootFolderId()
  for (const { nombre, clave } of clavesCarpeta(ruta)) {
    const cacheada = carpetasCache.get(clave)
    if (cacheada && cacheada.expira > Date.now()) {
      padre = cacheada.id
      continue
    }
    let enCurso = carpetasEnCurso.get(clave)
    if (!enCurso) {
      const resolucion = buscarOCrearCarpeta(nombre, padre).then((id) => {
        if (carpetasEnCurso.get(clave) === resolucion) {
          const prefijo = `${clave}/`
          if (cacheada?.id !== id) {
            for (const hija of carpetasCache.keys()) if (hija.startsWith(prefijo)) carpetasCache.delete(hija)
            for (const hija of carpetasEnCurso.keys()) if (hija.startsWith(prefijo)) carpetasEnCurso.delete(hija)
          }
          if (carpetasCache.size >= MAX_ENTRADAS) carpetasCache.delete(carpetasCache.keys().next().value!)
          carpetasCache.set(clave, { id, expira: Date.now() + TTL_CARPETA_MS })
        }
        return id
      }).finally(() => {
        if (carpetasEnCurso.get(clave) === resolucion) carpetasEnCurso.delete(clave)
      })
      carpetasEnCurso.set(clave, resolucion)
      enCurso = resolucion
    }
    padre = await enCurso
  }
  return padre
}

function clavesCarpeta(ruta: readonly string[]) {
  let clave = googleDriveRootFolderId()
  return [CARPETA_ARCHIVOS_APP, ...ruta.map(nombreCarpetaSeguro)].map((nombre) => {
    clave = `${clave}/${nombre}`
    return { nombre, clave }
  })
}

function invalidarRuta(ruta: readonly string[]) {
  for (const { clave } of clavesCarpeta(ruta)) {
    carpetasCache.delete(clave)
    carpetasEnCurso.delete(clave)
  }
}

function errorAlmacen(error: unknown, mensaje: string) {
  if (esTimeoutAlmacen(error)) return new ArchivoError(504, 'El almacén tardó demasiado en responder. Intente de nuevo.')
  return new ArchivoError(502, mensaje)
}

/** Solo para tests. */
export function limpiarCacheCarpetas() {
  carpetasCache.clear()
  carpetasEnCurso.clear()
}

async function resolverCarpeta(destino: DestinoArchivo) {
  if (destino.carpetaDriveId?.trim()) return destino.carpetaDriveId.trim()
  return destino.ruta?.length ? carpetaArchivos(destino.ruta) : googleDriveRootFolderId()
}

function archivoId(id: string) {
  return id as Id<'archivos'>
}

/** Valida y crea el registro `pendiente` y la sesión resumable. Devuelve el id de subida (nunca la URL de Drive). */
export async function iniciarSubida(args: IniciarSubidaArgs): Promise<{ uploadId: string; tamanoTrozo: number }> {
  const nombre = args.nombre.trim()
  if (!nombre || nombre.length > 200) throw new ArchivoError(400, 'El nombre del archivo no es válido.')
  const tipos = args.tiposPermitidos ?? TIPOS_PERMITIDOS_POR_DEFECTO
  if (!tipos.includes(args.mimeType)) throw new ArchivoError(415, 'Este tipo de archivo no está permitido.')
  const maximo = args.tamanoMaximo ?? TAMANO_MAXIMO_POR_DEFECTO
  if (!Number.isInteger(args.tamano) || args.tamano <= 0) throw new ArchivoError(400, 'El archivo está vacío.')
  if (args.tamano > maximo) throw new ArchivoError(413, 'El archivo supera el tamaño máximo permitido.')

  const ruta = args.destino.carpetaDriveId?.trim() ? undefined : args.destino.ruta
  let reintentoDisponible = true
  function invalidarPadreInexistente(error: unknown) {
    if (!reintentoDisponible || !ruta?.length || !(error instanceof GoogleDriveHttpError) || error.status !== 404) return false
    reintentoDisponible = false
    invalidarRuta(ruta)
    return true
  }
  async function resolver(): Promise<string> {
    try {
      return await resolverCarpeta(args.destino)
    } catch (error) {
      if (invalidarPadreInexistente(error)) return resolver()
      throw errorAlmacen(error, 'No fue posible preparar la carpeta del archivo. Intente de nuevo.')
    }
  }
  let carpeta = await resolver()
  const id = await convex((token) =>
    fetchMutation(api.archivos.index.crearArchivoPendiente, { servidor: servidor(),
      nombre,
      mimeType: args.mimeType,
      tamano: args.tamano,
      driveFolderId: carpeta,
      visibilidad: args.destino.visibilidad,
      rondaId: (args.destino.rondaId ?? null) as Id<'rondas'> | null,
      rondaParticipanteId: (args.destino.rondaParticipanteId ?? null) as Id<'rondaParticipantes'> | null,
      entidadTipo: args.destino.entidadTipo ?? null,
      entidadId: args.destino.entidadId ?? null,
    }, { token }),
  )

  const crearSesion = () => createGoogleDriveResumableSession({
    name: nombre, mimeType: args.mimeType, size: args.tamano, parentId: carpeta, appProperties: { calaireArchivoId: id },
  })
  try {
    let sesion: string
    try {
      sesion = await crearSesion()
    } catch (error) {
      if (!invalidarPadreInexistente(error)) throw error
      carpeta = await resolver()
      sesion = await crearSesion()
    }
    await convex((token) => fetchMutation(api.archivos.index.registrarSesionSubida, {
      servidor: servidor(), archivoId: id, driveSesionUrl: sesion, driveFolderId: carpeta,
    }, { token }))
  } catch (error) {
    await retirarSubida(id)
    if (error instanceof ArchivoError) throw error
    throw errorAlmacen(error, 'No fue posible preparar la subida. Intente de nuevo.')
  }
  return { uploadId: id, tamanoTrozo: TAMANO_TROZO }
}

const FIRMAS_ARCHIVO: Record<string, readonly number[]> = {
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  'image/jpeg': [0xff, 0xd8, 0xff],
  'application/vnd.ms-excel': [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': [0x50, 0x4b],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': [0x50, 0x4b],
}

export function validarFirma(mimeType: string, bytes: Uint8Array) {
  const firma = Object.hasOwn(FIRMAS_ARCHIVO, mimeType) ? FIRMAS_ARCHIVO[mimeType] : undefined
  let coincide = !firma || firma.every((byte, indice) => bytes[indice] === byte)
  if (mimeType === 'application/pdf') coincide = Buffer.from(bytes.subarray(0, 1024)).includes('%PDF-')
  if (mimeType === 'image/webp') {
    const cabecera = Buffer.from(bytes.subarray(0, 12))
    coincide = cabecera.toString('latin1', 0, 4) === 'RIFF' && cabecera.toString('latin1', 8, 12) === 'WEBP'
  }
  if (['text/csv', 'text/markdown', 'text/plain'].includes(mimeType) && bytes.includes(0)) {
    throw new ArchivoError(415, 'El archivo contiene bytes nulos. Guarde el archivo como UTF-8 e intente de nuevo.')
  }
  if (!coincide) {
    throw new ArchivoError(415, 'El contenido del archivo no coincide con el tipo declarado.')
  }
}

async function retirarSubida(id: Id<'archivos'>) {
  await convex((token) => fetchMutation(api.archivos.index.descartarSubidaPendiente, {
    servidor: servidor(), archivoId: id,
  }, { token })).catch((error) => console.error('[archivos] no se descartó la subida', id, error))
}

/** Reenvía un trozo a la sesión resumable. Si es el último, confirma el archivo. */
export async function subirTrozo(uploadId: string, args: { inicio: number; cuerpo: Uint8Array; reintento?: boolean }): Promise<ResultadoTrozo> {
  const id = archivoId(uploadId)
  const sesion = await convex((token) => fetchQuery(api.archivos.index.sesionSubida, { servidor: servidor(), archivoId: id }, { token }))
  if (!sesion) throw new ArchivoError(404, 'La subida no existe o ya terminó.')
  const largo = args.cuerpo.byteLength
  const fin = args.inicio + largo
  const completo = { completo: true, archivoId: uploadId, url: urlDescarga(uploadId) } as const
  if (sesion.completo) {
    if (fin === sesion.tamano) return completo
    throw new ArchivoError(409, 'La subida ya terminó.', { recibidos: sesion.tamano })
  }
  if (!Number.isSafeInteger(args.inicio) || args.inicio < 0 || fin > sesion.tamano) {
    throw new ArchivoError(400, 'El trozo excede el tamaño declarado del archivo.')
  }
  if (largo === 0 || largo > TAMANO_TROZO) throw new ArchivoError(413, 'El trozo de la subida no tiene un tamaño válido.')
  if (fin < sesion.tamano && largo % MULTIPLO_TROZO_DRIVE !== 0) {
    throw new ArchivoError(400, 'El trozo de la subida no tiene un tamaño válido.')
  }

  const consultarEstado = () => getGoogleDriveResumableStatus(sesion.driveSesionUrl, sesion.tamano)
  let resultado: GoogleDriveChunkResult | undefined
  try {
    const coincide = args.inicio === sesion.bytesRecibidos
    if (!coincide || args.reintento) resultado = await consultarEstado()
    if (!resultado || (coincide && !resultado.complete && resultado.received === args.inicio)) {
      if (args.inicio === 0) {
        try {
          validarFirma(sesion.mimeType, args.cuerpo)
        } catch (error) {
          await retirarSubida(id)
          throw error
        }
      }
      try {
        resultado = await uploadGoogleDriveChunk({ sessionUrl: sesion.driveSesionUrl, chunk: args.cuerpo, start: args.inicio, total: sesion.tamano })
      } catch (error) {
        // Un error de red o de desplazamiento puede ocurrir después de que Drive acepte bytes.
        if (error instanceof GoogleDriveHttpError && ![200, 201, 400, 409, 416, 429].includes(error.status) && error.status < 500) throw error
        resultado = await consultarEstado()
        if (!resultado.complete && resultado.received === args.inicio) throw error
      }
    }
  } catch (error) {
    if (error instanceof GoogleDriveHttpError && (error.status === 404 || error.status === 410)) {
      // Una sesión finalizada puede haber desaparecido antes de confirmar en Convex.
      let existente: Awaited<ReturnType<typeof findGoogleDriveFileByCalaireId>>
      try {
        existente = await findGoogleDriveFileByCalaireId(uploadId)
      } catch (errorBusqueda) {
        throw errorAlmacen(errorBusqueda, 'No fue posible comprobar si la subida terminó. Intente de nuevo.')
      }
      if (existente && existente.size === sesion.tamano) {
        await confirmarSubida(uploadId, { driveFileId: existente.id, tamano: existente.size })
        return completo
      }
      await retirarSubida(id)
      throw new ArchivoError(410, 'La sesión de subida caducó. Seleccione el archivo de nuevo.')
    }
    if (error instanceof ArchivoError) throw error
    throw errorAlmacen(error, 'No fue posible guardar el archivo. Intente de nuevo.')
  }
  if (resultado.complete) {
    await confirmarSubida(uploadId, { driveFileId: resultado.fileId, tamano: resultado.size })
    return completo
  }
  const recibidos = resultado.received
  validarProgresoDrive(recibidos, sesion.bytesRecibidos, sesion.tamano)
  if (recibidos > sesion.bytesRecibidos) {
    await convex((token) => fetchMutation(api.archivos.index.avanzarSubida, { servidor: servidor(), archivoId: id, bytesRecibidos: recibidos }, { token }))
  }
  if (args.inicio !== sesion.bytesRecibidos) {
    throw new ArchivoError(409, 'El trozo no corresponde al progreso de la subida.', { recibidos })
  }
  if (recibidos === args.inicio) throw new ArchivoError(502, 'Google Drive no confirmó el trozo. Intente de nuevo.')
  return { completo: false, recibidos }
}

/** Marca el archivo como `activo` con su id de Drive y tamaño final. */
export async function confirmarSubida(uploadId: string, args: { driveFileId: string; tamano: number }) {
  await convex((token) =>
    fetchMutation(api.archivos.index.confirmarArchivo, { servidor: servidor(), archivoId: archivoId(uploadId), driveFileId: args.driveFileId, tamano: args.tamano }, { token }),
  )
}

/** URL propia de descarga (nunca un enlace de Drive). */
export function urlDescarga(id: string) {
  return urlDescargaArchivo(id)
}

/**
 * Marca `retirado` y manda el binario a la papelera de Drive (no lo borra).
 * `soloSinVincular`: solo si es propio y no está asociado a ningún registro (descarte desde la UI).
 */
export async function retirar(id: string, opciones: { soloSinVincular?: boolean } = {}) {
  olvidarPermisos(id)
  const token = await tokenUsuario()
  const resultado = await convex(
    (t) => fetchMutation(api.archivos.index.retirarArchivo, { servidor: servidor(), archivoId: archivoId(id), soloSinVincular: opciones.soloSinVincular }, { token: t }),
    token,
  )
  if (resultado.proveedor === 'drive' && resultado.driveFileId) {
    try {
      try {
        await trashGoogleDriveFile(resultado.driveFileId)
      } catch (error) {
        // 404 en Drive significa que el binario ya no existe: se da por resuelto.
        if (!(error instanceof GoogleDriveHttpError && error.status === 404)) throw error
      }
      await convex(
        (t) => fetchMutation(api.archivos.index.confirmarPapeleraArchivo, { servidor: servidor(), archivoId: archivoId(id), soloSinVincular: opciones.soloSinVincular }, { token: t }),
        token,
      ).catch((e) => console.error('[archivos] no se marcó la papelera como completada', id, e))
    } catch (error) {
      // El registro ya no es descargable y queda con `papeleraPendiente: true` para
      // reintento manual o mediante el cron `procesarPapeleraPendiente`.
      const detalle = error instanceof Error ? error.message : 'Error al enviar a la papelera de Drive.'
      await convex(
        (t) => fetchMutation(api.archivos.index.registrarErrorPapeleraArchivo, { servidor: servidor(), archivoId: archivoId(id), error: detalle, soloSinVincular: opciones.soloSinVincular }, { token: t }),
        token,
      ).catch(() => undefined)
      console.error('[archivos] no se pudo mandar a la papelera', resultado.driveFileId, error)
      throw new ArchivoError(esTimeoutAlmacen(error) ? 504 : 502, 'El archivo se retiró de la aplicación, pero no se pudo mover a la papelera de Drive.')
    }
  }
}

/**
 * Respuesta en streaming con el contenido, tras comprobar el permiso en Convex.
 * F4.1: una sola ida a Convex (cacheada 30 s para ráfagas de `Range`), token de Drive
 * cacheado, verificación del vínculo antes de descargar y cuerpo reenviado
 * sin leerlo en memoria. `Server-Timing` informa dónde se va el tiempo.
 */
export async function abrirDescarga(id: string, options: { range?: string | null } = {}): Promise<Response> {
  const t0 = performance.now()
  const token = await tokenUsuario()
  const { acceso, desdeCache } = await accesoConCache(id, token)
  if (!acceso) throw new ArchivoError(404, 'Archivo no encontrado.')
  return servirAcceso(id, acceso, { ...options, permisoMs: performance.now() - t0, permisoDesde: desdeCache ? 'cache' : 'convex' })
}

/**
 * Sirve el binario de un acceso ya autorizado (usuario de la app o API de agentes).
 * `id` es el id del registro `archivos` que debe coincidir con `appProperties` en Drive.
 */
export async function servirAcceso(
  id: string | null,
  acceso: Acceso,
  options: { range?: string | null; permisoMs?: number; permisoDesde?: string } = {},
): Promise<Response> {
  const tInicio = performance.now()
  let upstream: Response
  try {
    if (acceso.proveedor === 'drive' && acceso.driveFileId && id) {
      if (!(await verificarVinculo(id, acceso.driveFileId))) {
        console.error('[archivos] el binario de Drive no corresponde al registro', id)
        throw new ArchivoError(404, 'Archivo no encontrado.')
      }
      upstream = await fetchGoogleDriveFileMedia(acceso.driveFileId, { range: options.range })
    } else if (acceso.storageUrl) {
      upstream = await fetchCabeceras(acceso.storageUrl, { headers: options.range ? { Range: options.range } : {} })
    } else {
      throw new ArchivoError(404, 'Archivo no encontrado.')
    }
  } catch (error) {
    if (error instanceof ArchivoError) throw error
    console.error('[archivos] error al leer el almacén', error)
    throw errorAlmacen(error, 'No fue posible leer el archivo. Intente de nuevo.')
  }
  const almacenMs = performance.now() - tInicio
  if (upstream.status === 416) throw errorRangoInvalido(upstream)
  if (!upstream.ok || !upstream.body) {
    console.error('[archivos] el almacén respondió', upstream.status)
    throw new ArchivoError(502, 'No fue posible leer el archivo. Intente de nuevo.')
  }

  const headers = new Headers({
    'Content-Type': acceso.mimeType,
    'Content-Disposition': contentDisposition(acceso.nombre),
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Server-Timing': `permiso;dur=${(options.permisoMs ?? 0).toFixed(0)};desc="${options.permisoDesde ?? 'convex'}", almacen;dur=${almacenMs.toFixed(0)};desc="${acceso.proveedor}"`,
  })
  return respuestaEnStreaming(upstream, headers)
}

/**
 * F4 (punto 2): metadatos confiables de un archivo recién subido por el usuario actual
 * (los registra Convex, no el formulario). Nunca devuelve ids de Drive ni URLs.
 */
export async function infoArchivoSubido(id: string): Promise<{ archivoId: string; nombre: string; mimeType: string; tamano: number }> {
  if (!/^[a-z0-9]{10,64}$/i.test(id)) throw new ArchivoError(400, 'Suba el archivo antes de continuar.')
  const token = await tokenUsuario()
  const { acceso } = await accesoConCache(id, token)
  if (!acceso) {
    const estado = await convex(
      (t) => fetchQuery(api.archivos.index.estadoArchivoSubido, { servidor: servidor(), archivoId: archivoId(id) }, { token: t }),
      token,
    ).catch(() => null)
    if (estado?.caducado) {
      throw new ArchivoError(410, 'La subida caducó; vuelva a subir el archivo.')
    }
    throw new ArchivoError(404, 'El archivo subido no está disponible. Súbalo de nuevo.')
  }
  return { archivoId: id, nombre: acceso.nombre, mimeType: acceso.mimeType, tamano: acceso.tamano }
}

/** Variante para server actions: nunca lanza; devuelve `{ error }` con mensaje en español. */
export async function iniciarSubidaSegura(args: IniciarSubidaArgs): Promise<{ uploadId: string; tamanoTrozo: number } | { error: string }> {
  try {
    return await iniciarSubida(args)
  } catch (error) {
    const e = traducirErrorConvex(error)
    return { error: e.message }
  }
}

/**
 * Subida desde el servidor (archivos generados o recibidos en una server action):
 * misma validación y misma sesión resumable, troceada aquí. Devuelve el id del archivo activo.
 */
export async function subirArchivoServidor(args: Omit<IniciarSubidaArgs, 'tamano'> & { contenido: Uint8Array | ArrayBuffer | Blob }) {
  const bytes =
    args.contenido instanceof Uint8Array
      ? args.contenido
      : new Uint8Array(args.contenido instanceof Blob ? await args.contenido.arrayBuffer() : args.contenido)
  if (bytes.byteLength) validarFirma(args.mimeType, bytes)
  const { uploadId } = await iniciarSubida({ ...args, tamano: bytes.byteLength })
  try {
    let inicio = 0
    // F4 (#9): `subirTrozo` exige avance estricto; además, tope de vueltas.
    for (let vuelta = 0; vuelta < maximoVueltas(bytes.byteLength); vuelta += 1) {
      const cuerpo = bytes.subarray(inicio, Math.min(inicio + TAMANO_TROZO, bytes.byteLength))
      const r = await subirTrozo(uploadId, { inicio, cuerpo })
      if (r.completo) return { archivoId: r.archivoId, url: r.url, nombre: args.nombre.trim(), mimeType: args.mimeType, tamano: bytes.byteLength }
      inicio = r.recibidos
    }
    throw new ArchivoError(502, 'La subida no avanzó. Intente de nuevo.')
  } catch (error) {
    await retirarSubida(archivoId(uploadId))
    throw error
  }
}

/** Tope de vueltas de un bucle de subida: el doble de trozos necesarios, más margen. */
function maximoVueltas(tamano: number) {
  return Math.ceil(tamano / TAMANO_TROZO) * 2 + 4
}

/** Lee el contenido completo de un archivo (con permiso del usuario actual). Para exportaciones del servidor. */
export async function leerArchivo(id: string): Promise<Uint8Array> {
  const respuesta = await abrirDescarga(id)
  return new Uint8Array(await respuesta.arrayBuffer())
}

/** Lee bytes desde una URL de archivo de la app (`/api/archivos/<id>`) o desde una URL firmada heredada. */
export async function leerContenidoDeUrl(url: string): Promise<Uint8Array> {
  const propio = url.match(/^\/api\/archivos\/([^/?#]+)/)
  if (propio) return leerArchivo(decodeURIComponent(propio[1]))
  try {
    return await leerBinarioHeredado(url)
  } catch (error) {
    throw errorAlmacen(error, 'No fue posible leer el archivo. Intente de nuevo.')
  }
}

/**
 * Respuesta de descarga a partir de la URL que devuelve un dominio: archivo propio
 * (`/api/archivos/<id>`, con permiso de Convex) o URL firmada heredada de Convex Storage.
 * Reenvía `Range` en ambos casos (el visor de PDF del navegador lo usa).
 */
export async function respuestaDesdeUrl(
  url: string,
  heredado: { nombre: string; mimeType: string },
  options: { range?: string | null } = {},
): Promise<Response> {
  const propio = url.match(/^\/api\/archivos\/([^/?#]+)/)
  if (propio) return abrirDescarga(decodeURIComponent(propio[1]), options)
  let upstream: Response
  try {
    upstream = await fetchCabeceras(url, { headers: options.range ? { Range: options.range } : {} })
  } catch (error) {
    console.error('[archivos] error al leer el almacén heredado', error)
    throw errorAlmacen(error, 'No fue posible leer el archivo. Intente de nuevo.')
  }
  if (upstream.status === 404) throw new ArchivoError(404, 'Archivo no encontrado.')
  if (upstream.status === 416) throw errorRangoInvalido(upstream)
  if (!upstream.ok || !upstream.body) throw new ArchivoError(502, 'No fue posible leer el archivo. Intente de nuevo.')
  const headers = new Headers({
    'Content-Type': heredado.mimeType,
    'Content-Disposition': contentDisposition(heredado.nombre),
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  return respuestaEnStreaming(upstream, headers)
}

function respuestaEnStreaming(upstream: Response, headers: Headers) {
  for (const nombre of ['content-length', 'content-range']) {
    const valor = upstream.headers.get(nombre)
    if (valor) headers.set(nombre, valor)
  }
  if (upstream.headers.get('accept-ranges')?.toLowerCase() === 'bytes') headers.set('Accept-Ranges', 'bytes')
  return new Response(upstream.body, { status: upstream.status === 206 ? 206 : 200, headers })
}

type ReferenciaDescarga = { archivoId: string | null; storageUrl: string | null; nombre: string; mimeType: string }

export function consultarDescarga<T>(consulta: (token: string, secreto: string) => Promise<T>) {
  return convex((token) => consulta(token, servidor()))
}

export function responderDescarga(
  referencia: ReferenciaDescarga | null,
  request: Request,
) {
  const url = referencia?.archivoId ? urlDescarga(referencia.archivoId) : referencia?.storageUrl
  if (!url || !referencia) throw new ArchivoError(404, 'Archivo no encontrado.')
  return respuestaDesdeUrl(url, referencia, { range: request.headers.get('range') })
}

function validarProgresoDrive(recibidos: number, minimo: number, total: number) {
  if (!Number.isSafeInteger(recibidos) || recibidos < minimo || recibidos >= total) {
    throw new ArchivoError(502, 'Google Drive devolvió un progreso de subida inválido.')
  }
}

/** Sube bytes ya validados a una sesión resumable propia, ligados a su registro `archivos`. */
export async function subirBytesADrive(args: { nombre: string; mimeType: string; bytes: Uint8Array; carpeta: string; archivoId: string }) {
  if (args.bytes.byteLength === 0) throw new ArchivoError(400, 'El archivo está vacío.')
  const sesion = await createGoogleDriveResumableSession({
    name: args.nombre, mimeType: args.mimeType, size: args.bytes.byteLength, parentId: args.carpeta, appProperties: { calaireArchivoId: args.archivoId },
  })
  let inicio = 0
  for (let vuelta = 0; vuelta < maximoVueltas(args.bytes.byteLength); vuelta += 1) {
    const chunk = args.bytes.subarray(inicio, Math.min(inicio + TAMANO_TROZO, args.bytes.byteLength))
    const r = await uploadGoogleDriveChunk({ sessionUrl: sesion, chunk, start: inicio, total: args.bytes.byteLength })
    if (r.complete) return r
    // F4 (#9): exige avance estricto (un 308 sin `Range` no debe reiniciar desde 0 sin fin).
    validarProgresoDrive(r.received, inicio, args.bytes.byteLength)
    if (r.received === inicio) throw new ArchivoError(502, 'Google Drive no confirmó el avance de la subida.')
    inicio = r.received
  }
  throw new ArchivoError(502, 'La subida no avanzó. Intente de nuevo.')
}

/** Tope de bytes acumulados en memoria por petición de fase 2 (200 MiB). */
export const MAX_BYTES_LOTE_MIGRACION = 200 * 1024 * 1024
const PLAZO_BINARIO_MIGRACION_MS = 120_000

async function leerBinarioHeredado(url: string) {
  // La copia y la reverificación leen hasta 200 MiB completos, incluidas las cabeceras.
  const respuesta = await fetch(url, { signal: AbortSignal.timeout(PLAZO_BINARIO_MIGRACION_MS) })
  if (!respuesta.ok) throw new ArchivoError(502, `Convex Storage respondió ${respuesta.status}.`)
  return new Uint8Array(await respuesta.arrayBuffer())
}


type BucketEntidad = { pendientes: number; bytes: number; sinBinario: number }

function construirPorEntidad(
  pendientes: ReadonlyArray<{ entidadTipo: string | null; tamano: number }>,
  sinBinario: ReadonlyArray<{ entidadTipo: string | null }>,
): Record<string, BucketEntidad> {
  const porEntidad: Record<string, BucketEntidad> = {}
  for (const item of pendientes) {
    const clave = item.entidadTipo ?? 'sin_entidad'
    const bucket = porEntidad[clave] ?? { pendientes: 0, bytes: 0, sinBinario: 0 }
    bucket.pendientes += 1
    bucket.bytes += item.tamano
    porEntidad[clave] = bucket
  }
  for (const item of sinBinario) {
    const clave = item.entidadTipo ?? 'sin_entidad'
    const bucket = porEntidad[clave] ?? { pendientes: 0, bytes: 0, sinBinario: 0 }
    bucket.sinBinario += 1
    porEntidad[clave] = bucket
  }
  return porEntidad
}

type PendienteCopia = {
  archivoId: Id<'archivos'>
  nombre: string
  mimeType: string
  tamano: number
  rondaId: Id<'rondas'> | null
  rondaCodigo: string | null
  entidadTipo: string | null
  storageUrl: string | null
  superaLimiteTamano?: boolean
}

type SinBinarioCopia = {
  archivoId: Id<'archivos'>
  nombre: string
  entidadTipo: string | null
}

/**
 * Consume páginas de `heredadosPendientesDeCopia` (`.paginate()` en Convex, I1) aplicando
 * el corte por bytes acumulados en Next sin saltar ningún elemento ni inventar cursores.
 */
async function recolectarLoteFase2(args: {
  cursorInicial: string | null
  limiteItems: number
  limiteBytes: number
}) {
  const pendientes: PendienteCopia[] = []
  const sinBinario: SinBinarioCopia[] = []
  let revisados = 0
  let bytesAcumulados = 0
  let superaLimiteTamano = 0
  let detenidoPorBytes = false
  let cursorActual: string | null = args.cursorInicial
  let terminado = false

  const consumirPaginaUnoAUno = async () => {
    while (pendientes.length + sinBinario.length < args.limiteItems) {
      const pagina = await convex((token) =>
        fetchQuery(
          api.archivos.index.heredadosPendientesDeCopia,
          { servidor: servidor(), limite: 1, cursor: cursorActual },
          { token },
        ),
      )
      const itemsPagina = pagina.pendientes ?? []
      const sinBinPagina = pagina.sinBinario ?? []

      if (itemsPagina.length === 1) {
        const item = itemsPagina[0]!
        if (
          item.tamano > 0 &&
          item.tamano <= args.limiteBytes &&
          bytesAcumulados > 0 &&
          bytesAcumulados + item.tamano > args.limiteBytes
        ) {
          detenidoPorBytes = true
          terminado = false
          return
        }
        if (item.tamano > MAX_BYTES_LOTE_MIGRACION || item.superaLimiteTamano) {
          superaLimiteTamano += 1
        }
        if (item.tamano > 0 && item.tamano <= args.limiteBytes) {
          bytesAcumulados += item.tamano
        }
        pendientes.push(item)
      }
      for (const sb of sinBinPagina) sinBinario.push(sb)
      revisados += pagina.revisados ?? itemsPagina.length + sinBinPagina.length

      const siguienteCursor: string | null = pagina.cursor ?? null
      const fin = pagina.terminado === true || siguienteCursor === null
      if (fin) {
        cursorActual = null
        terminado = true
        return
      }
      if (siguienteCursor === cursorActual) {
        cursorActual = null
        terminado = true
        return
      }
      cursorActual = siguienteCursor
    }
  }

  while (pendientes.length + sinBinario.length < args.limiteItems) {
    const restantes = args.limiteItems - (pendientes.length + sinBinario.length)
    const pagina = await convex((token) =>
      fetchQuery(
        api.archivos.index.heredadosPendientesDeCopia,
        { servidor: servidor(), limite: Math.min(restantes, 20), cursor: cursorActual },
        { token },
      ),
    )
    const itemsPagina = pagina.pendientes ?? []
    const sinBinPagina = pagina.sinBinario ?? []
    const bytesPagina = itemsPagina
      .filter((p) => p.tamano > 0 && p.tamano <= args.limiteBytes)
      .reduce((acc, p) => acc + p.tamano, 0)

    const excedeTope = bytesAcumulados + bytesPagina > args.limiteBytes
    if (excedeTope && (itemsPagina.length > 1 || bytesAcumulados > 0)) {
      if (itemsPagina.length === 1 && bytesAcumulados > 0) {
        detenidoPorBytes = true
        terminado = false
        break
      }
      await consumirPaginaUnoAUno()
      break
    }

    for (const item of itemsPagina) {
      if (item.tamano > MAX_BYTES_LOTE_MIGRACION || item.superaLimiteTamano) {
        superaLimiteTamano += 1
      }
      if (item.tamano > 0 && item.tamano <= args.limiteBytes) {
        bytesAcumulados += item.tamano
      }
      pendientes.push(item)
    }
    for (const sb of sinBinPagina) sinBinario.push(sb)
    revisados += pagina.revisados ?? itemsPagina.length + sinBinPagina.length

    const siguienteCursor: string | null = pagina.cursor ?? null
    const fin = pagina.terminado === true || siguienteCursor === null
    if (fin) {
      cursorActual = null
      terminado = true
      break
    }
    if (siguienteCursor === cursorActual) {
      cursorActual = null
      terminado = true
      break
    }
    cursorActual = siguienteCursor
  }

  return {
    pendientes,
    sinBinario,
    revisados,
    bytesAcumulados,
    superaLimiteTamano,
    detenidoPorBytes,
    cursor: terminado ? null : cursorActual,
    terminado,
  }
}

/**
 * Fase 2 de la migración: copia a Drive los archivos heredados ya enlazados
 * (`proveedor: 'convex'`) y cambia su proveedor. `dryRun = true` por defecto: solo inventaría.
 * Conserva el `storageId` (el borrado es explícito en fase 3). Solo administración.
 * Reclama cada copia antes de subir, verifica MD5/SHA-256 contra Drive (con fallback `files.get`,
 * I2), relee Convex antes de mandar a la papelera si `marcarCopiadoADrive` falla (B2),
 * usa rutas legibles por código de ronda y limita bytes acumulados con cursores exactos (I1).
 */
export async function copiarHeredadosADrive(
  opciones: { dryRun?: boolean; limite?: number; cursor?: string | null; maxBytes?: number } = {},
) {
  const { dryRun = true, limite = 20, cursor = null, maxBytes = MAX_BYTES_LOTE_MIGRACION } = opciones
  const limiteItems = Math.min(Math.max(Math.trunc(limite), 1), 100)
  const limiteBytes =
    typeof maxBytes === 'number' && Number.isFinite(maxBytes) && maxBytes > 0
      ? Math.min(Math.trunc(maxBytes), MAX_BYTES_LOTE_MIGRACION)
      : MAX_BYTES_LOTE_MIGRACION

  const lote = await recolectarLoteFase2({ cursorInicial: cursor, limiteItems, limiteBytes })
  const sinBinarioBase = [...lote.sinBinario]

  if (dryRun) {
    const pendientes = []
    for (const p of lote.pendientes) {
      if (!p.storageUrl) {
        sinBinarioBase.push({ archivoId: p.archivoId, nombre: p.nombre, entidadTipo: p.entidadTipo })
        continue
      }
      pendientes.push({
        archivoId: p.archivoId,
        nombre: p.nombre,
        mimeType: p.mimeType,
        tamano: p.tamano,
        rondaId: p.rondaId,
        rondaCodigo: p.rondaCodigo ?? null,
        entidadTipo: p.entidadTipo,
      })
    }
    const porEntidad = construirPorEntidad(pendientes, sinBinarioBase)
    const bytes = pendientes.reduce((t, p) => t + p.tamano, 0)
    return {
      fase: 2 as const,
      dryRun: true,
      revisados: lote.revisados,
      cursor: lote.cursor,
      terminado: lote.terminado,
      detenidoPorBytes: lote.detenidoPorBytes,
      pendientes,
      sinBinario: sinBinarioBase,
      copiados: [] as string[],
      omitidos: [] as string[],
      fallidos: [] as Array<{ archivoId: string; error: string; driveFileId?: string }>,
      reconciliar: [] as Array<{ archivoId: string; driveFileId: string; motivo: string }>,
      fueraDeAlcance: {
        superaLimiteTamano: lote.superaLimiteTamano,
      },
      resumen: {
        pendientes: pendientes.length,
        bytes,
        sinBinario: sinBinarioBase.length,
        superaLimiteTamano: lote.superaLimiteTamano,
        copiados: 0,
        omitidos: 0,
        fallidos: 0,
        reconciliar: 0,
        porEntidad,
      },
    }
  }

  const ejecucionId = randomUUID()
  const copiados: string[] = []
  const omitidos: string[] = []
  const fallidos: Array<{ archivoId: string; error: string; driveFileId?: string }> = []
  const reconciliar: Array<{ archivoId: string; driveFileId: string; motivo: string }> = []
  let bytesProcesados = 0
  const porEntidad = construirPorEntidad(lote.pendientes, sinBinarioBase)

  for (const archivo of lote.pendientes) {
    if (archivo.tamano <= 0) {
      fallidos.push({ archivoId: archivo.archivoId, error: 'Archivo vacío: no se copia.' })
      continue
    }
    if (archivo.tamano > limiteBytes) {
      fallidos.push({
        archivoId: archivo.archivoId,
        error: `El archivo supera el límite de memoria por lote (${limiteBytes} bytes).`,
      })
      continue
    }

    const reclamo = await convex((token) =>
      fetchMutation(
        api.archivos.index.reclamarCopiaADrive,
        { servidor: servidor(), archivoId: archivo.archivoId, ejecucionId },
        { token },
      ),
    )
    if (!reclamo?.reclamado) {
      omitidos.push(archivo.archivoId)
      continue
    }

    let subidoFileId: string | null = null
    let intentoConfirmar = false
    try {
      if (!archivo.storageUrl) throw new Error('Sin URL de Convex Storage.')
      const bytes = await leerBinarioHeredado(archivo.storageUrl)
      if (bytes.byteLength !== archivo.tamano) throw new Error('El tamaño descargado no coincide.')
      bytesProcesados += bytes.byteLength

      const md5Local = createHash('md5').update(bytes).digest('hex')
      const sha256Local = createHash('sha256').update(bytes).digest('hex')

      const rutaCarpeta = archivo.rondaId
        ? ['Migrados', 'Rondas', archivo.rondaCodigo ?? archivo.rondaId, archivo.entidadTipo ?? 'otros']
        : ['Migrados', 'Transversal', archivo.entidadTipo ?? 'otros']
      const carpeta = await carpetaArchivos(rutaCarpeta)
      const subido = await subirBytesADrive({
        nombre: archivo.nombre,
        mimeType: archivo.mimeType,
        bytes,
        carpeta,
        archivoId: archivo.archivoId,
      })
      subidoFileId = subido.fileId

      // I2: si la respuesta resumable no incluye checksums, consultar files.get antes de rechazar.
      let md5Drive = subido.md5Checksum ?? null
      let sha256Drive = subido.sha256Checksum ?? null
      let sizeDrive = subido.size
      if (!sha256Drive && !md5Drive) {
        const metaDrive = await getGoogleDriveFileMetadata(subido.fileId)
        if (metaDrive && !metaDrive.trashed) {
          md5Drive = metaDrive.md5Checksum
          sha256Drive = metaDrive.sha256Checksum
          if (metaDrive.size !== null) sizeDrive = metaDrive.size
        }
      }

      if (!sha256Drive && !md5Drive) {
        throw new Error('Google Drive no devolvió resumen de integridad (MD5/SHA-256) ni en la subida ni al consultar metadatos.')
      }
      if (sizeDrive !== archivo.tamano) {
        throw new Error('El tamaño confirmado por Google Drive no coincide con el original.')
      }
      if (sha256Drive && sha256Drive.toLowerCase() !== sha256Local) {
        throw new Error('El resumen SHA-256 en Drive no coincide con el original.')
      }
      if (md5Drive && md5Drive.toLowerCase() !== md5Local) {
        throw new Error('El resumen MD5 en Drive no coincide con el original.')
      }

      intentoConfirmar = true
      await convex((token) =>
        fetchMutation(
          api.archivos.index.marcarCopiadoADrive,
          {
            servidor: servidor(),
            archivoId: archivo.archivoId,
            driveFileId: subido.fileId,
            driveFolderId: carpeta,
            tamano: sizeDrive,
            ejecucionId,
            md5: md5Local,
            sha256: sha256Local,
          },
          { token },
        ),
      )
      copiados.push(archivo.archivoId)
    } catch (error) {
      if (subidoFileId && intentoConfirmar) {
        // B2: si marcarCopiadoADrive pudo haberse aplicado antes de perderse la respuesta,
        // releer Convex antes de mandar el binario a la papelera de Drive.
        let estadoActual: { estado: string; proveedor: string; driveFileId: string | null } | null = null
        let errorRelectura: unknown = null
        try {
          estadoActual = await convex((token) =>
            fetchQuery(
              api.archivos.index.estadoArchivoMigracion,
              { servidor: servidor(), archivoId: archivo.archivoId },
              { token },
            ),
          )
        } catch (e) {
          errorRelectura = e
        }

        if (
          !errorRelectura &&
          estadoActual?.estado === 'activo' &&
          estadoActual.proveedor === 'drive' &&
          estadoActual.driveFileId === subidoFileId
        ) {
          copiados.push(archivo.archivoId)
          continue
        }

        if (errorRelectura || estadoActual?.proveedor !== 'convex') {
          const motivo = errorRelectura
            ? 'No se pudo releer el estado en Convex.'
            : `Estado incierto en Convex (${estadoActual ? `${estadoActual.proveedor}/${estadoActual.estado}` : 'inexistente'}).`
          reconciliar.push({ archivoId: archivo.archivoId, driveFileId: subidoFileId, motivo })
          fallidos.push({ archivoId: archivo.archivoId, driveFileId: subidoFileId, error: motivo })
          continue
        }
      }

      // Revoca el derecho a confirmar antes de tocar Drive: una mutación en tránsito puede llegar tarde.
      const liberado = await convex((token) =>
        fetchMutation(
          api.archivos.index.liberarReclamoCopia,
          { servidor: servidor(), archivoId: archivo.archivoId, ejecucionId },
          { token },
        ),
      ).catch(() => false)
      if (subidoFileId) {
        if (!liberado) {
          const motivo = 'No se pudo confirmar la liberación del reclamo de copia.'
          reconciliar.push({ archivoId: archivo.archivoId, driveFileId: subidoFileId, motivo })
          fallidos.push({ archivoId: archivo.archivoId, driveFileId: subidoFileId, error: motivo })
          continue
        }
        try {
          await trashGoogleDriveFile(subidoFileId)
        } catch (e) {
          console.error('[archivos] no se pudo mandar copia fallida a la papelera de Drive', e)
          reconciliar.push({ archivoId: archivo.archivoId, driveFileId: subidoFileId, motivo: 'No se pudo enviar la copia a la papelera.' })
        }
      }
      fallidos.push({
        archivoId: archivo.archivoId,
        error: error instanceof Error ? error.message.replace(/https?:\/\/[^\s]+/gi, '[URL omitida]') : 'Error desconocido.',
      })
    }
  }

  return {
    fase: 2 as const,
    dryRun: false,
    revisados: lote.revisados,
    cursor: lote.cursor,
    terminado: lote.terminado,
    detenidoPorBytes: lote.detenidoPorBytes,
    pendientes: [],
    sinBinario: sinBinarioBase,
    copiados,
    omitidos,
    fallidos,
    reconciliar,
    fueraDeAlcance: {
      superaLimiteTamano: lote.superaLimiteTamano,
    },
    resumen: {
      pendientes: lote.pendientes.length,
      bytes: bytesProcesados,
      sinBinario: sinBinarioBase.length,
      superaLimiteTamano: lote.superaLimiteTamano,
      copiados: copiados.length,
      omitidos: omitidos.length,
      fallidos: fallidos.length,
      reconciliar: reconciliar.length,
      porEntidad,
    },
  }
}

export type MotivoRechazoDrive =
  | 'en_papelera'
  | 'no_existe'
  | 'resumen_distinto'
  | 'tamano_distinto'
  | 'sin_vinculo'
  | 'error_drive'

function verificarResumenesDrive(
  esperado: { md5: string | null; sha256: string | null },
  driveMeta: { md5Checksum: string | null; sha256Checksum: string | null },
): boolean {
  const mEsp = esperado.md5?.toLowerCase() ?? null
  const sEsp = esperado.sha256?.toLowerCase() ?? null
  const mDrv = driveMeta.md5Checksum?.toLowerCase() ?? null
  const sDrv = driveMeta.sha256Checksum?.toLowerCase() ?? null
  const cmpMd5 = mEsp !== null && mDrv !== null ? mEsp === mDrv : null
  const cmpSha256 = sEsp !== null && sDrv !== null ? sEsp === sDrv : null
  if (cmpMd5 === false || cmpSha256 === false) return false
  return cmpMd5 === true || cmpSha256 === true
}

/**
 * Fase 3 de la migración: borrado verificado en dos pasos de binarios originales
 * en `_storage`.
 * 1) Consulta candidatos elegibles en Convex (`candidatosDepuracionStorage`).
 * 2) Verifica CADA candidato en Google Drive (`files.get`: no en papelera, tamaño, resumen y
 *    `appProperties.calaireArchivoId === archivoId`), tanto en modo seco como en modo real.
 * 3) Solo en modo real (`dryRun: false`) envía los verificados con su comprobante a
 *    `depurarStorageMigrado`, que revalida todas las condiciones antes de `ctx.storage.delete`.
 *
 * Con `reverificarSinResumen: true` (M3), NO borra nada: contrasta copias pre-Hito-4 contra
 * `_storage` y Drive y (si `dryRun: false`) registra sus resúmenes para habilitar fase 3 futura.
 */
export async function depurarStorageHeredado(
  opciones: {
    dryRun?: boolean
    limite?: number
    cursor?: string | null
    antiguedadMinimaDias?: number
    reverificarSinResumen?: boolean
  } = {},
) {
  const {
    dryRun = true,
    limite = 10,
    cursor = null,
    antiguedadMinimaDias = 7,
    reverificarSinResumen = false,
  } = opciones
  if (!Number.isFinite(antiguedadMinimaDias) || antiguedadMinimaDias < 1) {
    throw new ArchivoError(400, 'antiguedadMinimaDias debe ser un número mayor o igual a 1.')
  }

  const lote = await convex((token) =>
    fetchQuery(
      api.archivos.index.candidatosDepuracionStorage,
      { servidor: servidor(), limite, cursor, antiguedadMinimaDias },
      { token },
    ),
  )

  if (reverificarSinResumen) {
    const reverificables: Array<{ archivoId: Id<'archivos'>; driveFileId: string; tamano: number; md5: string; sha256: string }> = []
    const reverificados: Array<Id<'archivos'>> = []
    const rechazadosDrive: Array<{ archivoId: Id<'archivos'>; driveFileId: string; motivo: MotivoRechazoDrive; detalle?: string }> = []

    for (const cand of lote.candidatosReverificacion ?? []) {
      try {
        const meta = await getGoogleDriveFileMetadata(cand.driveFileId)
        if (!meta) {
          rechazadosDrive.push({ archivoId: cand.archivoId, driveFileId: cand.driveFileId, motivo: 'no_existe' })
          continue
        }
        if (meta.trashed) {
          rechazadosDrive.push({ archivoId: cand.archivoId, driveFileId: cand.driveFileId, motivo: 'en_papelera' })
          continue
        }
        if (meta.appProperties.calaireArchivoId !== cand.archivoId) {
          rechazadosDrive.push({ archivoId: cand.archivoId, driveFileId: cand.driveFileId, motivo: 'sin_vinculo' })
          continue
        }
        if (meta.size === null || meta.size !== cand.tamano || meta.size !== cand.tamanoStorage) {
          rechazadosDrive.push({ archivoId: cand.archivoId, driveFileId: cand.driveFileId, motivo: 'tamano_distinto' })
          continue
        }
        if (!cand.storageUrl) {
          rechazadosDrive.push({ archivoId: cand.archivoId, driveFileId: cand.driveFileId, motivo: 'error_drive', detalle: 'Sin URL de Convex Storage.' })
          continue
        }
        const bytes = await leerBinarioHeredado(cand.storageUrl)
        if (bytes.byteLength !== cand.tamano) {
          rechazadosDrive.push({ archivoId: cand.archivoId, driveFileId: cand.driveFileId, motivo: 'tamano_distinto' })
          continue
        }
        const md5Local = createHash('md5').update(bytes).digest('hex')
        const sha256Local = createHash('sha256').update(bytes).digest('hex')
        if (!verificarResumenesDrive({ md5: md5Local, sha256: sha256Local }, meta)) {
          rechazadosDrive.push({ archivoId: cand.archivoId, driveFileId: cand.driveFileId, motivo: 'resumen_distinto' })
          continue
        }
        if (dryRun) {
          reverificables.push({ archivoId: cand.archivoId, driveFileId: meta.id, tamano: meta.size, md5: md5Local, sha256: sha256Local })
        } else {
          await convex((token) =>
            fetchMutation(
              api.archivos.index.registrarVerificacionDrive,
              {
                servidor: servidor(),
                archivoId: cand.archivoId,
                driveFileId: meta.id,
                tamanoVerificado: meta.size!,
                md5: md5Local,
                sha256: sha256Local,
              },
              { token },
            ),
          )
          reverificados.push(cand.archivoId)
        }
      } catch (error) {
        console.error('[archivos] falló la reverificación de la copia', error)
        rechazadosDrive.push({
          archivoId: cand.archivoId,
          driveFileId: cand.driveFileId,
          motivo: 'error_drive',
          ...(error instanceof ArchivoError ? { detalle: error.message } : {}),
        })
      }
    }

    return {
      fase: 3 as const,
      modo: 'reverificacion' as const,
      dryRun,
      antiguedadMinimaDias: lote.antiguedadMinimaDias,
      revisados: lote.revisados,
      reverificables: dryRun ? reverificables : [],
      reverificados,
      rechazadosDrive,
      fueraDeAlcance: lote.fueraDeAlcance,
      cursor: lote.cursor,
      terminado: lote.terminado,
    }
  }

  type Comprobante = FunctionArgs<typeof api.archivos.index.depurarStorageMigrado>['verificados'][number]
  type Miembro = (typeof lote.candidatos)[number]['archivosRequeridos'][number]
  type Rechazo = { archivoId: Id<'archivos'>; driveFileId: string; motivo: MotivoRechazoDrive }
  type Resultado = FunctionReturnType<typeof api.archivos.index.depurarStorageMigrado>

  async function verificarCopia(archivo: Miembro): Promise<{ comprobante: Comprobante } | { rechazo: Rechazo }> {
    const rechazo = (motivo: MotivoRechazoDrive) => ({
      rechazo: { archivoId: archivo.archivoId, driveFileId: archivo.driveFileId, motivo },
    })
    try {
      const meta = await getGoogleDriveFileMetadata(archivo.driveFileId)
      if (!meta) return rechazo('no_existe')
      if (meta.trashed) return rechazo('en_papelera')
      if (meta.id !== archivo.driveFileId || meta.appProperties.calaireArchivoId !== archivo.archivoId) return rechazo('sin_vinculo')
      if (meta.size === null || meta.size !== archivo.tamano) return rechazo('tamano_distinto')
      if (!verificarResumenesDrive(archivo, meta)) return rechazo('resumen_distinto')
      return {
        comprobante: {
          archivoId: archivo.archivoId,
          driveFileId: meta.id,
          tamanoVerificado: meta.size,
          md5Verificado: meta.md5Checksum,
          sha256Verificado: meta.sha256Checksum,
          appPropertyArchivoId: meta.appProperties.calaireArchivoId,
        },
      }
    } catch (error) {
      console.error('[archivos] falló la verificación de la copia', error)
      return rechazo('error_drive')
    }
  }

  const omitidosDrive: Record<MotivoRechazoDrive, number> = {
    en_papelera: 0,
    no_existe: 0,
    resumen_distinto: 0,
    tamano_distinto: 0,
    sin_vinculo: 0,
    error_drive: 0,
  }
  const grupos = new Map(lote.candidatos.map((c) => [c.storageId, c]))
  // Igual que en Convex: máximo 20 comprobantes por mutación, sin partir un binario entre lotes.
  const limiteComprobantes = 20
  const lotes: Array<typeof lote.candidatos> = []
  let gruposDelLote: typeof lote.candidatos = []
  let miembros = new Set<Id<'archivos'>>()
  for (const grupo of grupos.values()) {
    const nuevos = grupo.archivosRequeridos.filter((a) => !miembros.has(a.archivoId)).length
    if (miembros.size + nuevos > limiteComprobantes) {
      lotes.push(gruposDelLote)
      gruposDelLote = []
      miembros = new Set()
    }
    gruposDelLote.push(grupo)
    for (const archivo of grupo.archivosRequeridos) miembros.add(archivo.archivoId)
  }
  if (gruposDelLote.length) lotes.push(gruposDelLote)

  const rechazadosDrive = new Map<Id<'archivos'>, Rechazo>()
  const gruposRechazados: Array<{ storageId: Id<'_storage'>; archivoIds: Array<Id<'archivos'>>; motivos: Rechazo[] }> = []
  const elegibles: Array<Pick<Miembro, 'archivoId' | 'driveFileId' | 'nombre' | 'entidadTipo' | 'tamano' | 'copiadoADriveAt'> & { storageId: Id<'_storage'> }> = []
  const resultado: Resultado = {
    borrados: [],
    sinBinarioIds: [],
    rechazadosRevalidacion: [],
    omitidos: { ...lote.omitidos, sinBinarioStorage: 0 },
    bytesRecuperables: 0,
    porEntidad: {},
  }
  async function aplicarLote(storageIds: Array<Id<'_storage'>>, comprobantes: Map<Id<'archivos'>, Comprobante>) {
    const real = await convex((token) =>
      fetchMutation(
        api.archivos.index.depurarStorageMigrado,
        { servidor: servidor(), antiguedadMinimaDias, verificados: [...comprobantes.values()], storageIds },
        { token },
      ),
    )
    resultado.borrados.push(...real.borrados)
    resultado.sinBinarioIds.push(...real.sinBinarioIds)
    resultado.rechazadosRevalidacion.push(...real.rechazadosRevalidacion)
    resultado.bytesRecuperables += real.bytesRecuperables
    for (const clave of Object.keys(resultado.omitidos) as Array<keyof Resultado['omitidos']>) {
      resultado.omitidos[clave] += real.omitidos[clave]
    }
    for (const [entidad, realBucket] of Object.entries(real.porEntidad)) {
      const bucket = resultado.porEntidad[entidad] ?? { elegibles: 0, borrados: 0, bytes: 0 }
      bucket.elegibles += realBucket.elegibles
      bucket.borrados += realBucket.borrados
      bucket.bytes += realBucket.bytes
      resultado.porEntidad[entidad] = bucket
    }
  }

  for (const gruposDelLote of lotes) {
    const miembros = new Map(gruposDelLote.flatMap((grupo) => grupo.archivosRequeridos.map((a) => [a.archivoId, a])))
    // Verifica el lote en paralelo para acortar la ventana entre files.get y la mutación.
    const comprobaciones = new Map(await Promise.all([...miembros.values()].map(async (a) =>
      [a.archivoId, await verificarCopia(a)] as const,
    )))
    const comprobantes = new Map<Id<'archivos'>, Comprobante>()
    const storageIds: Array<Id<'_storage'>> = []

    for (const grupo of gruposDelLote) {
      const { storageId, tamanoStorage, archivosRequeridos, archivosPendientes } = grupo
      const verificados: Comprobante[] = []
      const motivos: Rechazo[] = []
      for (const { archivoId } of archivosRequeridos) {
        const verificacion = comprobaciones.get(archivoId)!
        if ('rechazo' in verificacion) {
          const { rechazo } = verificacion
          motivos.push(rechazo)
          if (!rechazadosDrive.has(archivoId)) omitidosDrive[rechazo.motivo] += 1
          rechazadosDrive.set(archivoId, rechazo)
        } else {
          verificados.push(verificacion.comprobante)
        }
      }
      if (motivos.length) {
        gruposRechazados.push({ storageId, archivoIds: archivosRequeridos.map((a) => a.archivoId), motivos })
        continue
      }

      if (!dryRun) {
        for (const comprobante of verificados) comprobantes.set(comprobante.archivoId, comprobante)
        storageIds.push(storageId)
        continue
      }
      if (tamanoStorage === null) {
        resultado.sinBinarioIds.push(...archivosPendientes)
        continue
      }
      resultado.bytesRecuperables += tamanoStorage
      const pendientes = new Set(archivosPendientes)
      for (const [i, archivo] of archivosRequeridos.filter((a) => pendientes.has(a.archivoId)).entries()) {
        const { archivoId, driveFileId, nombre, entidadTipo, tamano, copiadoADriveAt } = archivo
        elegibles.push({ archivoId, storageId, driveFileId, nombre, entidadTipo, tamano, copiadoADriveAt })
        const claveEntidad = entidadTipo ?? 'sin_entidad'
        const bucket = resultado.porEntidad[claveEntidad] ?? { elegibles: 0, borrados: 0, bytes: 0 }
        bucket.elegibles += 1
        if (i === 0) bucket.bytes += tamanoStorage
        resultado.porEntidad[claveEntidad] = bucket
      }
    }

    if (storageIds.length) await aplicarLote(storageIds, comprobantes)
  }

  resultado.omitidos.sinBinarioStorage = resultado.sinBinarioIds.length
  const totalOmitidos = Object.values(resultado.omitidos).reduce((total, valor) => total + valor, 0) +
    gruposRechazados.reduce((total, grupo) => total + grupo.archivoIds.length, 0)
  return {
    fase: 3 as const,
    dryRun,
    antiguedadMinimaDias: lote.antiguedadMinimaDias,
    revisados: lote.revisados,
    elegibles,
    borrados: resultado.borrados,
    sinBinarioIds: resultado.sinBinarioIds,
    rechazadosDrive: [...rechazadosDrive.values()],
    gruposRechazados,
    rechazadosRevalidacion: resultado.rechazadosRevalidacion,
    bloqueadosDominio: lote.bloqueadosDominio,
    omitidos: resultado.omitidos,
    omitidosDrive,
    fueraDeAlcance: lote.fueraDeAlcance,
    resumen: {
      elegibles: dryRun ? elegibles.length : resultado.borrados.length,
      borrados: resultado.borrados.length,
      bytesRecuperables: resultado.bytesRecuperables,
      omitidos: totalOmitidos,
      rechazadosDrive: rechazadosDrive.size,
      porEntidad: resultado.porEntidad,
    },
    cursor: lote.cursor,
    terminado: lote.terminado,
  }
}
