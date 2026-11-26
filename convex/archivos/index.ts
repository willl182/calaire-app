import { v } from 'convex/values'
import type { Doc, Id } from '../_generated/dataModel'
import { mutation, query, type MutationCtx, type QueryCtx } from '../_generated/server'
import { isViewerIdentity, requireAdminIdentity, requireIdentity } from '../access'
import { identityRoles } from '../sgc/shared'
import {
  esActaInicioVisibleParaParticipante,
  esRecursoVisibleParaParticipante,
} from '../../src/server/sgc/drive-visibility'
import { esTipoArchivoAdmitido, esUrlSesionDrive, TAMANO_MAXIMO_POR_DEFECTO } from '../../src/lib/archivos'
import { MAX_INTENTOS_PAPELERA } from './limpieza'
import { exigirServidor, servidorArg } from './servidor'
import { esSubidaCaducadaPorCron, requierePapeleraDrive } from './vinculo'

// F1 (DIAG 4.6): metadatos del objeto `archivo` común. El binario vive en Drive
// (o en Convex Storage para lo heredado). Estas funciones las llama SOLO el servidor
// de Next (`src/server/files.ts`) con el token del usuario y, desde F4, con el
// secreto `servidor` (ver `./servidor.ts`): el navegador no puede invocarlas.

type Ctx = QueryCtx | MutationCtx
type Identity = NonNullable<Awaited<ReturnType<QueryCtx['auth']['getUserIdentity']>>>
type OrigenPermisoArchivo = 'estable' | 'publicacion'

const visibilidadValidator = v.union(v.literal('interna'), v.literal('participante'), v.literal('publica'))

async function esParticipanteDeRonda(ctx: Ctx, rondaId: Id<'rondas'>, userId: string) {
  const fila = await ctx.db
    .query('rondaParticipantes')
    .withIndex('by_ronda_user', (q) => q.eq('rondaId', rondaId).eq('workosUserId', userId))
    .first()
  return Boolean(fila)
}

async function recursoF19DeRonda(ctx: Ctx, rondaId: Id<'rondas'>) {
  return ctx.db
    .query('sgcDriveRecursos')
    .withIndex('by_rondaId_and_codigo', (q) => q.eq('rondaId', rondaId).eq('codigo', 'F-PSEA-19'))
    .first()
}

/**
 * Permiso delegado al dominio: algunos archivos internos se vuelven visibles para
 * los participantes de la ronda cuando su registro se publica (F2).
 */
