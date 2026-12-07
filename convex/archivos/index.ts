import { v } from 'convex/values'
import type { PaginationResult } from 'convex/server'
import type { Doc, Id } from '../_generated/dataModel'
import { mutation, query, type MutationCtx, type QueryCtx } from '../_generated/server'
import { isViewerIdentity, requireAdminIdentity } from '../access'
import { definitivoSgcVisibleParaParticipante, identityRoles } from '../sgc/shared'
import { esTipoArchivoAdmitido, esUrlSesionDrive, TAMANO_MAXIMO_POR_DEFECTO } from '../../src/lib/archivos'
import { MAX_INTENTOS_PAPELERA } from './limpieza'
import { errorArchivo, exigirServidor, servidorArg } from './servidor'
import { esSubidaCaducadaPorCron, requierePapeleraDrive } from './vinculo'
import {
  esCopiaDriveConResumen,
  LIMITE_REFS_POR_INDICE,
  motivoStorageReferenciado,
  referenciaDominioArchivo,
  referenciaDominioStorage,
  referenciaEnlaceStorage,
  verificarReferenciasStorage,
  type UrlDeStorage,
} from './migracion'
import {
  CONFIRMACION_BORRAR_SIN_REFERENCIA,
  MAX_BYTES_ARCHIVO_MIGRACION,
  MAX_BYTES_MIGRACION_DRIVE,
  motivoCopiaDiscordante,
  normalizarSha256,
} from '../../src/lib/archivos-migracion'

// Los archivos nuevos viven en Drive y los binarios heredados pueden seguir en Convex Storage.
// Las operaciones de archivos de Next usan el token de usuario y el secreto de servidor.

type Ctx = QueryCtx | MutationCtx
type Identity = NonNullable<Awaited<ReturnType<QueryCtx['auth']['getUserIdentity']>>>
type OrigenPermisoArchivo = 'equipo' | 'participante'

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
  sgcDriveRecursos: async (ctx, archivo) => {
    const recurso = await ctx.db.get(archivo.entidadId as Id<'sgcDriveRecursos'>)
    const definitivo = recurso?.definitivo
    if (!recurso || recurso.rondaId !== archivo.rondaId || !definitivo || !('archivoId' in definitivo) || definitivo.archivoId !== archivo._id) return false
    return definitivoSgcVisibleParaParticipante(ctx, await ctx.db.get(recurso.rondaId), recurso)
  },
  // F3: informe general PT, visible al publicar los resultados.
  ptEvaluaciones: async (ctx, archivo) => {
    const evaluacion = await ctx.db.get(archivo.entidadId as Id<'ptEvaluaciones'>)
    return Boolean(evaluacion?.estado === 'publicada' && evaluacion.informeArchivoId === archivo._id)
  },
  sgcActasInicio: async (ctx, archivo) => {
    const acta = await ctx.db.get(archivo.entidadId as Id<'sgcActasInicio'>)
    if (!acta || acta.rondaId !== archivo.rondaId || acta.pdfArchivoId !== archivo._id) return false
    const [ronda, recursoF19] = await Promise.all([ctx.db.get(acta.rondaId), recursoF19DeRonda(ctx, acta.rondaId)])
    return definitivoSgcVisibleParaParticipante(ctx, ronda, recursoF19, acta)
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
 * cuando el documento es público (misma regla que `getDocumentoSgcVersionDescarga`).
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
 * Solo el equipo admite caché corta para ráfagas Range. Para participantes se
 * revalida el registro en cada descarga, incluidos sus propios archivos retirados.
 */
async function evaluarAccesoArchivo(
  ctx: Ctx,
  identity: Identity,
  archivo: Doc<'archivos'>,
): Promise<OrigenPermisoArchivo | null> {
  if (archivo.estado !== 'activo') return null
  if (isViewerIdentity(identity)) return 'equipo'
  // Los definitivos SGC heredan la publicación del dominio, incluso si el
  // registro de archivo conserva otra visibilidad.
  if (archivo.entidadTipo === 'sgcActasInicio' || archivo.entidadTipo === 'sgcDriveRecursos') {
    return (await publicadoParaParticipantes(ctx, identity, archivo)) ? 'participante' : null
  }
  if (archivo.visibilidad === 'participante') {
    if (!archivo.rondaParticipanteId) return null
    const participante = await ctx.db.get(archivo.rondaParticipanteId)
    return participante?.workosUserId === identity.subject ? 'participante' : null
  }
  if (archivo.visibilidad === 'publica') {
    // H3 (punto 5): `publica` exige `rondaId` y pertenencia a esa ronda; sin ronda, solo gestores.
    if (!archivo.rondaId) return null
    return (await esParticipanteDeRonda(ctx, archivo.rondaId, identity.subject)) ? 'participante' : null
  }
  if (await documentoSgcPublicoParaConsulta(ctx, identity, archivo)) return 'participante'
  return (await publicadoParaParticipantes(ctx, identity, archivo)) ? 'participante' : null
}

/** Regla de lectura: gestor (admin/staff) todo; participante solo lo suyo, lo público de su ronda o lo que su dominio publicó. */
export async function puedeVerArchivo(ctx: Ctx, identity: Identity, archivo: Doc<'archivos'>) {
  return (await evaluarAccesoArchivo(ctx, identity, archivo)) !== null
}

async function exigirIdentidadArchivo(ctx: Ctx) {
  const identity = await ctx.auth.getUserIdentity()
  if (!identity) throw errorArchivo(401, 'Inicie sesión para continuar.')
  return identity
}

async function archivoDelSubidor(ctx: Ctx, archivoId: Id<'archivos'>) {
  const identity = await exigirIdentidadArchivo(ctx)
  const archivo = await ctx.db.get(archivoId)
  if (!archivo || archivo.subidoPor !== identity.subject) throw errorArchivo(404, 'Subida no encontrada.')
  if (archivo.estado !== 'pendiente') throw errorArchivo(409, 'La subida ya no está pendiente.')
  return { identity, archivo }
}

function exigirPermisoRetiro(identity: Identity, archivo: Doc<'archivos'>, soloSinVincular?: boolean) {
  // F4 (#4): quien no es gestor solo retira lo suyo que no esté vinculado a ningún
  // registro (subida pendiente o recién confirmada y aún sin usar).
  if (!isViewerIdentity(identity) && (archivo.subidoPor !== identity.subject || archivo.entidadId)) {
    throw errorArchivo(403, 'Permisos insuficientes para retirar este archivo.')
  }
  // F4 (#17): descarte desde la UI tras un registro fallido: nunca algo ya vinculado.
  if (soloSinVincular && (archivo.entidadId || archivo.subidoPor !== identity.subject)) {
    throw errorArchivo(403, 'Permisos insuficientes para retirar este archivo.')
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
    const identity = await exigirIdentidadArchivo(ctx)
    // F4 (#1): defensa en profundidad, aunque solo llame el servidor.
    if (!esTipoArchivoAdmitido(args.mimeType)) throw errorArchivo(415, 'Este tipo de archivo no está permitido.')
    if (!Number.isInteger(args.tamano) || args.tamano <= 0 || args.tamano > TAMANO_MAXIMO_POR_DEFECTO) {
      throw errorArchivo(400, 'El tamaño del archivo no es válido.')
    }
    const nombre = args.nombre.trim()
    if (!nombre || nombre.length > 200) throw errorArchivo(400, 'El nombre del archivo no es válido.')
    let rondaId = args.rondaId ?? null
    if (args.visibilidad === 'participante' && !args.rondaParticipanteId) {
      throw errorArchivo(400, 'Un archivo de participante requiere rondaParticipanteId.')
    }
    if (args.visibilidad === 'publica' && !rondaId) {
      throw errorArchivo(400, 'Un archivo público de ronda requiere rondaId.')
    }
    if (!isViewerIdentity(identity)) {
      // Un participante solo sube archivos propios (visibles para él y el equipo).
      if (args.visibilidad !== 'participante' || !args.rondaParticipanteId) {
        throw errorArchivo(403, 'Permisos insuficientes para subir este archivo.')
      }
      const participante = await ctx.db.get(args.rondaParticipanteId)
      if (!participante || participante.workosUserId !== identity.subject) {
        throw errorArchivo(403, 'Permisos insuficientes para subir este archivo.')
      }
      if (rondaId && rondaId !== participante.rondaId) throw errorArchivo(403, 'Permisos insuficientes para subir este archivo.')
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
    if (!esUrlSesionDrive(args.driveSesionUrl)) throw errorArchivo(400, 'La URL de sesión de subida no es válida.')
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
      throw errorArchivo(400, 'Progreso de subida inválido.')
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
    const identity = await exigirIdentidadArchivo(ctx)
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo || archivo.subidoPor !== identity.subject) throw errorArchivo(404, 'Subida no encontrada.')
    if (archivo.estado === 'activo' && archivo.driveFileId === args.driveFileId && archivo.tamano === args.tamano) return
    if (archivo.estado !== 'pendiente') throw errorArchivo(409, 'La subida ya no está pendiente.')
    if (!/^[A-Za-z0-9_-]{10,200}$/.test(args.driveFileId)) throw errorArchivo(400, 'Identificador de Drive no válido.')
    if (args.tamano !== archivo.tamano) throw errorArchivo(400, 'El tamaño subido no coincide con el declarado.')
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
    const identity = await exigirIdentidadArchivo(ctx)
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo) throw errorArchivo(404, 'Archivo no encontrado.')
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
    const identity = await exigirIdentidadArchivo(ctx)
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
    const identity = await exigirIdentidadArchivo(ctx)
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
      storageUrl: archivo.proveedor === 'convex' && archivo.storageId ? await ctx.storage.getUrl(archivo.storageId) : null,
      nombre: archivo.nombre,
      mimeType: archivo.mimeType,
      tamano: archivo.tamano,
      cacheable: origen === 'equipo',
    }
  },
})

