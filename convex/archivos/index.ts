import { v } from 'convex/values'
import type { Doc, Id } from '../_generated/dataModel'
import { mutation, query, type MutationCtx, type QueryCtx } from '../_generated/server'
import { isViewerIdentity, requireAdminIdentity, requireIdentity } from '../access'
import { identityRoles } from '../sgc/shared'
import { esRecursoVisibleParaParticipante } from '../../src/server/sgc/drive-visibility'
import { esTipoArchivoAdmitido, esUrlSesionDrive, TAMANO_MAXIMO_POR_DEFECTO } from '../../src/lib/archivos'
import { exigirServidor, servidorArg } from './servidor'
import { limpiarStorageIdDeEntidad, storageCompartidoSinCopiaVerificada, storageIdsUnicoOrigenEnDominio } from './migracion'

// F1 (DIAG 4.6): metadatos del objeto `archivo` común. El binario vive en Drive
// (o en Convex Storage para lo heredado). Estas funciones las llama SOLO el servidor
// de Next (`src/server/files.ts`) con el token del usuario y, desde F4, con el
// secreto `servidor` (ver `./servidor.ts`): el navegador no puede invocarlas.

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
  // F4 (#5): misma regla que la UI (no carpeta, publicado y no retirado/reemplazado/no_aplica).
  sgcDriveRecursos: async (ctx, archivo) => {
    const recurso = await ctx.db.get(archivo.entidadId as Id<'sgcDriveRecursos'>)
    const definitivo = recurso?.definitivo
    if (!recurso || !definitivo || !('archivoId' in definitivo) || definitivo.archivoId !== archivo._id) return false
    return esRecursoVisibleParaParticipante(recurso)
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

/** Regla de lectura: gestor (admin/staff) todo; participante solo lo suyo, lo público de su ronda o lo que su dominio publicó. */
export async function puedeVerArchivo(ctx: Ctx, identity: Identity, archivo: Doc<'archivos'>) {
  if (archivo.estado !== 'activo') return false
  if (isViewerIdentity(identity)) return true
  if (await documentoSgcPublicoParaConsulta(ctx, identity, archivo)) return true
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
  args: { ...servidorArg, archivoId: v.id('archivos'), driveSesionUrl: v.string() },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const { archivo } = await archivoDelSubidor(ctx, args.archivoId)
    // F4 (#2): solo URL de sesión de la API de subida de Google Drive (evita SSRF).
    if (!esUrlSesionDrive(args.driveSesionUrl)) throw new Error('La URL de sesión de subida no es válida.')
    await ctx.db.patch(archivo._id, { driveSesionUrl: args.driveSesionUrl, bytesRecibidos: 0 })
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
    if (args.bytesRecibidos < 0 || args.bytesRecibidos > archivo.tamano) throw new Error('Progreso de subida inválido.')
    await ctx.db.patch(archivo._id, { bytesRecibidos: args.bytesRecibidos })
  },
})