const publicadoPorEntidad: Record<string, (ctx: Ctx, archivo: Doc<'archivos'>) => Promise<boolean>> = {
  // F4 (#5): misma regla que la UI (no carpeta, publicado y no retirado/reemplazado/no_aplica).
  sgcDriveRecursos: async (ctx, archivo) => {
    const recurso = await ctx.db.get(archivo.entidadId as Id<'sgcDriveRecursos'>)
    const definitivo = recurso?.definitivo
    if (!recurso || !definitivo || !('archivoId' in definitivo) || definitivo.archivoId !== archivo._id) return false
    if (recurso.codigo === 'F-PSEA-19') {
      const acta = await ctx.db
        .query('sgcActasInicio')
        .withIndex('by_rondaId', (q) => q.eq('rondaId', recurso.rondaId))
        .first()
      if (acta) return esActaInicioVisibleParaParticipante({ acta, recursoF19: recurso, archivoId: archivo._id })
    }
    return esRecursoVisibleParaParticipante(recurso)
  },
  // F3: informe general PT, visible al publicar los resultados.
  ptEvaluaciones: async (ctx, archivo) => {
    const evaluacion = await ctx.db.get(archivo.entidadId as Id<'ptEvaluaciones'>)
    return Boolean(evaluacion?.estado === 'publicada' && evaluacion.informeArchivoId === archivo._id)
  },
  // H3 (punto 3): misma condición única que el listado y `getActaInicioDownloadUrl`.
  sgcActasInicio: async (ctx, archivo) => {
    const acta = await ctx.db.get(archivo.entidadId as Id<'sgcActasInicio'>)
    if (!acta) return false
    const recursoF19 = await recursoF19DeRonda(ctx, acta.rondaId)
    return esActaInicioVisibleParaParticipante({ acta, recursoF19, archivoId: archivo._id })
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

/**
 * F4 (#7): versión oficial de un documento SGC transversal. El rol `consulta` la ve
 * cuando el documento es público (misma regla que `getDocumentoSgcDownloadUrl`).
 */
async function documentoSgcPublicoParaConsulta(ctx: Ctx, identity: Identity, archivo: Doc<'archivos'>) {
  if (archivo.entidadTipo !== 'documentoSgcVersiones' || !archivo.entidadId) return false
  if (!identityRoles(identity).includes('consulta')) return false
  try {
    const version = await ctx.db.get(archivo.entidadId as Id<'documentoSgcVersiones'>)
    if (!version || version.archivoId !== archivo._id) return false
    const documento = await ctx.db.get(version.documentoId)
    return documento?.visibilidad === 'publica'
  } catch {
    return false
  }
}

/**
 * H3 (puntos 2 y 5): evalúa el acceso y clasifica si es estable (gestor/equipo o dueño
 * directo del archivo, apto para caché corta de ráfagas Range en Next) o dependiente de
 * publicación/membresía mutable (NO cacheable entre peticiones).
 */
async function evaluarAccesoArchivo(
  ctx: Ctx,
  identity: Identity,
  archivo: Doc<'archivos'>,
): Promise<OrigenPermisoArchivo | null> {
  if (archivo.estado !== 'activo') return null
  if (isViewerIdentity(identity)) return 'estable'
  if (archivo.visibilidad === 'participante') {
    if (!archivo.rondaParticipanteId) return null
    const participante = await ctx.db.get(archivo.rondaParticipanteId)
    return participante?.workosUserId === identity.subject ? 'estable' : null
  }
  if (archivo.visibilidad === 'publica') {
    // H3 (punto 5): `publica` exige `rondaId` y pertenencia a esa ronda; sin ronda, solo gestores.
    if (!archivo.rondaId) return null
    return (await esParticipanteDeRonda(ctx, archivo.rondaId, identity.subject)) ? 'publicacion' : null
  }
  if (await documentoSgcPublicoParaConsulta(ctx, identity, archivo)) return 'publicacion'
  return (await publicadoParaParticipantes(ctx, identity, archivo)) ? 'publicacion' : null
}

/** Regla de lectura: gestor (admin/staff) todo; participante solo lo suyo, lo público de su ronda o lo que su dominio publicó. */
export async function puedeVerArchivo(ctx: Ctx, identity: Identity, archivo: Doc<'archivos'>) {
  return (await evaluarAccesoArchivo(ctx, identity, archivo)) !== null
}

async function archivoDelSubidor(ctx: Ctx, archivoId: Id<'archivos'>) {
  const identity = await requireIdentity(ctx)
  const archivo = await ctx.db.get(archivoId)
  if (!archivo || archivo.subidoPor !== identity.subject) throw new Error('Subida no encontrada.')
  if (archivo.estado !== 'pendiente') throw new Error('La subida ya no está pendiente.')
  return { identity, archivo }
}

function exigirPermisoRetiro(identity: Identity, archivo: Doc<'archivos'>, soloSinVincular?: boolean) {
  // F4 (#4): quien no es gestor solo retira lo suyo que no esté vinculado a ningún
  // registro (subida pendiente o recién confirmada y aún sin usar).
  if (!isViewerIdentity(identity) && (archivo.subidoPor !== identity.subject || archivo.entidadId)) {
    throw new Error('Permisos insuficientes para retirar este archivo.')
  }
  // F4 (#17): descarte desde la UI tras un registro fallido: nunca algo ya vinculado.
  if (soloSinVincular && (archivo.entidadId || archivo.subidoPor !== identity.subject)) {
    throw new Error('Permisos insuficientes para retirar este archivo.')
  }
}

export const crearArchivoPendiente = mutation({
  args: { ...servidorArg,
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
    await exigirServidor(args.servidor)
    const identity = await requireIdentity(ctx)
    // F4 (#1): defensa en profundidad, aunque solo llame el servidor.
    if (!esTipoArchivoAdmitido(args.mimeType)) throw new Error('Este tipo de archivo no está permitido.')
    if (!Number.isInteger(args.tamano) || args.tamano <= 0 || args.tamano > TAMANO_MAXIMO_POR_DEFECTO) {
      throw new Error('El tamaño del archivo no es válido.')
    }
    const nombre = args.nombre.trim()
    if (!nombre || nombre.length > 200) throw new Error('El nombre del archivo no es válido.')
    let rondaId = args.rondaId ?? null
    if (args.visibilidad === 'participante' && !args.rondaParticipanteId) {
      throw new Error('Un archivo de participante requiere rondaParticipanteId.')
    }
    if (args.visibilidad === 'publica' && !rondaId) {
      throw new Error('Un archivo público de ronda requiere rondaId.')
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
      nombre,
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
  args: {
    ...servidorArg,
    archivoId: v.id('archivos'),
    driveSesionUrl: v.string(),
    driveFolderId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const { archivo } = await archivoDelSubidor(ctx, args.archivoId)
    // F4 (#2): solo URL de sesión de la API de subida de Google Drive (evita SSRF).
    if (!esUrlSesionDrive(args.driveSesionUrl)) throw new Error('La URL de sesión de subida no es válida.')
    await ctx.db.patch(archivo._id, {
      driveSesionUrl: args.driveSesionUrl,
      bytesRecibidos: 0,
      ...(args.driveFolderId ? { driveFolderId: args.driveFolderId } : {}),
    })
  },
})

/** Datos de la sesión resumable: solo para quien inició la subida y mientras esté pendiente. */
export const sesionSubida = query({
  args: { ...servidorArg, archivoId: v.id('archivos') },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) return null
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo || archivo.subidoPor !== identity.subject) return null
    // F4 (#10): reintento del último trozo tras confirmar: la subida ya terminó.
    if (archivo.estado === 'activo') return { completo: true as const, tamano: archivo.tamano }
    if (archivo.estado !== 'pendiente' || !archivo.driveSesionUrl) return null
    return {
      completo: false as const,
      driveSesionUrl: archivo.driveSesionUrl,
      tamano: archivo.tamano,
      mimeType: archivo.mimeType,
      bytesRecibidos: archivo.bytesRecibidos ?? 0,
    }
  },
})

export const avanzarSubida = mutation({
  args: { ...servidorArg, archivoId: v.id('archivos'), bytesRecibidos: v.number() },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const { archivo } = await archivoDelSubidor(ctx, args.archivoId)
    // H3 (punto 10): entero no negativo, monótono respecto al avance guardado y <= tamaño.
    const actual = archivo.bytesRecibidos ?? 0
    if (
      !Number.isInteger(args.bytesRecibidos) ||
      args.bytesRecibidos < 0 ||
      args.bytesRecibidos < actual ||
      args.bytesRecibidos > archivo.tamano
    ) {
      throw new Error('Progreso de subida inválido.')
    }
    await ctx.db.patch(archivo._id, { bytesRecibidos: args.bytesRecibidos })
  },
})

