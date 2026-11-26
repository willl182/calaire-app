import 'server-only'
import { fetchMutation, fetchQuery } from 'convex/nextjs'
import { api } from '@/convex/_generated/api'
import type { Id } from '@/convex/_generated/dataModel'
import {
  contentDisposition,
  MULTIPLO_TROZO_DRIVE,
  TAMANO_MAXIMO_POR_DEFECTO,
  TAMANO_TROZO,
  TIPOS_EN_LINEA,
  TIPOS_PERMITIDOS_POR_DEFECTO,
  urlDescargaArchivo,
  type VisibilidadArchivo,
} from '@/lib/archivos'
import { withAuth } from '@workos-inc/authkit-nextjs'
import { createHash } from 'node:crypto'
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
//   permisos de equipo o dueño directo. Las publicaciones se comprueban en cada petición.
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
  await createGoogleDriveFolder({ name: nombre, parentId: padre })
  const masAntigua = await findGoogleDriveFolder({ name: nombre, parentId: padre })
  if (!masAntigua) throw new GoogleDriveHttpError(502, 'Google Drive aún no muestra la carpeta creada.')
  return masAntigua.id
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
  'application/pdf': [0x25, 0x50, 0x44, 0x46, 0x2d],
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  'image/jpeg': [0xff, 0xd8, 0xff],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': [0x50, 0x4b],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': [0x50, 0x4b],
}

export function validarFirma(mimeType: string, bytes: Uint8Array) {
  const firma = Object.hasOwn(FIRMAS_ARCHIVO, mimeType) ? FIRMAS_ARCHIVO[mimeType] : undefined
  if (firma && !firma.every((byte, indice) => bytes[indice] === byte)) {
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
  if (!Number.isSafeInteger(recibidos) || recibidos < sesion.bytesRecibidos || recibidos >= sesion.tamano) {
    throw new ArchivoError(502, 'Google Drive devolvió un progreso de subida inválido.')
  }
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
export async function abrirDescarga(id: string, options: { range?: string | null; inline?: boolean } = {}): Promise<Response> {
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
  options: { range?: string | null; inline?: boolean; permisoMs?: number; permisoDesde?: string } = {},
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

  // F4 (#1): solo PDF e imágenes se muestran en el navegador, siempre en un
  // documento aislado (sin scripts ni recursos); todo lo demás se descarga.
  const enLinea = Boolean(options.inline) && (TIPOS_EN_LINEA as readonly string[]).includes(acceso.mimeType)
  const headers = new Headers({
    'Content-Type': acceso.mimeType,
    'Content-Disposition': contentDisposition(acceso.nombre, enLinea ? 'inline' : 'attachment'),
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(enLinea ? { 'Content-Security-Policy': "default-src 'none'; sandbox" } : {}),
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
  let inicio = 0
  // F4 (#9): `subirTrozo` exige avance estricto; además, tope de vueltas.
  for (let vuelta = 0; vuelta < maximoVueltas(bytes.byteLength); vuelta += 1) {
    const cuerpo = bytes.subarray(inicio, Math.min(inicio + TAMANO_TROZO, bytes.byteLength))
    const r = await subirTrozo(uploadId, { inicio, cuerpo })
    if (r.completo) return { archivoId: r.archivoId, url: r.url, nombre: args.nombre.trim(), mimeType: args.mimeType, tamano: bytes.byteLength }
    inicio = r.recibidos
  }
  throw new ArchivoError(502, 'La subida no avanzó. Intente de nuevo.')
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
  const respuesta = await fetchCabeceras(url).catch((error) => {
    throw errorAlmacen(error, 'No fue posible leer el archivo. Intente de nuevo.')
  })
  if (!respuesta.ok) throw new ArchivoError(502, 'No fue posible leer el archivo. Intente de nuevo.')
  return new Uint8Array(await respuesta.arrayBuffer())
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
    if (r.received <= inicio) throw new ArchivoError(502, 'Google Drive no confirmó el avance de la subida.')
    inicio = r.received
  }
  throw new ArchivoError(502, 'La subida no avanzó. Intente de nuevo.')
}

/**
 * F3, fase 2 de la migración: copia a Drive los archivos heredados ya enlazados
 * (`proveedor: 'convex'`) y cambia su proveedor. `dryRun = true` por defecto: solo lista.
 * Conserva el `storageId` (no borra nada en Convex Storage). Solo administración.
 * F4 (#13 y punto 4): por lotes con `cursor` (los fallos no bloquean el resto),
 * idempotente (lo ya copiado deja de ser `convex`) y con resumen.
 */
export async function copiarHeredadosADrive(opciones: { dryRun?: boolean; limite?: number; cursor?: string | null } = {}) {
  const { dryRun = true, limite = 20, cursor = null } = opciones
  const lote = await convex((token) => fetchQuery(api.archivos.index.heredadosPendientesDeCopia, { servidor: servidor(), limite, cursor }, { token }))
  const base = { dryRun, revisados: lote.revisados, cursor: lote.cursor, terminado: lote.cursor === null }
  if (dryRun) {
    const pendientes = lote.pendientes.map((p) => ({ archivoId: p.archivoId, nombre: p.nombre, mimeType: p.mimeType, tamano: p.tamano, rondaId: p.rondaId, entidadTipo: p.entidadTipo }))
    return { ...base, pendientes, copiados: [] as string[], fallidos: [] as Array<{ archivoId: string; error: string }>, resumen: { pendientes: pendientes.length, bytes: pendientes.reduce((t, p) => t + p.tamano, 0), copiados: 0, fallidos: 0 } }
  }
  const copiados: string[] = []
  const fallidos: Array<{ archivoId: string; error: string }> = []
  for (const archivo of lote.pendientes) {
    try {
      if (archivo.tamano <= 0) throw new Error('Archivo vacío: no se copia.')
      if (!archivo.storageUrl) throw new Error('Sin URL de Convex Storage.')
      const respuesta = await fetch(archivo.storageUrl)
      if (!respuesta.ok) throw new Error(`Convex Storage respondió ${respuesta.status}.`)
      const bytes = new Uint8Array(await respuesta.arrayBuffer())
      if (bytes.byteLength !== archivo.tamano) throw new Error('El tamaño descargado no coincide.')
      const carpeta = await carpetaArchivos(['Migrados', archivo.rondaId ?? 'Transversal', archivo.entidadTipo ?? 'otros'])
      const subido = await subirBytesADrive({ nombre: archivo.nombre, mimeType: archivo.mimeType, bytes, carpeta, archivoId: archivo.archivoId })
      await convex((token) =>
        fetchMutation(api.archivos.index.marcarCopiadoADrive, { servidor: servidor(), archivoId: archivo.archivoId, driveFileId: subido.fileId, driveFolderId: carpeta, tamano: subido.size }, { token }),
      )
      copiados.push(archivo.archivoId)
    } catch (error) {
      fallidos.push({ archivoId: archivo.archivoId, error: error instanceof Error ? error.message : 'Error desconocido.' })
    }
  }
  return { ...base, pendientes: [], copiados, fallidos, resumen: { pendientes: lote.pendientes.length, bytes: 0, copiados: copiados.length, fallidos: fallidos.length } }
}
