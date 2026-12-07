import { errorArchivo } from './servidor'
import { v } from 'convex/values'
import type { Doc, Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'

// Las tablas de dominio usan `...ArchivoId` para enlazar con el objeto de archivo.
// Durante la migración también pueden conservar `...StorageId` como referencia al original.

type Ctx = QueryCtx | MutationCtx

export type RefArchivo = { storageId?: Id<'_storage'> | null; archivoId?: Id<'archivos'> | null }

/**
 * Args de mutación. `storageId` se conserva en el validador solo para responder con
 * un error claro al intentar registrar un binario nuevo en Convex Storage.
 * Los flujos de edición pueden conservar una referencia heredada existente.
 */
export const refArchivoArgs = {
  storageId: v.optional(v.id('_storage')),
  archivoId: v.optional(v.id('archivos')),
}

export const MENSAJE_STORAGE_RECHAZADO =
  'Los archivos nuevos se guardan en Google Drive: indique archivoId. Convex Storage solo conserva archivos heredados.'

export const MENSAJE_SUBIDA_CADUCADA = 'La subida caducó; vuelva a subir el archivo.'
export const RETIRO_POR_HUERFANO = 'sistema:huerfano-sin-vincular'
export const ESPERA_BUSQUEDA_DRIVE_MS = 30 * 60 * 1000
export const RETIRO_POR_ABANDONO = 'sistema:subida-abandonada'

/** Indica si un archivo fue retirado o marcado fallido por los crons de limpieza (> 24 h). */
export function esSubidaCaducadaPorCron(
  archivo: Pick<Doc<'archivos'>, 'estado' | 'retiradoPor'> | null | undefined,
) {
  if (!archivo) return false
  return (
    (archivo.estado === 'retirado' && archivo.retiradoPor === RETIRO_POR_HUERFANO) ||
    (archivo.estado === 'fallido' && archivo.retiradoPor === RETIRO_POR_ABANDONO)
  )
}

/**
 * Si `archivoId` pertenece al usuario autenticado y fue retirado/fallido por el cron
 * de limpieza (> 24 h sin vincular o sin completar), lanza un mensaje claro en lugar
 * de un error genérico de archivo no disponible.
 */
export async function exigirNoCaducadoPorCron(ctx: Ctx, archivoId: Id<'archivos'> | null | undefined) {
  if (!archivoId) return
  const archivo = await ctx.db.get(archivoId)
  if (!archivo || archivo.estado === 'activo') return
  const identity = await ctx.auth.getUserIdentity()
  if (identity && archivo.subidoPor === identity.subject && esSubidaCaducadaPorCron(archivo)) {
    throw errorArchivo(410, MENSAJE_SUBIDA_CADUCADA)
  }
}

export function urlArchivoApp(archivoId: Id<'archivos'> | string) {
  return `/api/archivos/${encodeURIComponent(String(archivoId))}`
}

export function tieneArchivo(ref: RefArchivo) {
  return Boolean(ref.archivoId || ref.storageId)
}

/** Datos nuevos: exige `archivoId` (Drive) y rechaza cualquier `storageId`. */
export function exigirArchivoNuevo(ref: RefArchivo): asserts ref is { archivoId: Id<'archivos'>; storageId?: undefined | null } {
  if (ref.storageId) throw errorArchivo(400, MENSAJE_STORAGE_RECHAZADO)
  if (!ref.archivoId) throw errorArchivo(400, 'Indique el archivo subido a Google Drive (archivoId).')
}

/** Metadatos confiables del binario: los registrados por el almacén, no los que envía el cliente. */
export async function metadatosArchivo(ctx: Ctx, ref: RefArchivo): Promise<{ size: number; contentType: string | null } | null> {
  if (ref.archivoId) {
    const archivo = await ctx.db.get(ref.archivoId)
    if (!archivo || archivo.estado !== 'activo') return null
    return { size: archivo.tamano, contentType: archivo.mimeType }
  }
  if (ref.storageId) {
    const stored = await ctx.db.system.get(ref.storageId)
    return stored ? { size: stored.size, contentType: stored.contentType ?? null } : null
  }
  return null
}

/**
 * F4 (#16): el tipo y el tamaño declarados por quien registra deben coincidir con los
 * del almacén (el registro `archivos` o `_storage`), no solo con lo que envía el cliente.
 */
export async function exigirMetadatos(ctx: Ctx, ref: RefArchivo, declarado: { contentType: string; size?: number | null }) {
  const real = await metadatosArchivo(ctx, ref)
  if (!real) {
    await exigirNoCaducadoPorCron(ctx, ref.archivoId)
    throw errorArchivo(404, 'El archivo no está disponible.')
  }
  if (real.contentType && real.contentType !== declarado.contentType) throw errorArchivo(400, 'El tipo del archivo no coincide con el declarado.')
  if (declarado.size !== undefined && declarado.size !== null && real.size !== declarado.size) throw errorArchivo(400, 'El tamaño del archivo no coincide con el declarado.')
  return real
}

/** Resuelve la referencia para uso interno del servidor, incluida la URL firmada de un binario heredado. */
export async function urlDeRef(ctx: Ctx, ref: RefArchivo): Promise<string | null> {
  if (ref.archivoId) return urlArchivoApp(ref.archivoId)
  if (ref.storageId) return ctx.storage.getUrl(ref.storageId)
  return null
}

/**
 * Asocia un archivo activo a su registro de dominio. Solo quien lo subió puede
 * vincularlo, y un archivo no puede pasar de un registro a otro.
 */
export async function vincularArchivo(
  ctx: MutationCtx,
  archivoId: Id<'archivos'>,
  entidad: { entidadTipo: string; entidadId: string; rondaId?: Id<'rondas'> | null },
): Promise<Doc<'archivos'>> {
  const identity = await ctx.auth.getUserIdentity()
  const archivo = await ctx.db.get(archivoId)
  if (!archivo) throw errorArchivo(404, 'El archivo no está disponible.')
  if (archivo.estado !== 'activo') {
    if (identity && archivo.subidoPor === identity.subject && esSubidaCaducadaPorCron(archivo)) {
      throw errorArchivo(410, MENSAJE_SUBIDA_CADUCADA)
    }
    throw errorArchivo(404, 'El archivo no está disponible.')
  }
  if (!identity || archivo.subidoPor !== identity.subject) throw errorArchivo(403, 'Permisos insuficientes para usar este archivo.')
  if (archivo.entidadId && (archivo.entidadTipo !== entidad.entidadTipo || archivo.entidadId !== entidad.entidadId)) {
    throw errorArchivo(409, 'El archivo ya está asociado a otro registro.')
  }
  await ctx.db.patch(archivoId, {
    entidadTipo: entidad.entidadTipo,
    entidadId: entidad.entidadId,
    ...(entidad.rondaId !== undefined ? { rondaId: entidad.rondaId } : {}),
  })
  return archivo
}

/** Indica si un archivo de Drive tiene (o pudo haber creado) un binario que enviar a la papelera. */
export function requierePapeleraDrive(archivo: Pick<Doc<'archivos'>, 'proveedor' | 'driveFileId' | 'driveSesionUrl'>) {
  return archivo.proveedor === 'drive' && Boolean(archivo.driveFileId || archivo.driveSesionUrl)
}

/**
 * Política de ciclo de vida de archivos en el SGC / PT:
 * - Se CONSERVAN `activo` como historial (nunca se retiran automáticamente): versiones
 *   oficiales de documentos (`documentoSgcVersiones`), evidencias de ronda
 *   (`sgcEvidenciaVersiones`), PDF firmado del acta de inicio F-PSEA-19
 *   (`sgcActasInicio.pdfArchivoId`) y documentos de casos (`casoDocumentoVersiones`).
 * - Se RETIRAN al reemplazarse o desreferenciarse (con `papeleraPendiente: true` en Drive):
 *   DOCX regenerable de F-PSEA-19 (`sgcActasInicio.docxArchivoId`), versión definitiva
 *   propia de un recurso Drive (`sgcDriveRecursos.definitivo`), fotos y exportaciones
 *   PDF/XLSX de F-PSEA-21 (`sgcInstrumentosRonda*`), soportes ARL de acompañantes
 *   (`fichasAcompanantes`) e informe general PT en borrador (`ptEvaluaciones`).
 *
 * Marca retirado en Convex (sin descargas) en la misma transacción de dominio.
 * Exige el dueño esperado (`entidadTipo`/`entidadId`) para impedir que un recurso
 * compartido (p. ej. `sgcDriveRecursos.definitivo` apuntando al PDF firmado de F-PSEA-19
 * o a la exportación de F-PSEA-21) retire un archivo que pertenece a otra entidad.
 */
export async function retirarArchivoVinculado(
  ctx: MutationCtx,
  archivoId: Id<'archivos'> | null | undefined,
  dueno: { entidadTipo: string; entidadId: string },
) {
  if (!archivoId) return
  const archivo = await ctx.db.get(archivoId)
  if (!archivo || archivo.estado === 'retirado') return
  if (archivo.entidadTipo !== dueno.entidadTipo || archivo.entidadId !== dueno.entidadId) return
  const identity = await ctx.auth.getUserIdentity()
  const pendiente = requierePapeleraDrive(archivo)
  await ctx.db.patch(archivoId, {
    estado: 'retirado',
    driveSesionUrl: null,
    retiradoAt: Date.now(),
    retiradoPor: identity?.subject ?? 'sistema',
    ...(pendiente ? { papeleraPendiente: true, papeleraIntentos: 0, papeleraError: null } : {}),
  })
}