/** Descarta una subida propia todavía pendiente, aunque tenga un destino de dominio. */
export const descartarSubidaPendiente = mutation({
  args: { ...servidorArg, archivoId: v.id('archivos') },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const { identity, archivo } = await archivoDelSubidor(ctx, args.archivoId)
    await ctx.db.patch(archivo._id, {
      estado: 'retirado',
      driveSesionUrl: null,
      retiradoAt: Date.now(),
      retiradoPor: identity.subject,
      ...(requierePapeleraDrive(archivo) ? { papeleraPendiente: true, papeleraIntentos: 0, papeleraError: null } : {}),
    })
  },
})

export const confirmarArchivo = mutation({
  args: { ...servidorArg, archivoId: v.id('archivos'), driveFileId: v.string(), tamano: v.number() },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const identity = await requireIdentity(ctx)
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo || archivo.subidoPor !== identity.subject) throw new Error('Subida no encontrada.')
    if (archivo.estado === 'activo' && archivo.driveFileId === args.driveFileId && archivo.tamano === args.tamano) return
    if (archivo.estado !== 'pendiente') throw new Error('La subida ya no está pendiente.')
    if (!/^[A-Za-z0-9_-]{10,200}$/.test(args.driveFileId)) throw new Error('Identificador de Drive no válido.')
    if (args.tamano !== archivo.tamano) throw new Error('El tamaño subido no coincide con el declarado.')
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

/**
 * Marca retirado y devuelve lo necesario para mandar el binario a la papelera.
 * Si el archivo ya estaba retirado pero sigue con `papeleraPendiente`, devuelve su
 * `driveFileId` para permitir reintentar el envío a la papelera de Drive.
 */
export const retirarArchivo = mutation({
  args: { ...servidorArg, archivoId: v.id('archivos'), soloSinVincular: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const identity = await requireIdentity(ctx)
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo) throw new Error('Archivo no encontrado.')
    exigirPermisoRetiro(identity, archivo, args.soloSinVincular)
    if (archivo.estado === 'retirado') {
      const pendiente = Boolean(archivo.papeleraPendiente && archivo.proveedor === 'drive' && archivo.driveFileId)
      return {
        proveedor: archivo.proveedor,
        driveFileId: pendiente ? (archivo.driveFileId ?? null) : null,
        yaRetirado: true,
      }
    }
    const pendiente = requierePapeleraDrive(archivo)
    await ctx.db.patch(archivo._id, {
      estado: 'retirado',
      driveSesionUrl: null,
      retiradoAt: Date.now(),
      retiradoPor: identity.subject,
      ...(pendiente ? { papeleraPendiente: true, papeleraIntentos: 0, papeleraError: null } : {}),
    })
    return {
      proveedor: archivo.proveedor,
      driveFileId: archivo.driveFileId ?? null,
      yaRetirado: false,
    }
  },
})

