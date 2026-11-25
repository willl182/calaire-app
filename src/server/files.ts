import 'server-only'
import { fetchMutation, fetchQuery } from 'convex/nextjs'
import { api } from '@/convex/_generated/api'
import type { Id } from '@/convex/_generated/dataModel'
import {
  contentDisposition,
  MULTIPLO_TROZO_DRIVE,
  TAMANO_MAXIMO_POR_DEFECTO,
  TAMANO_TROZO,
  TIPOS_PERMITIDOS_POR_DEFECTO,
  urlDescargaArchivo,
  type VisibilidadArchivo,
} from '@/lib/archivos'
import { withAuth } from '@workos-inc/authkit-nextjs'
import {
  createGoogleDriveResumableSession,
  fetchGoogleDriveFileMedia,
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
  ) {
    super(message)
    this.name = 'ArchivoError'
  }
}

export type DestinoArchivo = {
  visibilidad: VisibilidadArchivo
  /** Carpeta de Drive destino; por defecto la carpeta raíz configurada. */
  carpetaDriveId?: string | null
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
  if (/ya no está pendiente/i.test(message)) return new ArchivoError(409, 'La subida ya terminó o fue cancelada.')
  if (/no encontrad|Validator|does not match|ArgumentValidationError/i.test(message)) {
    return new ArchivoError(404, 'Archivo no encontrado.')
  }
  console.error('[archivos] error de Convex', error)
  return new ArchivoError(500, 'No fue posible completar la operación con el archivo.')
}