export const confirmarArchivo = mutation({
  args: { ...servidorArg, archivoId: v.id('archivos'), driveFileId: v.string(), tamano: v.number() },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const { archivo } = await archivoDelSubidor(ctx, args.archivoId)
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

/** Marca retirado y devuelve lo necesario para mandar el binario a la papelera. */
export const retirarArchivo = mutation({
  args: { ...servidorArg, archivoId: v.id('archivos'), soloSinVincular: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const identity = await requireIdentity(ctx)
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo) throw new Error('Archivo no encontrado.')
    // F4 (#4): quien no es gestor solo retira lo suyo que no esté vinculado a ningún
    // registro (subida pendiente o recién confirmada y aún sin usar).
    if (!isViewerIdentity(identity) && (archivo.subidoPor !== identity.subject || archivo.entidadId)) {
      throw new Error('Permisos insuficientes para retirar este archivo.')
    }
    // F4 (#17): descarte desde la UI tras un registro fallido: nunca algo ya vinculado.
    if (args.soloSinVincular && (archivo.entidadId || archivo.subidoPor !== identity.subject)) {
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
  args: { ...servidorArg, archivoId: v.id('archivos') },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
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
// F3 / Hito 4: fase 2 (copia a Drive) y fase 3 (borrado verificado de `_storage`).
// ---------------------------------------------------------------------------

const DRIVE_FILE_ID_REGEX = /^[A-Za-z0-9_-]{10,200}$/
export const RECLAMO_COPIA_TTL_MS = 10 * 60 * 1000
export const ANTIGUEDAD_MINIMA_DEPURACION_DIAS = 7

type CursorKeyset = { s: number; c: number; id: string }

function parsearCursorKeyset(cursor: string | null): CursorKeyset | null {
  if (!cursor) return null
  try {
    const parsed = JSON.parse(cursor) as Partial<CursorKeyset>
    if (typeof parsed.s === 'number' && typeof parsed.c === 'number' && typeof parsed.id === 'string') {
      return { s: parsed.s, c: parsed.c, id: parsed.id }
    }
  } catch {
    // cursor malformado
  }
  throw new Error('Cursor de paginación no válido.')
}

function serializarCursorKeyset(archivo: { subidoAt: number; _creationTime: number; _id: string }): string {
  return JSON.stringify({ s: archivo.subidoAt, c: archivo._creationTime, id: archivo._id })
}

function esPosteriorAlCursor(archivo: { subidoAt: number; _creationTime: number; _id: string }, after: CursorKeyset): boolean {
  if (archivo.subidoAt !== after.s) return archivo.subidoAt > after.s
  if (archivo._creationTime !== after.c) return archivo._creationTime > after.c
  return archivo._id > after.id
}

/**
 * Archivos heredados (`proveedor: 'convex'`) aún sin copia en Drive. Solo administración.
 * Paginado por keyset (`cursor`), con límite opcional de bytes acumulados (`maxBytes`),
 * resolución de `rondaCodigo`, detección de `sinBinario` y resumen agregado `porEntidad`.
 */
export const heredadosPendientesDeCopia = query({
  args: {
    ...servidorArg,
    limite: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
    maxBytes: v.optional(v.number()),
  },
  handler: async (ctx, { limite = 20, cursor = null, maxBytes, servidor }) => {
    await exigirServidor(servidor)
    await requireAdminIdentity(ctx)
    const numItems = Math.min(Math.max(Math.trunc(limite), 1), 100)
    const after = parsearCursorKeyset(cursor)
    const limiteBytes = typeof maxBytes === 'number' && Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : null

    // Lee un margen extra para saltar empates de `subidoAt` ya visitados y saber si hay página siguiente.
    const candidatos = await ctx.db
      .query('archivos')
      .withIndex('by_proveedor_estado_subidoAt', (q) =>
        after
          ? q.eq('proveedor', 'convex').eq('estado', 'activo').gte('subidoAt', after.s)
          : q.eq('proveedor', 'convex').eq('estado', 'activo'),
      )
      .take(numItems + 150)

    const pendientes: Array<{
      archivoId: Id<'archivos'>
      nombre: string
      mimeType: string
      tamano: number
      rondaId: Id<'rondas'> | null
      rondaCodigo: string | null
      entidadTipo: string | null
      storageUrl: string | null
      cursorItem: string
    }> = []
    const sinBinario: Array<{ archivoId: Id<'archivos'>; nombre: string; entidadTipo: string | null }> = []
    const porEntidad: Record<string, { pendientes: number; bytes: number; sinBinario: number }> = {}
    const rondasCache = new Map<Id<'rondas'>, string | null>()

    let revisados = 0
    let bytesAcumulados = 0
    let detenidoPorBytes = false
    let hayMas = false
    let ultimoCursor: string | null = cursor

    for (const archivo of candidatos) {
      if (after && !esPosteriorAlCursor(archivo, after)) continue
      if (!archivo.storageId) continue
      const cursorItem = serializarCursorKeyset(archivo)
      const meta = await ctx.db.system.get(archivo.storageId)
      const claveEntidad = archivo.entidadTipo ?? 'sin_entidad'

      if (!meta) {
        if (pendientes.length + sinBinario.length >= numItems) {
          hayMas = true
          break
        }
        revisados += 1
        sinBinario.push({ archivoId: archivo._id, nombre: archivo.nombre, entidadTipo: archivo.entidadTipo ?? null })
        const bucket = porEntidad[claveEntidad] ?? { pendientes: 0, bytes: 0, sinBinario: 0 }
        bucket.sinBinario += 1
        porEntidad[claveEntidad] = bucket
        ultimoCursor = cursorItem
        continue
      }

      if (pendientes.length >= numItems) {
        hayMas = true
        break
      }
      if (limiteBytes !== null && pendientes.length > 0 && bytesAcumulados + archivo.tamano > limiteBytes) {
        hayMas = true
        detenidoPorBytes = true
        break
      }

      let rondaCodigo: string | null = null
      if (archivo.rondaId) {
        if (rondasCache.has(archivo.rondaId)) {
          rondaCodigo = rondasCache.get(archivo.rondaId) ?? null
        } else {
          const ronda = await ctx.db.get(archivo.rondaId)
          rondaCodigo = ronda?.codigo ?? null
          rondasCache.set(archivo.rondaId, rondaCodigo)
        }
      }

      revisados += 1
      bytesAcumulados += archivo.tamano
      pendientes.push({
        archivoId: archivo._id,
        nombre: archivo.nombre,
        mimeType: archivo.mimeType,
        tamano: archivo.tamano,
        rondaId: archivo.rondaId ?? null,
        rondaCodigo,
        entidadTipo: archivo.entidadTipo ?? null,
        storageUrl: await ctx.storage.getUrl(archivo.storageId),
        cursorItem,
      })
      const bucket = porEntidad[claveEntidad] ?? { pendientes: 0, bytes: 0, sinBinario: 0 }
      bucket.pendientes += 1
      bucket.bytes += archivo.tamano
      porEntidad[claveEntidad] = bucket
      ultimoCursor = cursorItem
    }

    return {
      pendientes,
      sinBinario,
      porEntidad,
      bytesAcumulados,
      detenidoPorBytes,
      revisados,
      cursor: hayMas ? ultimoCursor : null,
    }
  },
})

/**
 * Reclama de forma atómica un archivo heredado antes de descargarlo y subirlo a Drive.
 * Evita que dos ejecuciones concurrentes de fase 2 dupliquen el binario en Drive.
 */
export const reclamarCopiaADrive = mutation({
  args: {
    ...servidorArg,
    archivoId: v.id('archivos'),
    ejecucionId: v.string(),
    ahora: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    await requireAdminIdentity(ctx)
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo || archivo.estado !== 'activo' || archivo.proveedor !== 'convex' || !archivo.storageId) {
      return { reclamado: false as const, motivo: 'no_pendiente' as const }
    }
    const now = args.ahora ?? Date.now()
    if (
      archivo.copiaReclamadaAt != null &&
      now - archivo.copiaReclamadaAt < RECLAMO_COPIA_TTL_MS &&
      archivo.copiaReclamadaPor &&
      archivo.copiaReclamadaPor !== args.ejecucionId
    ) {
      return { reclamado: false as const, motivo: 'en_curso' as const }
    }
    await ctx.db.patch(args.archivoId, {
      copiaReclamadaAt: now,
      copiaReclamadaPor: args.ejecucionId,
    })
    return { reclamado: true as const, motivo: null }
  },
})

/** Libera el reclamo si la copia falló antes de confirmar (permite reintento sin esperar TTL). */
export const liberarReclamoCopia = mutation({
  args: { ...servidorArg, archivoId: v.id('archivos'), ejecucionId: v.string() },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    await requireAdminIdentity(ctx)
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo || archivo.copiaReclamadaPor !== args.ejecucionId) return null
    await ctx.db.patch(args.archivoId, { copiaReclamadaAt: null, copiaReclamadaPor: null })
    return null
  },
})

/** Cambia el proveedor a Drive tras copiar y verificar el binario. Conserva `storageId` hasta fase 3. */
export const marcarCopiadoADrive = mutation({
  args: {
    ...servidorArg,
    archivoId: v.id('archivos'),
    driveFileId: v.string(),
    driveFolderId: v.string(),
    tamano: v.number(),
    ejecucionId: v.optional(v.string()),
    md5: v.optional(v.string()),
    sha256: v.optional(v.string()),
    ahora: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    await requireAdminIdentity(ctx)
    if (!DRIVE_FILE_ID_REGEX.test(args.driveFileId)) {
      throw new Error('Identificador de Drive no válido.')
    }
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo || archivo.estado !== 'activo' || archivo.proveedor !== 'convex' || !archivo.storageId) {
      throw new Error('El archivo no está pendiente de copia.')
    }
    if (args.ejecucionId !== undefined && archivo.copiaReclamadaPor !== args.ejecucionId) {
      throw new Error('La copia del archivo ya no pertenece a esta ejecución.')
    }
    if (archivo.tamano !== args.tamano) throw new Error('El tamaño copiado no coincide con el original.')
    const now = args.ahora ?? Date.now()
    await ctx.db.patch(args.archivoId, {
      proveedor: 'drive',
      driveFileId: args.driveFileId,
      driveFolderId: args.driveFolderId,
      copiaReclamadaAt: null,
      copiaReclamadaPor: null,
      copiadoADriveAt: now,
      ...(args.md5 ? { md5: args.md5 } : {}),
      ...(args.sha256 ? { sha256: args.sha256 } : {}),
    })
  },
})

/**
 * Fase 3 (borrado verificado de `_storage`): solo rol `admin` estricto, en seco por defecto.
 * Borra con `ctx.storage.delete` únicamente binarios cuyo `archivo` ya está activo en Drive,
 * cuenta con resumen verificado (MD5/SHA-256), supera la antigüedad mínima desde la copia y
 * no es referenciado por ningún otro registro como único origen.
 */
export const depurarStorageMigrado = mutation({
  args: {
    ...servidorArg,
    dryRun: v.optional(v.boolean()),
    limite: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
    antiguedadMinimaDias: v.optional(v.number()),
    ahora: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const identity = await requireAdminIdentity(ctx)
    if (!identityRoles(identity).includes('admin')) {
      throw new Error('Solo el rol admin puede depurar Convex Storage.')
    }
    const dryRun = args.dryRun !== false
    const antiguedadMinimaDias = args.antiguedadMinimaDias ?? ANTIGUEDAD_MINIMA_DEPURACION_DIAS
    if (!Number.isFinite(antiguedadMinimaDias) || antiguedadMinimaDias < 0) {
      throw new Error('antiguedadMinimaDias debe ser un número mayor o igual a 0.')
    }
    const antiguedadMinimaMs = antiguedadMinimaDias * 24 * 60 * 60 * 1000
    const now = args.ahora ?? Date.now()
    const numItems = Math.min(Math.max(Math.trunc(args.limite ?? 20), 1), 100)

    const pagina = await ctx.db
      .query('archivos')
      .withIndex('by_proveedor_estado_subidoAt', (q) => q.eq('proveedor', 'drive').eq('estado', 'activo'))
      .paginate({ cursor: args.cursor ?? null, numItems })

    const conStoragePendiente = pagina.page.filter((a) => a.storageId && !a.storageBorradoAt)
    const candidatosStorage = new Set<Id<'_storage'>>()
    for (const archivo of conStoragePendiente) {
      if (
        archivo.storageId &&
        archivo.driveFileId &&
        (archivo.md5 || archivo.sha256) &&
        typeof archivo.copiadoADriveAt === 'number' &&
        now - archivo.copiadoADriveAt >= antiguedadMinimaMs
      ) {
        candidatosStorage.add(archivo.storageId)
      }
    }

    const referenciadosEnDominio = await storageIdsUnicoOrigenEnDominio(ctx, candidatosStorage)

    const elegibles: Array<{
      archivoId: Id<'archivos'>
      storageId: Id<'_storage'>
      nombre: string
      entidadTipo: string | null
      tamano: number
      copiadoADriveAt: number
    }> = []
    const borrados: Array<Id<'archivos'>> = []
    const omitidos = {
      sinVerificacion: 0,
      antiguedadInsuficiente: 0,
      referenciadoComoUnicoOrigen: 0,
      sinBinarioStorage: 0,
    }
    const porEntidad: Record<string, { elegibles: number; borrados: number; bytes: number }> = {}
    let bytesRecuperables = 0

    for (const archivo of conStoragePendiente) {
      const storageId = archivo.storageId!
      if (!archivo.driveFileId || !(archivo.md5 || archivo.sha256) || typeof archivo.copiadoADriveAt !== 'number') {
        omitidos.sinVerificacion += 1
        continue
      }
      if (now - archivo.copiadoADriveAt < antiguedadMinimaMs) {
        omitidos.antiguedadInsuficiente += 1
        continue
      }
      if (
        referenciadosEnDominio.has(storageId) ||
        (await storageCompartidoSinCopiaVerificada(ctx, storageId, archivo._id))
      ) {
        omitidos.referenciadoComoUnicoOrigen += 1
        continue
      }

      const meta = await ctx.db.system.get(storageId)
      if (!meta) {
        omitidos.sinBinarioStorage += 1
        if (!dryRun) {
          await ctx.db.patch(archivo._id, { storageBorradoAt: now })
          await limpiarStorageIdDeEntidad(ctx, archivo)
        }
        continue
      }

      const claveEntidad = archivo.entidadTipo ?? 'sin_entidad'
      const bucket = porEntidad[claveEntidad] ?? { elegibles: 0, borrados: 0, bytes: 0 }
      bucket.elegibles += 1
      bucket.bytes += meta.size
      bytesRecuperables += meta.size

      if (dryRun) {
        elegibles.push({
          archivoId: archivo._id,
          storageId,
          nombre: archivo.nombre,
          entidadTipo: archivo.entidadTipo ?? null,
          tamano: meta.size,
          copiadoADriveAt: archivo.copiadoADriveAt,
        })
      } else {
        await ctx.storage.delete(storageId)
        await ctx.db.patch(archivo._id, { storageBorradoAt: now })
        await limpiarStorageIdDeEntidad(ctx, archivo)
        borrados.push(archivo._id)
        bucket.borrados += 1
      }
      porEntidad[claveEntidad] = bucket
    }

    const totalOmitidos =
      omitidos.sinVerificacion +
      omitidos.antiguedadInsuficiente +
      omitidos.referenciadoComoUnicoOrigen +
      omitidos.sinBinarioStorage

    return {
      fase: 3 as const,
      dryRun,
      antiguedadMinimaDias,
      revisados: pagina.page.length,
      elegibles: dryRun ? elegibles : [],
      borrados,
      omitidos,
      resumen: {
        elegibles: dryRun ? elegibles.length : borrados.length,
        borrados: borrados.length,
        bytesRecuperables,
        omitidos: totalOmitidos,
        porEntidad,
      },
      cursor: pagina.isDone ? null : pagina.continueCursor,
      terminado: pagina.isDone,
    }
  },
})
