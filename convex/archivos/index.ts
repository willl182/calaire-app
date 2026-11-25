import { v } from 'convex/values'
import type { Doc, Id } from '../_generated/dataModel'
import { mutation, query, type MutationCtx, type QueryCtx } from '../_generated/server'
import { isViewerIdentity, requireAdminIdentity, requireIdentity } from '../access'

// F1 (DIAG 4.6): metadatos del objeto `archivo` común. El binario vive en Drive
// (o en Convex Storage para lo heredado). Estas funciones las llama el servidor
// de Next (`src/server/files.ts`) con el token del usuario.

type Ctx = QueryCtx | MutationCtx
type Identity = NonNullable<Awaited<ReturnType<QueryCtx['auth']['getUserIdentity']>>>

const visibilidadValidator = v.union(v.literal('interna'), v.literal('participante'), v.literal('publica'))

async function esParticipanteDeRonda(ctx: Ctx, rondaId: Id<'rondas'>, userId: string) {
  const fila = await ctx.db
    .query('rondaParticipantes')
    .withIndex('by_ronda_user', (q) => q.eq('rondaId', rondaId).eq('workosUserId', userId))
    .first()
  return Boolean(fila)
}

/**
 * Permiso delegado al dominio: algunos archivos internos se vuelven visibles para
 * los participantes de la ronda cuando su registro se publica (F2).
 */
const publicadoPorEntidad: Record<string, (ctx: Ctx, archivo: Doc<'archivos'>) => Promise<boolean>> = {
  sgcDriveRecursos: async (ctx, archivo) => {
    const recurso = await ctx.db.get(archivo.entidadId as Id<'sgcDriveRecursos'>)
    const definitivo = recurso?.definitivo
    return Boolean(recurso?.publicaParticipante && definitivo && 'archivoId' in definitivo && definitivo.archivoId === archivo._id)
  },
  // F3: informe general PT, visible al publicar los resultados.
  ptEvaluaciones: async (ctx, archivo) => {
    const evaluacion = await ctx.db.get(archivo.entidadId as Id<'ptEvaluaciones'>)
    return Boolean(evaluacion?.estado === 'publicada' && evaluacion.informeArchivoId === archivo._id)
  },
  sgcActasInicio: async (ctx, archivo) => {
    const acta = await ctx.db.get(archivo.entidadId as Id<'sgcActasInicio'>)
    return Boolean(acta?.publicaParticipante && acta.pdfArchivoId === archivo._id)
  },
}

async function publicadoParaParticipantes(ctx: Ctx, identity: Identity, archivo: Doc<'archivos'>) {
  const resolver = archivo.entidadTipo ? publicadoPorEntidad[archivo.entidadTipo] : undefined
  if (!resolver || !archivo.entidadId || !archivo.rondaId) return false
  try {
    if (!(await resolver(ctx, archivo))) return false
  } catch {
    return false // id de entidad con formato inválido
  }
  return esParticipanteDeRonda(ctx, archivo.rondaId, identity.subject)
}

/** Regla de lectura: gestor (admin/staff) todo; participante solo lo suyo, lo público de su ronda o lo que su dominio publicó. */
export async function puedeVerArchivo(ctx: Ctx, identity: Identity, archivo: Doc<'archivos'>) {
  if (archivo.estado !== 'activo') return false
  if (isViewerIdentity(identity)) return true
  if (archivo.visibilidad === 'interna') return publicadoParaParticipantes(ctx, identity, archivo)
  if (archivo.visibilidad === 'publica') {
    return archivo.rondaId ? esParticipanteDeRonda(ctx, archivo.rondaId, identity.subject) : true
  }
  if (!archivo.rondaParticipanteId) return false
  const participante = await ctx.db.get(archivo.rondaParticipanteId)
  return participante?.workosUserId === identity.subject
}