/** Marca completado el envío a la papelera de Drive tras respuesta 200 o 404 desde Next. */
export const confirmarPapeleraArchivo = mutation({
  args: { ...servidorArg, archivoId: v.id('archivos'), soloSinVincular: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const identity = await requireIdentity(ctx)
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo) return null
    exigirPermisoRetiro(identity, archivo, args.soloSinVincular)
    if (archivo.estado !== 'retirado' && archivo.estado !== 'fallido') return null
    await ctx.db.patch(archivo._id, { papeleraPendiente: false, papeleraAt: Date.now(), papeleraError: null })
    return null
  },
})

/** Registra un fallo transitorio al enviar a la papelera desde Next; queda pendiente para el cron. */
export const registrarErrorPapeleraArchivo = mutation({
  args: { ...servidorArg, archivoId: v.id('archivos'), error: v.string(), soloSinVincular: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const identity = await requireIdentity(ctx)
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo || !archivo.papeleraPendiente) return null
    exigirPermisoRetiro(identity, archivo, args.soloSinVincular)
    if (archivo.estado !== 'retirado' && archivo.estado !== 'fallido') return null
    const nuevosIntentos = (archivo.papeleraIntentos ?? 0) + 1
    const error = args.error.slice(0, 500)
    await ctx.db.patch(archivo._id, {
      papeleraIntentos: nuevosIntentos,
      papeleraError: error,
    })
    if (nuevosIntentos >= MAX_INTENTOS_PAPELERA) {
      console.error('[archivos:papelera] archivo agotó los intentos de envío a la papelera de Drive', {
        archivoId: archivo._id,
        driveFileId: archivo.driveFileId ?? null,
        estado: archivo.estado,
        intentos: nuevosIntentos,
        error,
      })
    }
    return null
  },
})