// ---------------------------------------------------------------------------
// Fase 2 (copia a Drive) y fase 3 (borrado verificado de `_storage`).
// ---------------------------------------------------------------------------

const DRIVE_FILE_ID_REGEX = /^[A-Za-z0-9_-]{10,200}$/
export const RECLAMO_COPIA_TTL_MS = 10 * 60 * 1000
export const ANTIGUEDAD_MINIMA_DEPURACION_DIAS = 7
export const MAX_LIMITE_DEPURACION = 20
const MAX_FILAS_ESCANEO_DEPURACION = 200

function coincidenResumes(
  regMd5: string | null | undefined,
  regSha256: string | null | undefined,
  verMd5: string | null | undefined,
  verSha256: string | null | undefined,
): boolean {
  const mReg = regMd5?.toLowerCase() ?? null
  const sReg = regSha256?.toLowerCase() ?? null
  const mVer = verMd5?.toLowerCase() ?? null
  const sVer = verSha256?.toLowerCase() ?? null
  const cmpMd5 = mReg !== null && mVer !== null ? mReg === mVer : null
  const cmpSha256 = sReg !== null && sVer !== null ? sReg === sVer : null
  if (cmpMd5 === false || cmpSha256 === false) return false
  return cmpMd5 === true || cmpSha256 === true
}

const PREFIJO_DIVISION = 'split:'

function rangoPaginaMigracion(cursor: string | null) {
  if (!cursor?.startsWith(PREFIJO_DIVISION)) return { cursor, endCursor: null }
  const [inicio, fin] = JSON.parse(cursor.slice(PREFIJO_DIVISION.length)) as [string | null, string]
  return { cursor: inicio, endCursor: fin }
}

function normalizarPaginaMigracion<T>(
  pagina: PaginationResult<T>,
  { cursor, endCursor }: ReturnType<typeof rangoPaginaMigracion>,
) {
  // SplitRecommended conserva una página completa. SplitRequired obliga a releer
  // desde el mismo inicio hasta splitCursor antes de avanzar. Una consulta Convex
  // permite un solo paginate(), así que el cursor opaco solicita esa lectura.
  if (pagina.pageStatus === 'SplitRequired') {
    const corte = pagina.splitCursor
    if (!corte || corte === cursor || corte === endCursor) {
      throw new Error('No se pudo dividir la página de migración sin saltar archivos.')
    }
    return { page: [], cursor: PREFIJO_DIVISION + JSON.stringify([cursor, corte]), terminado: false }
  }
  const siguiente = endCursor ?? (pagina.isDone ? null : pagina.continueCursor)
  return { page: pagina.page, cursor: siguiente, terminado: siguiente === null }
}

/**
 * Archivos heredados (`proveedor: 'convex'`) aún sin copia en Drive. Solo administración.
 * Paginado con `.paginate()` de Convex sobre `by_proveedor_estado_subidoAt` (exacto
 * incluso con cientos de empates en `subidoAt`, I1). El corte por bytes acumulados
 * lo aplica Next consumiendo páginas de este query sin perder ningún elemento.
 */