async function convex<T>(fn: (token: string) => Promise<T>): Promise<T> {
  // Sin `ensureSignedIn`: en un route handler debe responder 401, no redirigir.
  const { accessToken: token } = await withAuth()
  if (!token) throw new ArchivoError(401, 'Inicie sesión para continuar.')
  try {
    return await fn(token)
  } catch (error) {
    throw traducirErrorConvex(error)
  }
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

  const carpeta = args.destino.carpetaDriveId?.trim() || googleDriveRootFolderId()
  const id = await convex((token) =>
    fetchMutation(api.archivos.index.crearArchivoPendiente, {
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

  let sesion: string
  try {
    sesion = await createGoogleDriveResumableSession({ name: nombre, mimeType: args.mimeType, size: args.tamano, parentId: carpeta })
  } catch (error) {
    console.error('[archivos] no se creó la sesión resumable', error)
    await convex((token) => fetchMutation(api.archivos.index.retirarArchivo, { archivoId: id }, { token })).catch(() => undefined)
    throw new ArchivoError(502, 'No fue posible preparar la subida. Intente de nuevo.')
  }
  await convex((token) => fetchMutation(api.archivos.index.registrarSesionSubida, { archivoId: id, driveSesionUrl: sesion }, { token }))
  return { uploadId: id, tamanoTrozo: TAMANO_TROZO }
}

/** Reenvía un trozo a la sesión resumable. Si es el último, confirma el archivo. */
export async function subirTrozo(uploadId: string, args: { inicio: number; cuerpo: Uint8Array }): Promise<ResultadoTrozo> {
  const id = archivoId(uploadId)
  const sesion = await convex((token) => fetchQuery(api.archivos.index.sesionSubida, { archivoId: id }, { token }))
  if (!sesion) throw new ArchivoError(404, 'La subida no existe o ya terminó.')
  const largo = args.cuerpo.byteLength
  if (args.inicio !== sesion.bytesRecibidos) {
    throw new ArchivoError(409, 'El trozo no corresponde al progreso de la subida.', { recibidos: sesion.bytesRecibidos })
  }
  if (largo === 0 || largo > TAMANO_TROZO) throw new ArchivoError(413, 'El trozo de la subida no tiene un tamaño válido.')
  const fin = args.inicio + largo
  if (fin > sesion.tamano) throw new ArchivoError(400, 'El trozo excede el tamaño declarado del archivo.')
  if (fin < sesion.tamano && largo % MULTIPLO_TROZO_DRIVE !== 0) {
    throw new ArchivoError(400, 'El trozo de la subida no tiene un tamaño válido.')
  }

  let resultado
  try {
    resultado = await uploadGoogleDriveChunk({ sessionUrl: sesion.driveSesionUrl, chunk: args.cuerpo, start: args.inicio, total: sesion.tamano })
  } catch (error) {
    console.error('[archivos] Drive rechazó el trozo', error)
    throw new ArchivoError(502, 'No fue posible guardar el archivo. Intente de nuevo.')
  }
  if (!resultado.complete) {
    const recibidos = resultado.received
    await convex((token) => fetchMutation(api.archivos.index.avanzarSubida, { archivoId: id, bytesRecibidos: recibidos }, { token }))
    return { completo: false, recibidos }
  }
  await confirmarSubida(uploadId, { driveFileId: resultado.fileId, tamano: resultado.size })
  return { completo: true, archivoId: uploadId, url: urlDescarga(uploadId) }
}

/** Marca el archivo como `activo` con su id de Drive y tamaño final. */
export async function confirmarSubida(uploadId: string, args: { driveFileId: string; tamano: number }) {
  await convex((token) =>
    fetchMutation(api.archivos.index.confirmarArchivo, { archivoId: archivoId(uploadId), driveFileId: args.driveFileId, tamano: args.tamano }, { token }),
  )
}

/** URL propia de descarga (nunca un enlace de Drive). */
export function urlDescarga(id: string) {
  return urlDescargaArchivo(id)
}

/** Marca `retirado` y manda el binario a la papelera de Drive (no lo borra). */
export async function retirar(id: string) {
  const resultado = await convex((token) => fetchMutation(api.archivos.index.retirarArchivo, { archivoId: archivoId(id) }, { token }))
  if (resultado.proveedor === 'drive' && resultado.driveFileId) {
    try {
      await trashGoogleDriveFile(resultado.driveFileId)
    } catch (error) {
      // El registro ya no es descargable desde la app; el binario queda en Drive.
      console.error('[archivos] no se pudo mandar a la papelera', resultado.driveFileId, error)
      throw new ArchivoError(502, 'El archivo se retiró de la aplicación, pero no se pudo mover a la papelera de Drive.')
    }
  }
}

/** Respuesta en streaming con el contenido, tras comprobar el permiso en Convex. */
export async function abrirDescarga(id: string, options: { range?: string | null; inline?: boolean } = {}): Promise<Response> {
  const acceso = await convex((token) => fetchQuery(api.archivos.index.accesoArchivo, { archivoId: archivoId(id) }, { token }))
  if (!acceso) throw new ArchivoError(404, 'Archivo no encontrado.')

  let upstream: Response
  try {
    if (acceso.proveedor === 'drive' && acceso.driveFileId) {
      upstream = await fetchGoogleDriveFileMedia(acceso.driveFileId, { range: options.range })
    } else if (acceso.storageUrl) {
      upstream = await fetch(acceso.storageUrl, { headers: options.range ? { Range: options.range } : {} })
    } else {
      throw new ArchivoError(404, 'Archivo no encontrado.')
    }
  } catch (error) {
    if (error instanceof ArchivoError) throw error
    console.error('[archivos] error al leer el almacén', error)
    throw new ArchivoError(502, 'No fue posible leer el archivo. Intente de nuevo.')
  }
  if (upstream.status === 416) throw new ArchivoError(416, 'Rango de bytes no válido.')
  if (!upstream.ok || !upstream.body) {
    console.error('[archivos] el almacén respondió', upstream.status)
    throw new ArchivoError(502, 'No fue posible leer el archivo. Intente de nuevo.')
  }

  const headers = new Headers({
    'Content-Type': acceso.mimeType,
    'Content-Disposition': contentDisposition(acceso.nombre, options.inline ? 'inline' : 'attachment'),
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
  })
  for (const nombre of ['content-length', 'content-range']) {
    const valor = upstream.headers.get(nombre)
    if (valor) headers.set(nombre, valor)
  }
  return new Response(upstream.body, { status: upstream.status === 206 ? 206 : 200, headers })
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