async function archivoDelSubidor(ctx: Ctx, archivoId: Id<'archivos'>) {
  const identity = await requireIdentity(ctx)
  const archivo = await ctx.db.get(archivoId)
  if (!archivo || archivo.subidoPor !== identity.subject) throw new Error('Subida no encontrada.')
  if (archivo.estado !== 'pendiente') throw new Error('La subida ya no está pendiente.')
  return { identity, archivo }
}

export const crearArchivoPendiente = mutation({
  args: {
    nombre: v.string(),
    mimeType: v.string(),
    tamano: v.number(),
    driveFolderId: v.string(),
    visibilidad: visibilidadValidator,
    rondaId: v.optional(v.union(v.id('rondas'), v.null())),
    rondaParticipanteId: v.optional(v.union(v.id('rondaParticipantes'), v.null())),
    entidadTipo: v.optional(v.union(v.string(), v.null())),
    entidadId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const identity = await requireIdentity(ctx)
    let rondaId = args.rondaId ?? null
    if (args.visibilidad === 'participante' && !args.rondaParticipanteId) {
      throw new Error('Un archivo de participante requiere rondaParticipanteId.')
    }
    if (!isViewerIdentity(identity)) {
      // Un participante solo sube archivos propios (visibles para él y el equipo).
      if (args.visibilidad !== 'participante' || !args.rondaParticipanteId) {
        throw new Error('Permisos insuficientes para subir este archivo.')
      }
      const participante = await ctx.db.get(args.rondaParticipanteId)
      if (!participante || participante.workosUserId !== identity.subject) {
        throw new Error('Permisos insuficientes para subir este archivo.')
      }
      if (rondaId && rondaId !== participante.rondaId) throw new Error('Permisos insuficientes para subir este archivo.')
      rondaId = participante.rondaId
    }
    return ctx.db.insert('archivos', {
      proveedor: 'drive',
      driveFileId: null,
      driveFolderId: args.driveFolderId,
      storageId: null,
      nombre: args.nombre,
      mimeType: args.mimeType,
      tamano: args.tamano,
      rondaId,
      entidadTipo: args.entidadTipo ?? null,
      entidadId: args.entidadId ?? null,
      visibilidad: args.visibilidad,
      rondaParticipanteId: args.rondaParticipanteId ?? null,
      estado: 'pendiente',
      subidoPor: identity.subject,
      subidoAt: Date.now(),
      driveSesionUrl: null,
      bytesRecibidos: 0,
    })
  },
})

export const registrarSesionSubida = mutation({
  args: { archivoId: v.id('archivos'), driveSesionUrl: v.string() },
  handler: async (ctx, args) => {
    const { archivo } = await archivoDelSubidor(ctx, args.archivoId)
    await ctx.db.patch(archivo._id, { driveSesionUrl: args.driveSesionUrl, bytesRecibidos: 0 })
  },
})

/** Datos de la sesión resumable: solo para quien inició la subida y mientras esté pendiente. */
export const sesionSubida = query({
  args: { archivoId: v.id('archivos') },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) return null
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo || archivo.subidoPor !== identity.subject || archivo.estado !== 'pendiente' || !archivo.driveSesionUrl) return null
    return {
      driveSesionUrl: archivo.driveSesionUrl,
      tamano: archivo.tamano,
      mimeType: archivo.mimeType,
      bytesRecibidos: archivo.bytesRecibidos ?? 0,
    }
  },
})

export const avanzarSubida = mutation({
  args: { archivoId: v.id('archivos'), bytesRecibidos: v.number() },
  handler: async (ctx, args) => {
    const { archivo } = await archivoDelSubidor(ctx, args.archivoId)
    if (args.bytesRecibidos < 0 || args.bytesRecibidos > archivo.tamano) throw new Error('Progreso de subida inválido.')
    await ctx.db.patch(archivo._id, { bytesRecibidos: args.bytesRecibidos })
  },
})