export const heredadosPendientesDeCopia = query({
  args: {
    ...servidorArg,
    limite: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, { limite = 20, cursor = null, servidor }) => {
    await exigirServidor(servidor)
    await requireAdminIdentity(ctx)
    const numItems = Math.min(Math.max(Math.trunc(limite), 1), 100)

    const rango = rangoPaginaMigracion(cursor)
    // El corte por bytes de la fase 2 vuelve a pedir un archivo por vez. Al
    // consultar sin filtros, numItems: 1 mantiene ese límite desde el mismo inicio.
    if (numItems === 1) rango.endCursor = null
    const pagina = normalizarPaginaMigracion(await ctx.db
      .query('archivos')
      .withIndex('by_proveedor_estado_subidoAt', (q) => q.eq('proveedor', 'convex').eq('estado', 'activo'))
      .paginate({ ...rango, numItems }), rango)

    const pendientes: Array<{
      archivoId: Id<'archivos'>
      nombre: string
      mimeType: string
      tamano: number
      rondaId: Id<'rondas'> | null
      rondaCodigo: string | null
      entidadTipo: string | null
      storageUrl: string | null
      superaLimiteTamano: boolean
    }> = []
    const sinBinario: Array<{ archivoId: Id<'archivos'>; nombre: string; entidadTipo: string | null }> = []
    const porEntidad: Record<string, { pendientes: number; bytes: number; sinBinario: number }> = {}
    const rondasCache = new Map<Id<'rondas'>, string | null>()

    let bytesAcumulados = 0
    let superaLimiteTamano = 0

    for (const archivo of pagina.page) {
      if (!archivo.storageId) continue
      const meta = await ctx.db.system.get(archivo.storageId)
      const claveEntidad = archivo.entidadTipo ?? 'sin_entidad'

      if (!meta) {
        sinBinario.push({ archivoId: archivo._id, nombre: archivo.nombre, entidadTipo: archivo.entidadTipo ?? null })
        const bucket = porEntidad[claveEntidad] ?? { pendientes: 0, bytes: 0, sinBinario: 0 }
        bucket.sinBinario += 1
        porEntidad[claveEntidad] = bucket
        continue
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

      const superaTope = archivo.tamano > MAX_BYTES_ARCHIVO_MIGRACION
      if (superaTope) superaLimiteTamano += 1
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
        superaLimiteTamano: superaTope,
      })
      const bucket = porEntidad[claveEntidad] ?? { pendientes: 0, bytes: 0, sinBinario: 0 }
      bucket.pendientes += 1
      bucket.bytes += archivo.tamano
      porEntidad[claveEntidad] = bucket
    }

    return {
      pendientes,
      sinBinario,
      porEntidad,
      bytesAcumulados,
      superaLimiteTamano,
      revisados: pagina.page.length,
      cursor: pagina.cursor,
      terminado: pagina.terminado,
    }
  },
})

/**
 * Relectura autoritativa del estado de un `archivo` en Convex (B2).
 * Permite a fase 2 distinguir entre una confirmación ya aplicada con respuesta perdida
 * y un fallo real antes de decidir si manda la copia de Drive a la papelera.
 */
