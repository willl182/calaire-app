import { v } from 'convex/values'
import type { Id } from '../_generated/dataModel'
import { defineAgentMutation, defineAgentQuery } from './definitions'
import { requireAgentAdmin, writeAudit } from './shared'
import { FORMATOS_ARCHIVO_SUBIBLES } from '../sgc/shared'
import { exigirServidor, servidorArg } from '../archivos/servidor'

// F4 (#6 y punto 3): evidencias SGC de la API de agentes en Google Drive.
// Next (`src/server/agent-router/archivos.ts`) autentica la API key, sube o descarga
// con el servicio común y llama aquí con el secreto de servidor: un agente con API key
// no puede registrar un `driveFileId` arbitrario llamando a Convex directamente.

const TIPOS_EVIDENCIA = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'image/png',
  'image/jpeg',
]
export const TAMANO_MAXIMO_EVIDENCIA = 10 * 1024 * 1024

const subidorAgente = (email: string) => `agente:${email}`

/** Paso 1: valida la serie y crea el `archivo` pendiente. Devuelve el código de la ronda para la carpeta. */
export const crearArchivoEvidenciaDefinition = defineAgentMutation({
  args: { ...servidorArg, apiKey: v.string(), serieId: v.id('sgcEvidenciaSeries'), nombre: v.string(), mimeType: v.string(), tamano: v.number() },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const agent = await requireAgentAdmin(ctx, args.apiKey)
    const serie = await ctx.db.get(args.serieId)
    if (!serie) throw new Error('Serie de evidencia no encontrada.')
    if (!(FORMATOS_ARCHIVO_SUBIBLES as readonly string[]).includes(serie.formato)) throw new Error('Este formato no admite evidencia de archivo en Fase 1.')
    if (!TIPOS_EVIDENCIA.includes(args.mimeType)) throw new Error('Tipo de archivo no permitido.')
    if (!Number.isInteger(args.tamano) || args.tamano <= 0 || args.tamano > TAMANO_MAXIMO_EVIDENCIA) throw new Error('El archivo está vacío o excede el limite de 10 MB.')
    const nombre = args.nombre.trim()
    if (!nombre || nombre.length > 200) throw new Error('El nombre del archivo no es válido.')
    const ronda = await ctx.db.get(serie.rondaId)
    if (!ronda) throw new Error('Ronda no encontrada.')
    const archivoId = await ctx.db.insert('archivos', {
      proveedor: 'drive', driveFileId: null, driveFolderId: 'pendiente', storageId: null, nombre, mimeType: args.mimeType, tamano: args.tamano,
      rondaId: serie.rondaId, entidadTipo: 'sgcEvidenciaVersiones', entidadId: null, visibilidad: 'interna', rondaParticipanteId: null,
      estado: 'pendiente', subidoPor: subidorAgente(agent.email), subidoAt: Date.now(), driveSesionUrl: null, bytesRecibidos: 0,
    })
    return { archivoId, rondaCodigo: ronda.codigo }
  },
})

/** Paso 2: confirma el binario subido a Drive y registra la versión vigente de la evidencia. */
export const registrarEvidenciaArchivoDefinition = defineAgentMutation({
  args: {
    ...servidorArg,
    apiKey: v.string(),
    serieId: v.id('sgcEvidenciaSeries'),
    archivoId: v.id('archivos'),
    driveFileId: v.string(),
    driveFolderId: v.string(),
    tamano: v.number(),
    hash: v.union(v.string(), v.null()),
  },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const agent = await requireAgentAdmin(ctx, args.apiKey)
    const actor = agent.email
    const serie = await ctx.db.get(args.serieId)
    const archivo = await ctx.db.get(args.archivoId)
    if (!serie || !archivo || archivo.estado !== 'pendiente' || archivo.subidoPor !== subidorAgente(actor) || archivo.rondaId !== serie.rondaId) {
      throw new Error('La subida no existe o ya terminó.')
    }
    if (archivo.tamano !== args.tamano) throw new Error('El tamaño subido no coincide con el declarado.')
    if (!/^[A-Za-z0-9_-]{10,200}$/.test(args.driveFileId)) throw new Error('Identificador de Drive no válido.')
    const now = Date.now()
    const anteriores = await ctx.db.query('sgcEvidenciaVersiones').withIndex('by_serieId', (q) => q.eq('serieId', args.serieId)).collect()
    for (const anterior of anteriores.filter((v0) => v0.estado === 'vigente')) {
      await ctx.db.patch(anterior._id, { estado: 'reemplazada', updatedAt: now, updatedBy: actor })
    }
    const id = await ctx.db.insert('sgcEvidenciaVersiones', {
      serieId: args.serieId, rondaId: serie.rondaId, storageId: null, archivoId: args.archivoId, version: anteriores.length + 1, estado: 'vigente',
      fileName: archivo.nombre, contentType: archivo.mimeType, size: archivo.tamano, hash: args.hash, motivoRetiro: null,
      createdAt: now, createdBy: actor, updatedAt: now, updatedBy: actor,
    })
    await ctx.db.patch(args.archivoId, {
      driveFileId: args.driveFileId, driveFolderId: args.driveFolderId, bytesRecibidos: args.tamano, estado: 'activo', confirmadoAt: now, entidadId: id,
    })
    await writeAudit(ctx, { rondaId: serie.rondaId, actor, evento: 'sgc.evidencia.version_registrada', targetTipo: 'sgcEvidenciaVersiones', targetId: id })
    return id
  },
})