/**
 * M4: informa al subidor original si su archivo fue retirado o fallido por el cron de
 * limpieza (> 24 h sin vincular) para mostrar un mensaje claro en `infoArchivoSubido`.
 */
export const estadoArchivoSubido = query({
  args: { ...servidorArg, archivoId: v.id('archivos') },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) return null
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo || archivo.subidoPor !== identity.subject) return null
    return {
      estado: archivo.estado,
      caducado: esSubidaCaducadaPorCron(archivo),
    }
  },
})

/** Permiso de descarga: `null` si no existe, no está activo o el usuario no puede verlo. */
export const accesoArchivo = query({
  args: { ...servidorArg, archivoId: v.id('archivos') },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) return null
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo) return null
    const origen = await evaluarAccesoArchivo(ctx, identity, archivo)
    if (!origen) return null
    return {
      proveedor: archivo.proveedor,
      driveFileId: archivo.driveFileId ?? null,
      storageUrl: archivo.storageId ? await ctx.storage.getUrl(archivo.storageId) : null,
      nombre: archivo.nombre,
      mimeType: archivo.mimeType,
      tamano: archivo.tamano,
      // H3 (punto 2): solo permisos estables (gestor o dueño directo) son cacheables en Next.
      cacheable: origen === 'estable',
    }
  },
})

// ---------------------------------------------------------------------------
// F3: fase 2 de la migración (copia de Convex Storage a Drive desde Next).
// ---------------------------------------------------------------------------

/**
 * Archivos heredados (`proveedor: 'convex'`) aún sin copia en Drive. Solo administración.
 * F4 (#13): paginado con `cursor`, para que los fallos permanentes no bloqueen el resto.
 */
export const heredadosPendientesDeCopia = query({
  args: { ...servidorArg, limite: v.optional(v.number()), cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { limite = 20, cursor = null, servidor }) => {
    await exigirServidor(servidor)
    await requireAdminIdentity(ctx)
    const numItems = Math.min(Math.max(Math.trunc(limite), 1), 100)
    const pagina = await ctx.db
      .query('archivos')
      .withIndex('by_estado_and_subidoAt', (q) => q.eq('estado', 'activo'))
      .paginate({ cursor, numItems })
    const pendientes = []
    for (const archivo of pagina.page) {
      if (archivo.proveedor !== 'convex' || !archivo.storageId) continue
      pendientes.push({
        archivoId: archivo._id,
        nombre: archivo.nombre,
        mimeType: archivo.mimeType,
        tamano: archivo.tamano,
        rondaId: archivo.rondaId ?? null,
        entidadTipo: archivo.entidadTipo ?? null,
        storageUrl: await ctx.storage.getUrl(archivo.storageId),
      })
    }
    return { pendientes, revisados: pagina.page.length, cursor: pagina.isDone ? null : pagina.continueCursor }
  },
})

/** Cambia el proveedor a Drive tras copiar el binario. Conserva `storageId` para verificar o revertir. */
export const marcarCopiadoADrive = mutation({
  args: { ...servidorArg, archivoId: v.id('archivos'), driveFileId: v.string(), driveFolderId: v.string(), tamano: v.number() },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    await requireAdminIdentity(ctx)
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo || archivo.proveedor !== 'convex') throw new Error('El archivo no está pendiente de copia.')
    if (archivo.tamano !== args.tamano) throw new Error('El tamaño copiado no coincide con el original.')
    await ctx.db.patch(args.archivoId, { proveedor: 'drive', driveFileId: args.driveFileId, driveFolderId: args.driveFolderId })
  },
})
