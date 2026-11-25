import { v } from 'convex/values'
import { internalMutation, internalQuery, mutation, query } from '../_generated/server'
import { internal } from '../_generated/api'
import { requireAdminIdentity, requireParticipantForRonda } from '../access'
import { writeAudit } from '../sgc/shared'
import { urlDeRef } from '../archivos/vinculo'

export const getGenerationData = internalQuery({
  args: { certificateId: v.id('ptCertificados') },
  handler: async (ctx, { certificateId }) => {
    const certificate = await ctx.db.get(certificateId)
    if (!certificate) return null
    const [ronda, participant] = await Promise.all([ctx.db.get(certificate.rondaId), ctx.db.get(certificate.rondaParticipanteId)])
    if (!ronda || !participant) return null
    const directory = participant.directorioParticipanteId ? await ctx.db.get(participant.directorioParticipanteId) : null
    const scores = await ctx.db.query('ptScores').withIndex('by_rondaParticipanteId', (q) => q.eq('rondaParticipanteId', participant._id)).take(2000)
    const pollutants = new Set<string>()
    for (const score of scores.filter((row) => row.rondaId === ronda._id)) { const item = await ctx.db.get(score.ptItemId); if (item) pollutants.add(item.contaminante) }
    return { certificate, ronda: { codigo: ronda.codigo, nombre: ronda.nombre }, participantCode: participant.participantCode ?? 'Sin código', laboratory: directory?.nombreLaboratorio ?? participant.email, pollutants: [...pollutants] }
  },
})

export const markGenerating = internalMutation({
  args: { certificateId: v.id('ptCertificados') },
  handler: async (ctx, { certificateId }) => {
    const row = await ctx.db.get(certificateId)
    if (!row || row.estado === 'generado') return false
    await ctx.db.patch(certificateId, { estado: 'generando', intentos: row.intentos + 1, error: null, updatedAt: Date.now() })
    return true
  },
})

/** F4: solo registra fallos; el certificado generado se guarda en Drive con `markResultDrive`. */
export const markFailed = internalMutation({
  args: { certificateId: v.id('ptCertificados'), error: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.certificateId, { estado: 'fallido', error: args.error, updatedAt: Date.now() })
  },
})

/**
 * F4: registro `pendiente` del certificado antes de subirlo, para que el binario de
 * Drive lleve `appProperties.calaireArchivoId`. Si la subida falla, el cron de
 * subidas abandonadas lo marca como fallido.
 */
export const crearArchivoCertificado = internalMutation({
  args: { certificateId: v.id('ptCertificados'), nombre: v.string(), tamano: v.number(), driveFolderId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.certificateId)
    if (!row) throw new Error('Certificado no encontrado.')
    return ctx.db.insert('archivos', {
      proveedor: 'drive',
      driveFileId: null,
      driveFolderId: args.driveFolderId,
      storageId: null,
      nombre: args.nombre,
      mimeType: 'application/pdf',
      tamano: args.tamano,
      rondaId: row.rondaId,
      entidadTipo: 'ptCertificados',
      entidadId: row._id,
      visibilidad: 'participante',
      rondaParticipanteId: row.rondaParticipanteId,
      estado: 'pendiente',
      subidoPor: 'sistema',
      subidoAt: Date.now(),
      driveSesionUrl: null,
      bytesRecibidos: 0,
    })
  },
})

/** F3/F4: confirma el certificado subido a Drive como `archivo` activo del participante. */
export const markResultDrive = internalMutation({
  args: { certificateId: v.id('ptCertificados'), archivoId: v.id('archivos'), driveFileId: v.string(), driveFolderId: v.string(), tamano: v.number() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.certificateId)
    const archivo = await ctx.db.get(args.archivoId)
    if (!row || !archivo || archivo.entidadId !== row._id || archivo.estado !== 'pendiente') return null
    const now = Date.now()
    await ctx.db.patch(args.archivoId, { driveFileId: args.driveFileId, driveFolderId: args.driveFolderId, tamano: args.tamano, bytesRecibidos: args.tamano, estado: 'activo', confirmadoAt: now })
    await ctx.db.patch(args.certificateId, { estado: 'generado', archivoId: args.archivoId, error: null, updatedAt: now })
    return args.archivoId
  },
})

export const retry = mutation({
  args: { certificateId: v.id('ptCertificados') },
  handler: async (ctx, { certificateId }) => {
    await requireAdminIdentity(ctx)
    const row = await ctx.db.get(certificateId)
    if (!row || !['pendiente', 'fallido'].includes(row.estado)) throw new Error('El certificado no está disponible para reintento.')
    await ctx.scheduler.runAfter(0, internal.pt.certificate_generation.generate, { certificateId })
    return null
  },
})

export const getMine = query({
  args: { rondaId: v.id('rondas') },
  handler: async (ctx, { rondaId }) => {
    const { participante } = await requireParticipantForRonda(ctx, rondaId)
    const row = await ctx.db.query('ptCertificados').withIndex('by_rondaId_and_rondaParticipanteId', (q) => q.eq('rondaId', rondaId).eq('rondaParticipanteId', participante._id)).unique()
    return row ? { id: row._id, estado: row.estado, url: row.estado === 'generado' ? await urlDeRef(ctx, row) : null } : null
  },
})

export const getMineDownload = mutation({
  args: { rondaId: v.id('rondas') },
  handler: async (ctx, { rondaId }) => {
    const { participante, identity } = await requireParticipantForRonda(ctx, rondaId)
    const row = await ctx.db.query('ptCertificados').withIndex('by_rondaId_and_rondaParticipanteId', (q) => q.eq('rondaId', rondaId).eq('rondaParticipanteId', participante._id)).unique()
    if (!row || row.estado !== 'generado' || (!row.storageId && !row.archivoId)) return null
    await writeAudit(ctx, { rondaId, actor: identity.subject, evento: 'pt.certificado.descargado', targetTipo: 'ptCertificados', targetId: row._id })
    return { url: await urlDeRef(ctx, row), nombreArchivo: `certificado-${row._id}.pdf` }
  },
})

export const verify = query({
  args: { certificateId: v.id('ptCertificados') },
  handler: async (ctx, { certificateId }) => {
    const row = await ctx.db.get(certificateId)
    if (!row || row.estado !== 'generado') return null
    const ronda = await ctx.db.get(row.rondaId), participant = await ctx.db.get(row.rondaParticipanteId)
    return ronda && participant ? { valido: true, ronda: ronda.codigo, participantCode: participant.participantCode ?? null, emitidoAt: row.updatedAt } : null
  },
})