export const estadoArchivoMigracion = query({
  args: { ...servidorArg, archivoId: v.id('archivos') },
  handler: async (ctx, { servidor, archivoId }) => {
    await exigirServidor(servidor)
    await requireAdminIdentity(ctx)
    const archivo = await ctx.db.get(archivoId)
    if (!archivo) return null
    return {
      estado: archivo.estado,
      proveedor: archivo.proveedor,
      driveFileId: archivo.driveFileId ?? null,
      copiaReclamadaPor: archivo.copiaReclamadaPor ?? null,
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
  },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    await requireAdminIdentity(ctx)
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo || archivo.estado !== 'activo' || archivo.proveedor !== 'convex' || !archivo.storageId) {
      return { reclamado: false as const, motivo: 'no_pendiente' as const }
    }
    const now = Date.now()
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

/**
 * Libera el reclamo si la copia falló antes de confirmar (permite reintento sin esperar TTL).
 * Con `traspasarA`, en la misma transacción pasa el reclamo a otro id: revoca una confirmación
 * en tránsito sin dejar que otra ejecución adopte la copia mientras se envía a la papelera.
 */
export const liberarReclamoCopia = mutation({
  args: { ...servidorArg, archivoId: v.id('archivos'), ejecucionId: v.string(), traspasarA: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    await requireAdminIdentity(ctx)
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo || archivo.proveedor !== 'convex' || archivo.copiaReclamadaPor !== args.ejecucionId) return false
    await ctx.db.patch(args.archivoId, {
      copiaReclamadaAt: args.traspasarA ? Date.now() : null,
      copiaReclamadaPor: args.traspasarA ?? null,
    })
    return true
  },
})

/**
 * Cambia el proveedor a Drive tras copiar y verificar el binario. Conserva `storageId` hasta fase 3.
 * Exige siempre `ejecucionId` coincidente con el reclamo activo (M1).
 */
export const marcarCopiadoADrive = mutation({
  args: {
    ...servidorArg,
    archivoId: v.id('archivos'),
    driveFileId: v.string(),
    driveFolderId: v.string(),
    tamano: v.number(),
    ejecucionId: v.string(),
    md5: v.optional(v.string()),
    sha256: v.optional(v.string()),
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
    if (!args.ejecucionId.trim() || archivo.copiaReclamadaPor !== args.ejecucionId) {
      throw new Error('La copia del archivo ya no pertenece a esta ejecución.')
    }
    if (archivo.tamano !== args.tamano) throw new Error('El tamaño copiado no coincide con el original.')
    const now = Date.now()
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

function datosVerificacionDrive(archivo: Doc<'archivos'> & { driveFileId: string }) {
  return {
    archivoId: archivo._id,
    driveFileId: archivo.driveFileId,
    nombre: archivo.nombre,
    entidadTipo: archivo.entidadTipo ?? null,
    tamano: archivo.tamano,
    md5: archivo.md5 ?? null,
    sha256: archivo.sha256 ?? null,
    copiadoADriveAt: archivo.copiadoADriveAt ?? null,
  }
}

async function grupoDepuracion(
  ctx: Ctx,
  storageId: Id<'_storage'>,
  copiadoAntesDe: number,
  urlDe: UrlDeStorage,
  comprobados?: ReadonlyMap<Id<'archivos'>, string | null>,
) {
  const referencias = await verificarReferenciasStorage(ctx, storageId, MAX_LIMITE_DEPURACION, urlDe, comprobados)
  if ('motivo' in referencias) return referencias

  const pendientes = referencias.archivos.filter((a) => a.storageId === storageId && a.storageBorradoAt == null)
  if (pendientes.some((a) => a.copiadoADriveAt == null || a.copiadoADriveAt > copiadoAntesDe)) {
    return { motivo: 'antiguedad_insuficiente' } as const
  }
  // Los retirados del grupo pierden el original con los activos: también cuentan la espera desde su retiro.
  if (referencias.inactivos.some((a) => a.retiradoAt == null || a.retiradoAt > copiadoAntesDe)) {
    return { motivo: 'antiguedad_insuficiente' } as const
  }
  const meta = await ctx.db.system.get(storageId)
  if (meta && pendientes.some((a) => a.tamano !== meta.size)) {
    return { motivo: 'tamano_distinto' } as const
  }
  const sha256Original = normalizarSha256(meta?.sha256)
  if (meta) {
    if (!sha256Original) return { motivo: 'original_sin_resumen' } as const
    // Cada copia se verifica contra su propio registro; aquí se exige además que contenga los
    // bytes del original. Una referencia mezclada no autoriza a borrarlo.
    for (const archivo of referencias.archivos) {
      const motivo = motivoCopiaDiscordante(sha256Original, [archivo.sha256, comprobados?.get(archivo._id)])
      // En la consulta previa Next todavía no ha pedido el SHA-256 a Drive; lo exige el borrado.
      if (motivo === 'referencia_discordante' || (motivo && comprobados)) {
        return { motivo, archivoDiscordante: archivo._id }
      }
    }
  }
  return { motivo: null, ...referencias, pendientes, meta, sha256Original }
}

/**
 * Fase 3 — Paso 1 (B1, B3, M3, M5): consulta en seco los candidatos elegibles en Convex
 * para depurar `_storage`. Nunca borra nada; Next debe verificar CADA candidato contra
 * la API de Google Drive antes de invocar `depurarStorageMigrado`.
 */
export const candidatosDepuracionStorage = query({
  args: {
    ...servidorArg,
    limite: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
    antiguedadMinimaDias: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    // Solo para comparar con enlaces persistidos: la URL no se devuelve.
    const urlDe: UrlDeStorage = (id) => ctx.storage.getUrl(id)
    const identity = await requireAdminIdentity(ctx)
    if (!identityRoles(identity).includes('admin')) {
      throw new Error('Solo el rol admin puede depurar Convex Storage.')
    }
    const antiguedadMinimaDias = args.antiguedadMinimaDias ?? ANTIGUEDAD_MINIMA_DEPURACION_DIAS
    if (!Number.isFinite(antiguedadMinimaDias) || antiguedadMinimaDias < 1) {
      throw new Error('antiguedadMinimaDias debe ser un número mayor o igual a 1.')
    }
    const antiguedadMinimaMs = antiguedadMinimaDias * 24 * 60 * 60 * 1000
    const now = Date.now()
    const numItems = Math.min(Math.max(Math.trunc(args.limite ?? 10), 1), MAX_LIMITE_DEPURACION)

    const rango = rangoPaginaMigracion(args.cursor ?? null)
    const pagina = normalizarPaginaMigracion(await ctx.db
      .query('archivos')
      .withIndex('by_proveedor_estado_subidoAt', (q) => q.eq('proveedor', 'drive').eq('estado', 'activo'))
      // Las filas nativas o ya depuradas consumen escaneo, pero no cupo de revalidación.
      .filter((q) => q.and(
        q.neq(q.field('storageId'), null),
        q.neq(q.field('storageId'), undefined),
        q.or(q.eq(q.field('storageBorradoAt'), null), q.eq(q.field('storageBorradoAt'), undefined)),
      ))
      .paginate({ ...rango, numItems, maximumRowsRead: MAX_FILAS_ESCANEO_DEPURACION }), rango)

    const candidatos: Array<ReturnType<typeof datosVerificacionDrive> & {
      storageId: Id<'_storage'>
      tamanoStorage: number | null
      sha256Storage: string | null
      archivosRequeridos: Array<ReturnType<typeof datosVerificacionDrive>>
      archivosPendientes: Array<Id<'archivos'>>
    }> = []
    const grupos = new Map<Id<'_storage'>, Awaited<ReturnType<typeof grupoDepuracion>>>()
    const candidatosReverificacion: Array<{
      archivoId: Id<'archivos'>
      storageId: Id<'_storage'>
      driveFileId: string
      nombre: string
      entidadTipo: string | null
      tamano: number
      tamanoStorage: number
      storageUrl: string | null
    }> = []
    const sinBinarioIds: Array<Id<'archivos'>> = []
    const bloqueadosDominio: Array<{
      archivoId: Id<'archivos'>
      storageId: Id<'_storage'>
      motivo: string
      archivoDiscordante?: Id<'archivos'>
    }> = []
    const omitidos = {
      sinVerificacion: 0,
      antiguedadInsuficiente: 0,
      referenciadoComoUnicoOrigen: 0,
      tamanoDistinto: 0,
      sinBinarioStorage: 0,
      referenciaDiscordante: 0,
    }
    let sinVerificacionPreHito4 = 0
    let superaLimiteTamano = 0

    for (const archivo of pagina.page) {
      const storageId = archivo.storageId!
      if (!esCopiaDriveConResumen(archivo) || typeof archivo.copiadoADriveAt !== 'number') {
        omitidos.sinVerificacion += 1
        if (archivo.driveFileId) {
          sinVerificacionPreHito4 += 1
          if (archivo.tamano > MAX_BYTES_MIGRACION_DRIVE) {
            superaLimiteTamano += 1
          } else {
            const metaRev = await ctx.db.system.get(storageId)
            if (metaRev && metaRev.size <= MAX_BYTES_MIGRACION_DRIVE) {
              candidatosReverificacion.push({
                archivoId: archivo._id,
                storageId,
                driveFileId: archivo.driveFileId,
                nombre: archivo.nombre,
                entidadTipo: archivo.entidadTipo ?? null,
                tamano: archivo.tamano,
                tamanoStorage: metaRev.size,
                storageUrl: await ctx.storage.getUrl(storageId),
              })
            }
          }
        }
        continue
      }
      if (now - archivo.copiadoADriveAt < antiguedadMinimaMs) {
        omitidos.antiguedadInsuficiente += 1
        continue
      }
      let grupo = grupos.get(storageId)
      if (!grupo) {
        grupo = await grupoDepuracion(ctx, storageId, now - antiguedadMinimaMs, urlDe)
        grupos.set(storageId, grupo)
      }
      if (grupo.motivo !== null) {
        if (grupo.motivo === 'antiguedad_insuficiente') omitidos.antiguedadInsuficiente += 1
        else if (grupo.motivo === 'tamano_distinto') omitidos.tamanoDistinto += 1
        else if ('archivoDiscordante' in grupo) omitidos.referenciaDiscordante += 1
        else omitidos.referenciadoComoUnicoOrigen += 1
        bloqueadosDominio.push({
          archivoId: archivo._id,
          storageId,
          motivo: grupo.motivo,
          ...('archivoDiscordante' in grupo ? { archivoDiscordante: grupo.archivoDiscordante } : {}),
        })
        continue
      }
      if (!grupo.meta) {
        omitidos.sinBinarioStorage += 1
        sinBinarioIds.push(archivo._id)
      }
      candidatos.push({
        ...datosVerificacionDrive(archivo),
        storageId,
        tamanoStorage: grupo.meta?.size ?? null,
        sha256Storage: grupo.sha256Original,
        archivosRequeridos: grupo.archivos.map(datosVerificacionDrive),
        archivosPendientes: grupo.pendientes.map((a) => a._id),
      })
    }

    return {
      revisados: pagina.page.length,
      antiguedadMinimaDias,
      candidatos,
      candidatosReverificacion,
      sinBinarioIds,
      bloqueadosDominio,
      omitidos,
      fueraDeAlcance: {
        sinVerificacionPreHito4,
        superaLimiteTamano,
      },
      cursor: pagina.cursor,
      terminado: pagina.terminado,
    }
  },
})

/**
 * M3 (reverificación explícita): guarda `md5`, `sha256` y `copiadoADriveAt` en un registro
 * copiado a Drive sin verificación completa, una vez que Next demostró coincidencia byte a byte
 * entre el binario en `_storage` y el objeto activo en Drive. Nunca borra `_storage`.
 */
export const registrarVerificacionDrive = mutation({
  args: {
    ...servidorArg,
    archivoId: v.id('archivos'),
    driveFileId: v.string(),
    tamanoVerificado: v.number(),
    md5: v.string(),
    sha256: v.string(),
  },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const identity = await requireAdminIdentity(ctx)
    if (!identityRoles(identity).includes('admin')) {
      throw new Error('Solo el rol admin puede registrar la verificación de Drive.')
    }
    const archivo = await ctx.db.get(args.archivoId)
    if (
      !archivo ||
      archivo.estado !== 'activo' ||
      archivo.proveedor !== 'drive' ||
      !archivo.storageId ||
      archivo.storageBorradoAt ||
      archivo.driveFileId !== args.driveFileId
    ) {
      throw new Error('El archivo no es elegible para reverificación.')
    }
    const meta = await ctx.db.system.get(archivo.storageId)
    if (!meta || meta.size !== args.tamanoVerificado || archivo.tamano !== args.tamanoVerificado) {
      throw new Error('El tamaño verificado no coincide con el original en Convex Storage.')
    }
    await ctx.db.patch(args.archivoId, {
      md5: args.md5,
      sha256: args.sha256,
      copiadoADriveAt: Date.now(),
    })
    return null
  },
})

/**
 * Fase 3 — Paso 3 (B1, B3, M4, M5): borrado verificado de binarios originales en `_storage`.
 * Solo rol `admin` estricto. Exige la lista `verificados` con comprobante de verificación
 * en Drive por archivo (driveFileId, tamaño, resumen y appProperty `calaireArchivoId`) y
 * REVALIDA en Convex todas las condiciones de elegibilidad e índices de dominio antes de
 * invocar `ctx.storage.delete`.
 * El comprobante es una declaración del servidor Next, autenticada por el secreto de
 * servidor y el rol admin. Entre comprobar Drive y borrar quedan unos segundos de margen.
 */
export const depurarStorageMigrado = mutation({
  args: {
    ...servidorArg,
    antiguedadMinimaDias: v.optional(v.number()),
    verificados: v.array(
      v.object({
        archivoId: v.id('archivos'),
        driveFileId: v.string(),
        tamanoVerificado: v.number(),
        md5Verificado: v.optional(v.union(v.string(), v.null())),
        sha256Verificado: v.optional(v.union(v.string(), v.null())),
        appPropertyArchivoId: v.string(),
      }),
    ),
    storageIds: v.optional(v.array(v.id('_storage'))),
    sinBinarioIds: v.optional(v.array(v.id('archivos'))), // Compatibilidad: sin comprobante no autoriza escrituras.
  },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    // Solo para comparar con enlaces persistidos: la URL no se devuelve.
    const urlDe: UrlDeStorage = (id) => ctx.storage.getUrl(id)
    const identity = await requireAdminIdentity(ctx)
    if (!identityRoles(identity).includes('admin')) {
      throw new Error('Solo el rol admin puede depurar Convex Storage.')
    }
    const antiguedadMinimaDias = args.antiguedadMinimaDias ?? ANTIGUEDAD_MINIMA_DEPURACION_DIAS
    if (!Number.isFinite(antiguedadMinimaDias) || antiguedadMinimaDias < 1) {
      throw new Error('antiguedadMinimaDias debe ser un número mayor o igual a 1.')
    }
    if (
      args.verificados.length > MAX_LIMITE_DEPURACION ||
      (args.storageIds?.length ?? 0) > MAX_LIMITE_DEPURACION ||
      (args.sinBinarioIds?.length ?? 0) > MAX_LIMITE_DEPURACION
    ) {
      throw new Error(`El lote de depuración admite máximo ${MAX_LIMITE_DEPURACION} archivos por invocación.`)
    }
    const antiguedadMinimaMs = antiguedadMinimaDias * 24 * 60 * 60 * 1000
    const now = Date.now()

    const borrados: Array<Id<'archivos'>> = []
    const sinBinarioIds: Array<Id<'archivos'>> = []
    const rechazadosRevalidacion: Array<{ archivoId: Id<'archivos'>; motivo: string }> = []
    const omitidos = {
      sinVerificacion: 0,
      antiguedadInsuficiente: 0,
      referenciadoComoUnicoOrigen: 0,
      tamanoDistinto: 0,
      sinBinarioStorage: 0,
      referenciaDiscordante: 0,
    }
    const porEntidad: Record<string, { elegibles: number; borrados: number; bytes: number }> = {}
    const comprobados = new Map<Id<'archivos'>, string | null>()
    const objetivos = new Map<Id<'_storage'>, Array<Id<'archivos'>>>()
    const storageIds = args.storageIds ? new Set(args.storageIds) : null
    let bytesRecuperables = 0

    for (const item of args.verificados) {
      const archivo = await ctx.db.get(item.archivoId)
      if (!esCopiaDriveConResumen(archivo) ||
        item.driveFileId !== archivo.driveFileId ||
        item.appPropertyArchivoId !== archivo._id ||
        item.tamanoVerificado !== archivo.tamano ||
        !coincidenResumes(archivo.md5, archivo.sha256, item.md5Verificado, item.sha256Verificado)
      ) {
        omitidos.sinVerificacion += 1
        rechazadosRevalidacion.push({ archivoId: item.archivoId, motivo: 'comprobante_invalido' })
        continue
      }
      comprobados.set(archivo._id, item.sha256Verificado ?? null)
      if (archivo.storageId && archivo.storageBorradoAt == null && (!storageIds || storageIds.has(archivo.storageId))) {
        const ids = objetivos.get(archivo.storageId) ?? []
        ids.push(archivo._id)
        objetivos.set(archivo.storageId, ids)
      }
    }

    for (const [storageId, objetivosIds] of objetivos) {
      const grupo = await grupoDepuracion(ctx, storageId, now - antiguedadMinimaMs, urlDe, comprobados)
      const { motivo } = grupo
      if (motivo !== null) {
        for (const archivoId of new Set(objetivosIds)) {
          if (motivo === 'antiguedad_insuficiente') omitidos.antiguedadInsuficiente += 1
          else if (motivo === 'tamano_distinto') omitidos.tamanoDistinto += 1
          else if ('archivoDiscordante' in grupo) omitidos.referenciaDiscordante += 1
          else omitidos.referenciadoComoUnicoOrigen += 1
          rechazadosRevalidacion.push({ archivoId, motivo })
        }
        continue
      }

      if (grupo.meta) {
        await ctx.storage.delete(storageId)
        bytesRecuperables += grupo.meta.size
      }
      for (const { id, campo } of grupo.referenciasDominio) {
        await ctx.db.patch(id, { [campo]: null })
      }
      for (const archivo of grupo.inactivos) {
        await ctx.db.patch(archivo._id, { storageId: null, storageBorradoAt: archivo.storageBorradoAt ?? now })
      }
      for (const [i, archivo] of grupo.pendientes.entries()) {
        await ctx.db.patch(archivo._id, { storageBorradoAt: now })
        if (!grupo.meta) {
          omitidos.sinBinarioStorage += 1
          sinBinarioIds.push(archivo._id)
          continue
        }
        borrados.push(archivo._id)
        const claveEntidad = archivo.entidadTipo ?? 'sin_entidad'
        const bucket = porEntidad[claveEntidad] ?? { elegibles: 0, borrados: 0, bytes: 0 }
        bucket.elegibles += 1
        bucket.borrados += 1
        if (i === 0) bucket.bytes += grupo.meta.size
        porEntidad[claveEntidad] = bucket
      }
    }

    return { borrados, sinBinarioIds, rechazadosRevalidacion, omitidos, bytesRecuperables, porEntidad }
  },
})

async function exigirRolAdmin(ctx: Ctx) {
  const identity = await requireAdminIdentity(ctx)
  if (!identityRoles(identity).includes('admin')) throw new Error('Solo el rol admin puede ejecutar la migración de archivos.')
}

function antiguedadEnMs(dias = ANTIGUEDAD_MINIMA_DEPURACION_DIAS) {
  if (!Number.isFinite(dias) || dias < 1) throw new Error('antiguedadMinimaDias debe ser un número mayor o igual a 1.')
  return dias * 24 * 60 * 60 * 1000
}

/**
 * Fase 3, originales de archivos `retirado` o `fallido`. Si nadie más depende del binario se borra
 * sin copia: el archivo ya se retiró. No se toca si algún registro activo o pendiente lo usa, si
 * una fila de dominio lo referencia por `storageId`, por enlace persistido o (B3) por el `archivoId`
 * de alguno de sus registros retirados, o si no se pudo completar alguna de esas búsquedas.
 * En seco por defecto. Cada binario se evalúa una sola vez, en la página de su registro
 * representante (el de menor `_id` entre los retirados y fallidos que lo conservan).
 */
export const depurarStorageInactivo = mutation({
  args: {
    ...servidorArg,
    estado: v.union(v.literal('retirado'), v.literal('fallido')),
    dryRun: v.optional(v.boolean()),
    limite: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
    antiguedadMinimaDias: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    // Solo para comparar con enlaces persistidos: la URL no se devuelve.
    const urlDe: UrlDeStorage = (id) => ctx.storage.getUrl(id)
    await exigirRolAdmin(ctx)
    const dryRun = args.dryRun ?? true
    const now = Date.now()
    const retiradoAntesDe = now - antiguedadEnMs(args.antiguedadMinimaDias)
    const numItems = Math.min(Math.max(Math.trunc(args.limite ?? 10), 1), MAX_LIMITE_DEPURACION)
    const rango = rangoPaginaMigracion(args.cursor ?? null)
    const pagina = normalizarPaginaMigracion(await ctx.db
      .query('archivos')
      .withIndex('by_estado_and_subidoAt', (q) => q.eq('estado', args.estado))
      .filter((q) => q.and(
        q.neq(q.field('storageId'), null),
        q.neq(q.field('storageId'), undefined),
        q.or(q.eq(q.field('storageBorradoAt'), null), q.eq(q.field('storageBorradoAt'), undefined)),
      ))
      .paginate({ ...rango, numItems, maximumRowsRead: MAX_FILAS_ESCANEO_DEPURACION }), rango)

    const originales: Array<{ storageId: Id<'_storage'>; archivoIds: Array<Id<'archivos'>>; nombre: string; tamano: number | null }> = []
    const bloqueados: Array<{ storageId: Id<'_storage'>; archivoId: Id<'archivos'>; motivo: string }> = []
    const vistos = new Set<Id<'_storage'>>()
    let bytesRecuperables = 0

    for (const archivo of pagina.page) {
      const storageId = archivo.storageId!
      if (vistos.has(storageId)) continue
      const registros = await ctx.db
        .query('archivos')
        .withIndex('by_storageId', (q) => q.eq('storageId', storageId))
        .take(LIMITE_REFS_POR_INDICE + 1)
      // Representante determinista: el ensayo en seco no cuenta dos veces un binario compartido.
      const representante = registros
        .filter((a) => (a.estado === 'retirado' || a.estado === 'fallido') && a.storageBorradoAt == null)
        .map((a) => a._id)
        .sort()[0]
      if (registros.length <= LIMITE_REFS_POR_INDICE && representante !== undefined && representante !== archivo._id) continue
      // N4: se marca visto solo al procesar al representante; si llega después en la misma página no se omite.
      vistos.add(storageId)
      let motivo: string | null =
        registros.length > LIMITE_REFS_POR_INDICE ? 'busqueda_incompleta:archivos'
        : registros.some((a) => a.estado !== 'retirado' && a.estado !== 'fallido') ? 'compartido_con_archivo_vigente'
        // Sin fecha de retiro no se puede acreditar la espera.
        : registros.some((a) => a.retiradoAt === undefined || a.retiradoAt === null || a.retiradoAt > retiradoAntesDe) ? 'antiguedad_insuficiente'
        : await referenciaDominioStorage(ctx, storageId).then((r) => r && `referenciado_por_dominio:${r}`)
      // B3: una fila de dominio puede seguir apuntando al registro retirado por su `archivoId`.
      for (const registro of registros) {
        if (motivo) break
        motivo = await referenciaDominioArchivo(ctx, registro._id)
      }
      motivo ??= await referenciaEnlaceStorage(ctx, storageId, urlDe)
      if (motivo) {
        bloqueados.push({ storageId, archivoId: archivo._id, motivo })
        continue
      }
      const meta = await ctx.db.system.get(storageId)
      originales.push({ storageId, archivoIds: registros.map((a) => a._id), nombre: archivo.nombre, tamano: meta?.size ?? null })
      bytesRecuperables += meta?.size ?? 0
      if (dryRun) continue
      if (meta) await ctx.storage.delete(storageId)
      for (const a of registros) await ctx.db.patch(a._id, { storageId: null, storageBorradoAt: now })
    }

    return { dryRun, revisados: pagina.page.length, originales, bloqueados, bytesRecuperables, cursor: pagina.cursor, terminado: pagina.terminado }
  },
})

/**
 * Inventario de binarios de `_storage` sin referencia. SOLO LECTURA: no ofrece ningún modo que
 * borre. Clasifica cada binario de la página en:
 * - `sinReferencia`: ningún registro `archivos`, campo de dominio indexado ni enlace persistido lo
 *   referencia. Es una lista para revisión humana, no una autorización: el inventario no sabe por
 *   qué ni cuándo quedó suelto (puede ser un PDF firmado de una versión anterior).
 * - `referenciadosPorEnlace`: solo lo referencia un enlace persistido (B1).
 * - `noClasificables`: la comprobación de enlaces no se pudo completar; nunca es candidato.
 * El borrado va aparte, por identificador aprobado (`borrarStorageSinReferencia`).
 */
export const inventarioStorage = query({
  args: {
    ...servidorArg,
    limite: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    // Solo para comparar con enlaces persistidos: la URL no se devuelve.
    const urlDe: UrlDeStorage = (id) => ctx.storage.getUrl(id)
    await exigirRolAdmin(ctx)
    const numItems = Math.min(Math.max(Math.trunc(args.limite ?? 20), 1), 50)
    const rango = rangoPaginaMigracion(args.cursor ?? null)
    const pagina = normalizarPaginaMigracion(await ctx.db.system.query('_storage').paginate({ ...rango, numItems }), rango)

    type Binario = { storageId: Id<'_storage'>; tamano: number; tipo: string | null; creadoAt: number; sha256: string | null }
    const sinReferencia: Binario[] = []
    const referenciadosPorEnlace: Array<Binario & { referencia: string }> = []
    const noClasificables: Array<Binario & { motivo: string }> = []
    let bytesSinReferencia = 0
    for (const binario of pagina.page) {
      const registro = await ctx.db.query('archivos').withIndex('by_storageId', (q) => q.eq('storageId', binario._id)).first()
      if (registro || (await referenciaDominioStorage(ctx, binario._id))) continue
      const datos: Binario = {
        storageId: binario._id,
        tamano: binario.size,
        tipo: binario.contentType ?? null,
        creadoAt: binario._creationTime,
        sha256: normalizarSha256(binario.sha256),
      }
      const enlace = await referenciaEnlaceStorage(ctx, binario._id, urlDe)
      if (enlace?.startsWith('referenciado_por_enlace:')) referenciadosPorEnlace.push({ ...datos, referencia: enlace })
      else if (enlace) noClasificables.push({ ...datos, motivo: enlace })
      else {
        sinReferencia.push(datos)
        bytesSinReferencia += binario.size
      }
    }
    return {
      soloLectura: true as const,
      revisados: pagina.page.length,
      sinReferencia,
      referenciadosPorEnlace,
      noClasificables,
      bytesSinReferencia,
      cursor: pagina.cursor,
      terminado: pagina.terminado,
    }
  },
})

export const MAX_BORRADO_SIN_REFERENCIA = 20

/**
 * Borra binarios de `_storage` sin referencia que el operador aprobó UNO POR UNO por su
 * identificador tras revisar el inventario. Solo rol `admin` estricto con secreto de servidor; en
 * seco por defecto; el real exige la confirmación literal. Revalida cada id en esta transacción
 * (existe, antigüedad mínima de creación y ninguna referencia por registro, índice de dominio ni
 * enlace persistido) antes de `ctx.storage.delete`. Devuelve el resultado por identificador.
 */
export const borrarStorageSinReferencia = mutation({
  args: {
    ...servidorArg,
    storageIds: v.array(v.id('_storage')),
    dryRun: v.optional(v.boolean()),
    confirmacion: v.optional(v.string()),
    antiguedadMinimaDias: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    // Solo para comparar con enlaces persistidos: la URL no se devuelve.
    const urlDe: UrlDeStorage = (id) => ctx.storage.getUrl(id)
    await exigirRolAdmin(ctx)
    const dryRun = args.dryRun ?? true
    if (!dryRun && args.confirmacion !== CONFIRMACION_BORRAR_SIN_REFERENCIA) {
      throw new Error('Falta la confirmación explícita para borrar binarios sin referencia.')
    }
    const ids = [...new Set(args.storageIds)]
    if (ids.length === 0 || ids.length > MAX_BORRADO_SIN_REFERENCIA) {
      throw new Error(`Envíe entre 1 y ${MAX_BORRADO_SIN_REFERENCIA} identificadores aprobados por llamada.`)
    }
    const creadoAntesDe = Date.now() - antiguedadEnMs(args.antiguedadMinimaDias)
    const resultados: Array<
      | { storageId: Id<'_storage'>; resultado: 'borrado' | 'borrable'; tamano: number }
      | { storageId: Id<'_storage'>; resultado: 'rechazado'; motivo: string }
    > = []
    for (const storageId of ids) {
      const meta = await ctx.db.system.get(storageId)
      const motivo = !meta ? 'no_existe'
        : meta._creationTime > creadoAntesDe ? 'antiguedad_insuficiente'
        : await motivoStorageReferenciado(ctx, storageId, urlDe)
      if (motivo || !meta) {
        resultados.push({ storageId, resultado: 'rechazado', motivo: motivo ?? 'no_existe' })
        continue
      }
      if (!dryRun) await ctx.storage.delete(storageId)
      resultados.push({ storageId, resultado: dryRun ? 'borrable' : 'borrado', tamano: meta.size })
    }
    return { dryRun, resultados }
  },
})

/** Datos que Next necesita para acreditar la identidad de un binario de Drive antes de fijar su vínculo. */
async function datosVinculo(ctx: Ctx, archivo: Doc<'archivos'>) {
  const { driveFileId = null } = archivo
  const mismoBinario = driveFileId
    ? await ctx.db.query('archivos').withIndex('by_driveFileId', (q) => q.eq('driveFileId', driveFileId)).take(LIMITE_REFS_POR_INDICE + 1)
    : []
  return {
    archivoId: archivo._id,
    nombre: archivo.nombre,
    tamano: archivo.tamano,
    driveFileId,
    driveFolderId: archivo.driveFolderId ?? null,
    subidoAt: archivo.subidoAt,
    confirmadoAt: archivo.confirmadoAt ?? null,
    md5: archivo.md5 ?? null,
    sha256: archivo.sha256 ?? null,
    // B4: cualquier otro registro con el mismo binario, en cualquier estado, impide acreditarlo.
    compartido: mismoBinario.length > LIMITE_REFS_POR_INDICE || mismoBinario.some((a) => a._id !== archivo._id),
  }
}

/** Prefijo del reclamo de la reconciliación de vínculos; comparte campos con el de la fase 2. */
const PREFIJO_RECLAMO_VINCULO = 'vinculo:'

/**
 * N2: exclusión entre ejecuciones concurrentes de la reconciliación de vínculos. Reclama un archivo
 * activo de Drive antes de releerlo y escribir su `calaireArchivoId`; caduca por
 * `RECLAMO_COPIA_TTL_MS` si la ejecución muere. Usa los campos `copiaReclamada*`, que solo tienen
 * valor en registros `proveedor: 'convex'` (la fase 2 los limpia al pasar a Drive).
 */
export const reclamarVinculoDrive = mutation({
  args: { ...servidorArg, archivoId: v.id('archivos'), ejecucionId: v.string() },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    await exigirRolAdmin(ctx)
    const ejecucion = `${PREFIJO_RECLAMO_VINCULO}${args.ejecucionId}`
    const archivo = await ctx.db.get(args.archivoId)
    if (!args.ejecucionId.trim() || !archivo || archivo.estado !== 'activo' || archivo.proveedor !== 'drive') {
      return { reclamado: false as const, motivo: 'no_elegible' as const }
    }
    const now = Date.now()
    if (
      archivo.copiaReclamadaAt != null &&
      now - archivo.copiaReclamadaAt < RECLAMO_COPIA_TTL_MS &&
      archivo.copiaReclamadaPor &&
      archivo.copiaReclamadaPor !== ejecucion
    ) {
      return { reclamado: false as const, motivo: 'en_curso' as const }
    }
    await ctx.db.patch(args.archivoId, { copiaReclamadaAt: now, copiaReclamadaPor: ejecucion })
    return { reclamado: true as const, motivo: null }
  },
})

/** Libera el reclamo de `reclamarVinculoDrive` si sigue siendo de esta ejecución. */
export const liberarReclamoVinculo = mutation({
  args: { ...servidorArg, archivoId: v.id('archivos'), ejecucionId: v.string() },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    await exigirRolAdmin(ctx)
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo || archivo.proveedor !== 'drive' || archivo.copiaReclamadaPor !== `${PREFIJO_RECLAMO_VINCULO}${args.ejecucionId}`) return false
    await ctx.db.patch(args.archivoId, { copiaReclamadaAt: null, copiaReclamadaPor: null })
    return true
  },
})