export const confirmarArchivo = mutation({
  args: { archivoId: v.id('archivos'), driveFileId: v.string(), tamano: v.number() },
  handler: async (ctx, args) => {
    const { archivo } = await archivoDelSubidor(ctx, args.archivoId)
    await ctx.db.patch(archivo._id, {
      driveFileId: args.driveFileId,
      tamano: args.tamano,
      bytesRecibidos: args.tamano,
      driveSesionUrl: null,
      estado: 'activo',
      confirmadoAt: Date.now(),
    })
  },
})

/** Marca retirado y devuelve lo necesario para mandar el binario a la papelera. */
export const retirarArchivo = mutation({
  args: { archivoId: v.id('archivos') },
  handler: async (ctx, args) => {
    const identity = await requireIdentity(ctx)
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo) throw new Error('Archivo no encontrado.')
    if (!isViewerIdentity(identity) && archivo.subidoPor !== identity.subject) {
      throw new Error('Permisos insuficientes para retirar este archivo.')
    }
    if (archivo.estado === 'retirado') return { proveedor: archivo.proveedor, driveFileId: null, yaRetirado: true }
    await ctx.db.patch(archivo._id, {
      estado: 'retirado',
      driveSesionUrl: null,
      retiradoAt: Date.now(),
      retiradoPor: identity.subject,
    })
    return { proveedor: archivo.proveedor, driveFileId: archivo.driveFileId ?? null, yaRetirado: false }
  },
})

/** Permiso de descarga: `null` si no existe, no está activo o el usuario no puede verlo. */
export const accesoArchivo = query({
  args: { archivoId: v.id('archivos') },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) return null
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo || !(await puedeVerArchivo(ctx, identity, archivo))) return null
    return {
      proveedor: archivo.proveedor,
      driveFileId: archivo.driveFileId ?? null,
      storageUrl: archivo.storageId ? await ctx.storage.getUrl(archivo.storageId) : null,
      nombre: archivo.nombre,
      mimeType: archivo.mimeType,
      tamano: archivo.tamano,
    }
  },
})

// ---------------------------------------------------------------------------
// F3: fase 2 de la migración (copia de Convex Storage a Drive desde Next).
// ---------------------------------------------------------------------------

/** Archivos heredados (`proveedor: 'convex'`) aún sin copia en Drive. Solo administración. */
export const heredadosPendientesDeCopia = query({
  args: { limite: v.optional(v.number()) },
  handler: async (ctx, { limite = 20 }) => {
    await requireAdminIdentity(ctx)
    const resultado = []
    for await (const archivo of ctx.db.query('archivos').withIndex('by_estado_and_subidoAt', (q) => q.eq('estado', 'activo'))) {
      if (archivo.proveedor !== 'convex' || !archivo.storageId) continue
      resultado.push({
        archivoId: archivo._id,
        nombre: archivo.nombre,
        mimeType: archivo.mimeType,
        tamano: archivo.tamano,
        rondaId: archivo.rondaId ?? null,
        entidadTipo: archivo.entidadTipo ?? null,
        storageUrl: await ctx.storage.getUrl(archivo.storageId),
      })
      if (resultado.length >= Math.min(Math.max(limite, 1), 100)) break
    }
    return resultado
  },
})

/** Cambia el proveedor a Drive tras copiar el binario. Conserva `storageId` para verificar o revertir. */
export const marcarCopiadoADrive = mutation({
  args: { archivoId: v.id('archivos'), driveFileId: v.string(), driveFolderId: v.string(), tamano: v.number() },
  handler: async (ctx, args) => {
    await requireAdminIdentity(ctx)
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo || archivo.proveedor !== 'convex') throw new Error('El archivo no está pendiente de copia.')
    if (archivo.tamano !== args.tamano) throw new Error('El tamaño copiado no coincide con el original.')
    await ctx.db.patch(args.archivoId, { proveedor: 'drive', driveFileId: args.driveFileId, driveFolderId: args.driveFolderId })
  },
})
