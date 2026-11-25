import { v } from 'convex/values'
import type { Doc, Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'

// F2 (DIAG 4.6): puente entre las tablas de dominio y el objeto `archivo` común.
// Cada campo de archivo de dominio tiene un hermano `...ArchivoId` (Drive) junto al
// `...StorageId` heredado (Convex Storage). Exactamente uno de los dos está lleno.

type Ctx = QueryCtx | MutationCtx

export type RefArchivo = { storageId?: Id<'_storage'> | null; archivoId?: Id<'archivos'> | null }

/**
 * Args de mutación. `storageId` se conserva en el validador solo para responder con
 * un error claro: F4 (regla del usuario) prohíbe registrar archivos nuevos en Convex
 * Storage. Lo heredado se lee desde el esquema, nunca se vuelve a registrar.
 */
export const refArchivoArgs = {
  storageId: v.optional(v.id('_storage')),
  archivoId: v.optional(v.id('archivos')),
}

export const MENSAJE_STORAGE_RECHAZADO =
  'Los archivos nuevos se guardan en Google Drive: indique archivoId. Convex Storage solo conserva archivos heredados.'

export function urlArchivoApp(archivoId: Id<'archivos'> | string) {
  return `/api/archivos/${encodeURIComponent(String(archivoId))}`
}

export function tieneArchivo(ref: RefArchivo) {
  return Boolean(ref.archivoId || ref.storageId)
}

/** Datos nuevos: exige `archivoId` (Drive) y rechaza cualquier `storageId`. */
export function exigirArchivoNuevo(ref: RefArchivo): asserts ref is { archivoId: Id<'archivos'>; storageId?: undefined | null } {
  if (ref.storageId) throw new Error(MENSAJE_STORAGE_RECHAZADO)
  if (!ref.archivoId) throw new Error('Indique el archivo subido a Google Drive (archivoId).')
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
  if (!real) throw new Error('El archivo no está disponible.')
  if (real.contentType && real.contentType !== declarado.contentType) throw new Error('El tipo del archivo no coincide con el declarado.')
  if (declarado.size !== undefined && declarado.size !== null && real.size !== declarado.size) throw new Error('El tamaño del archivo no coincide con el declarado.')
  return real
}

/** URL de descarga: la propia (`/api/archivos/<id>`) para Drive; URL firmada para lo heredado. */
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
  if (!archivo || archivo.estado !== 'activo') throw new Error('El archivo no está disponible.')
  if (!identity || archivo.subidoPor !== identity.subject) throw new Error('Permisos insuficientes para usar este archivo.')
  if (archivo.entidadId && (archivo.entidadTipo !== entidad.entidadTipo || archivo.entidadId !== entidad.entidadId)) {
    throw new Error('El archivo ya está asociado a otro registro.')
  }
  await ctx.db.patch(archivoId, {
    entidadTipo: entidad.entidadTipo,
    entidadId: entidad.entidadId,
    ...(entidad.rondaId !== undefined ? { rondaId: entidad.rondaId } : {}),
  })
  return archivo
}

/** Marca retirado en Convex (sin descargas). La papelera de Drive la hace `retirar` en Next. */
export async function retirarArchivoVinculado(ctx: MutationCtx, archivoId: Id<'archivos'> | null | undefined) {
  if (!archivoId) return
  const archivo = await ctx.db.get(archivoId)
  if (!archivo || archivo.estado === 'retirado') return
  const identity = await ctx.auth.getUserIdentity()
  await ctx.db.patch(archivoId, { estado: 'retirado', driveSesionUrl: null, retiradoAt: Date.now(), retiradoPor: identity?.subject ?? 'sistema' })
}