/**
 * Si el registro falla, Next intenta descartar el `pendiente`. Devuelve un estado
 * explícito para que Next solo mande el binario a la papelera cuando el descarte quedó
 * confirmado de forma inequívoca (nunca si `registrarEvidenciaArchivo` ya activó la versión).
 */
export const descartarArchivoEvidenciaDefinition = defineAgentMutation({
  args: {
    ...servidorArg,
    apiKey: v.string(),
    archivoId: v.id('archivos'),
    driveFileId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const agent = await requireAgentAdmin(ctx, args.apiKey)
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo || archivo.subidoPor !== subidorAgente(agent.email)) {
      return { descartado: false as const, motivo: 'no_encontrado' as const }
    }
    if (archivo.estado === 'activo') {
      return { descartado: false as const, motivo: 'ya_activo' as const }
    }
    if (archivo.estado === 'retirado' || archivo.estado === 'fallido') {
      return { descartado: true as const, yaDescartado: true as const }
    }
    const driveIdValido = args.driveFileId && /^[A-Za-z0-9_-]{10,200}$/.test(args.driveFileId)
      ? args.driveFileId
      : (archivo.driveFileId ?? null)
    await ctx.db.patch(args.archivoId, {
      estado: 'retirado',
      driveFileId: driveIdValido,
      driveSesionUrl: null,
      retiradoAt: Date.now(),
      retiradoPor: subidorAgente(agent.email),
      // Queda `papeleraPendiente: true` para reintento por el cron si Drive falla o si
      // la subida se completó justo antes del error (búsqueda por calaireArchivoId).
      papeleraPendiente: true,
      papeleraIntentos: 0,
      papeleraError: null,
    })
    return { descartado: true as const, yaDescartado: false as const }
  },
})

/** Marca completado el envío a papelera tras un descarte confirmado desde la API de agentes. */
export const confirmarPapeleraEvidenciaDefinition = defineAgentMutation({
  args: { ...servidorArg, apiKey: v.string(), archivoId: v.id('archivos') },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    const agent = await requireAgentAdmin(ctx, args.apiKey)
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo || archivo.subidoPor !== subidorAgente(agent.email)) return null
    if (archivo.estado !== 'retirado' && archivo.estado !== 'fallido') return null
    await ctx.db.patch(args.archivoId, { papeleraPendiente: false, papeleraAt: Date.now(), papeleraError: null })
    return null
  },
})

/** Descarga (punto 3): mismos scopes que `getDownloadUrl` (admin de agente); el binario lo sirve Next. */
export const accesoEvidenciaDefinition = defineAgentQuery({
  args: { ...servidorArg, apiKey: v.string(), evidenciaVersionId: v.id('sgcEvidenciaVersiones') },
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    await requireAgentAdmin(ctx, args.apiKey)
    const version = await ctx.db.get(args.evidenciaVersionId)
    if (!version) return null
    if (version.archivoId) {
      const archivo = await ctx.db.get(version.archivoId as Id<'archivos'>)
      if (!archivo || archivo.estado !== 'activo') return null
      return {
        archivoId: archivo._id,
        proveedor: archivo.proveedor,
        driveFileId: archivo.driveFileId ?? null,
        storageUrl: archivo.storageId ? await ctx.storage.getUrl(archivo.storageId) : null,
        nombre: archivo.nombre,
        mimeType: archivo.mimeType,
        tamano: archivo.tamano,
      }
    }
    if (!version.storageId) return null
    return {
      archivoId: null,
      proveedor: 'convex' as const,
      driveFileId: null,
      storageUrl: await ctx.storage.getUrl(version.storageId),
      nombre: version.fileName,
      mimeType: version.contentType,
      tamano: version.size,
    }
  },
})