/**
 * Archivos activos de Drive cuyo vínculo `calaireArchivoId` debe comprobar Next contra la API de
 * Drive. Con `archivoIds` (aprobación explícita del operador, máx. 20) devuelve solo esos.
 */
export const vinculosDrivePorReconciliar = query({
  args: {
    ...servidorArg,
    limite: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
    archivoIds: v.optional(v.array(v.id('archivos'))),
  },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    await exigirRolAdmin(ctx)
    if (args.archivoIds) {
      const ids = [...new Set(args.archivoIds)]
      if (ids.length === 0 || ids.length > MAX_LIMITE_DEPURACION) {
        throw new Error(`Envíe entre 1 y ${MAX_LIMITE_DEPURACION} archivos aprobados por llamada.`)
      }
      const archivos = []
      const noElegibles: Array<Id<'archivos'>> = []
      for (const id of ids) {
        const archivo = await ctx.db.get(id)
        if (!archivo || archivo.estado !== 'activo' || archivo.proveedor !== 'drive') noElegibles.push(id)
        else archivos.push(await datosVinculo(ctx, archivo))
      }
      return { archivos, noElegibles, cursor: null, terminado: true }
    }
    const numItems = Math.min(Math.max(Math.trunc(args.limite ?? 20), 1), 50)
    const rango = rangoPaginaMigracion(args.cursor ?? null)
    const pagina = normalizarPaginaMigracion(await ctx.db
      .query('archivos')
      .withIndex('by_proveedor_estado_subidoAt', (q) => q.eq('proveedor', 'drive').eq('estado', 'activo'))
      .paginate({ ...rango, numItems }), rango)
    const archivos = []
    for (const archivo of pagina.page) archivos.push(await datosVinculo(ctx, archivo))
    return { archivos, noElegibles: [] as Array<Id<'archivos'>>, cursor: pagina.cursor, terminado: pagina.terminado }
  },
})
