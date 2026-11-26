import { v } from 'convex/values'
import { internalMutation, internalQuery, mutation, query } from '../_generated/server'
import { internal } from '../_generated/api'
import { requireAdminIdentity, requireParticipantForRonda } from '../access'
import { writeAudit } from '../sgc/shared'
import { urlDeRef } from '../archivos/vinculo'

/** Caducidad de una generación en curso antes de permitir un nuevo intento (trabajos muertos). */
export const GENERACION_TTL_MS = 10 * 60 * 1000

function generacionVigente(
  row: { estado: string; generandoDesde?: number | null; updatedAt: number },
  now: number,
) {
  if (row.estado !== 'generando') return false
  const inicio = row.generandoDesde ?? row.updatedAt
  return now - inicio < GENERACION_TTL_MS
}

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
    return {
      certificate,
      ronda: {
        id: ronda._id,
        codigo: ronda.codigo,
        nombre: ronda.nombre,
        certificadosDriveFolderId: ronda.certificadosDriveFolderId ?? null,
      },
      participantCode: participant.participantCode ?? 'Sin código',
      laboratory: directory?.nombreLaboratorio ?? participant.email,
      pollutants: [...pollutants],
    }
  },
})

export const getRondaFolderInfo = internalQuery({
  args: { rondaId: v.id('rondas') },
  handler: async (ctx, { rondaId }) => {
    const ronda = await ctx.db.get(rondaId)
    if (!ronda) return null
    return { codigo: ronda.codigo, certificadosDriveFolderId: ronda.certificadosDriveFolderId ?? null }
  },
})

export const saveRondaCertificatesFolder = internalMutation({
  args: { rondaId: v.id('rondas'), driveFolderId: v.string() },
  handler: async (ctx, { rondaId, driveFolderId }) => {
    const ronda = await ctx.db.get(rondaId)
    if (!ronda) return null
    if (!ronda.certificadosDriveFolderId) {
      await ctx.db.patch(rondaId, { certificadosDriveFolderId: driveFolderId })
      return driveFolderId
    }
    return ronda.certificadosDriveFolderId
  },
})

/**
 * Programa un lote de certificados ya creados usando una carpeta de Drive resuelta
 * una sola vez (sin retrasos arbitrarios ni carreras de carpetas), o los marca fallidos
 * si la resolución de carpeta o la configuración de Drive falló.
 */
export const scheduleCertificatesBatch = internalMutation({
  args: {
    certificateIds: v.array(v.id('ptCertificados')),
    driveFolderId: v.optional(v.string()),
    errorCarpeta: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now()
    if (args.errorCarpeta) {
      let fallidos = 0
      for (const certificateId of args.certificateIds) {
        const row = await ctx.db.get(certificateId)
        if (!row || row.estado !== 'pendiente') continue
        await ctx.db.patch(certificateId, {
          estado: 'fallido',
          intentoActivo: null,
          generandoDesde: null,
          error: args.errorCarpeta.slice(0, 500),
          updatedAt: now,
        })
        fallidos += 1
      }
      return { programados: 0, fallidos }
    }
    let programados = 0
    for (const certificateId of args.certificateIds) {
      const row = await ctx.db.get(certificateId)
      if (!row || row.estado !== 'pendiente') continue
      const intento = row.intentos + 1
      await ctx.db.patch(certificateId, {
        estado: 'generando',
        intentos: intento,
        intentoActivo: intento,
        generandoDesde: now,
        error: null,
        updatedAt: now,
      })
      await ctx.scheduler.runAfter(0, internal.pt.certificate_generation.generate, {
        certificateId,
        intento,
        ...(args.driveFolderId ? { driveFolderId: args.driveFolderId } : {}),
      })
      programados += 1
    }
    return { programados, fallidos: 0 }
  },
})

/**
 * Reserva o valida el intento de generación.
 * - Si viene `intento` (pre-reservado por `retry` o `scheduleCertificatesBatch`), solo acepta si coincide con `intentoActivo`.
 * - Si no viene `intento`, rechaza cuando ya hay una generación en curso vigente (`GENERACION_TTL_MS`).
 * Devuelve el número de intento reservado o `null` si este trabajo debe abortar.
 */
export const markGenerating = internalMutation({
  args: {
    certificateId: v.id('ptCertificados'),
    intento: v.optional(v.number()),
    ahora: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.certificateId)
    if (!row || row.estado === 'generado') return null
    const now = args.ahora ?? Date.now()
    if (args.intento !== undefined) {
      if (row.estado !== 'generando' || row.intentoActivo !== args.intento) return null
      await ctx.db.patch(args.certificateId, { generandoDesde: now, updatedAt: now })
      return args.intento
    }
    if (generacionVigente(row, now)) return null
    const intento = row.intentos + 1
    await ctx.db.patch(args.certificateId, {
      estado: 'generando',
      intentos: intento,
      intentoActivo: intento,
      generandoDesde: now,
      error: null,
      updatedAt: now,
    })
    return intento
  },
})

/**
 * F4: solo registra fallos; el certificado generado se guarda en Drive con `markResultDrive`.
 * Nunca sobrescribe un certificado ya `generado` ni un intento distinto al `intento` indicado.
 */
export const markFailed = internalMutation({
  args: {
    certificateId: v.id('ptCertificados'),
    error: v.string(),
    intento: v.optional(v.number()),
    archivoId: v.optional(v.id('archivos')),
    driveFileId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now()
    if (args.archivoId) {
      const archivo = await ctx.db.get(args.archivoId)
      if (archivo && archivo.estado !== 'activo') {
        await ctx.db.patch(args.archivoId, {
          estado: 'retirado',
          driveSesionUrl: null,
          ...(args.driveFileId ? { driveFileId: args.driveFileId } : {}),
          retiradoAt: now,
          retiradoPor: 'sistema:certificado-fallido',
        })
      }
    }
    const row = await ctx.db.get(args.certificateId)
    if (!row || row.estado === 'generado') return false
    if (args.intento !== undefined && row.intentoActivo !== args.intento) return false
    await ctx.db.patch(args.certificateId, {
      estado: 'fallido',
      intentoActivo: null,
      generandoDesde: null,
      error: args.error,
      updatedAt: now,
    })
    return true
  },
})

/**
 * F4: registro `pendiente` del certificado antes de subirlo, para que el binario de
 * Drive lleve `appProperties.calaireArchivoId`. Si `intento` ya no es el activo, devuelve
 * `null` para evitar subir un binario huérfano.
 */
export const crearArchivoCertificado = internalMutation({
  args: {
    certificateId: v.id('ptCertificados'),
    nombre: v.string(),
    tamano: v.number(),
    driveFolderId: v.string(),
    intento: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.certificateId)
    if (!row) throw new Error('Certificado no encontrado.')
    if (args.intento !== undefined && (row.estado !== 'generando' || row.intentoActivo !== args.intento)) {
      return null
    }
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

/**
 * F3/F4: confirma el certificado subido a Drive como `archivo` activo del participante.
 * - Condicionado al intento activo (si se indica) y sin sobrescribir un certificado ya `generado`.
 * - Si un intento perdedor intenta confirmar, marca su `archivo` como `retirado` con `driveFileId`
 *   y devuelve `null` para que la action mande el binario a la papelera de Drive.
 * - Si el `archivo` pendiente ya no está `pendiente` (p. ej. el cron lo marcó `fallido`),
 *   pasa el certificado a `fallido` con mensaje claro y devuelve `null` (nunca queda en `generando`).
 */
export const markResultDrive = internalMutation({
  args: {
    certificateId: v.id('ptCertificados'),
    archivoId: v.id('archivos'),
    driveFileId: v.string(),
    driveFolderId: v.string(),
    tamano: v.number(),
    intento: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = Date.now()
    const [row, archivo] = await Promise.all([ctx.db.get(args.certificateId), ctx.db.get(args.archivoId)])

    const retirarDescartado = async (motivo: string) => {
      if (!archivo || archivo.estado === 'activo') return
      await ctx.db.patch(args.archivoId, {
        estado: 'retirado',
        driveFileId: args.driveFileId,
        driveFolderId: args.driveFolderId,
        driveSesionUrl: null,
        retiradoAt: now,
        retiradoPor: motivo,
      })
    }

    if (!row) {
      await retirarDescartado('sistema:certificado-inexistente')
      return null
    }

    const intentoValido =
      args.intento !== undefined
        ? row.estado === 'generando' && row.intentoActivo === args.intento
        : row.estado !== 'generado' && (row.intentoActivo == null || row.intentoActivo === row.intentos)

    if (!intentoValido) {
      await retirarDescartado('sistema:certificado-intento-perdedor')
      return null
    }

    if (!archivo || archivo.entidadId !== row._id || archivo.estado !== 'pendiente') {
      if (archivo && archivo.entidadId === row._id) {
        await retirarDescartado('sistema:certificado-archivo-no-pendiente')
      }
      await ctx.db.patch(args.certificateId, {
        estado: 'fallido',
        intentoActivo: null,
        generandoDesde: null,
        error: 'El registro pendiente del certificado ya no estaba disponible al confirmar la subida en Drive.',
        updatedAt: now,
      })
      return null
    }

    await ctx.db.patch(args.archivoId, {
      driveFileId: args.driveFileId,
      driveFolderId: args.driveFolderId,
      tamano: args.tamano,
      bytesRecibidos: args.tamano,
      estado: 'activo',
      confirmadoAt: now,
    })
    await ctx.db.patch(args.certificateId, {
      estado: 'generado',
      archivoId: args.archivoId,
      intentoActivo: null,
      generandoDesde: null,
      error: null,
      updatedAt: now,
    })
    return args.archivoId
  },
})

export const retry = mutation({
  args: { certificateId: v.id('ptCertificados') },
  handler: async (ctx, { certificateId }) => {
    await requireAdminIdentity(ctx)
    const row = await ctx.db.get(certificateId)
    const now = Date.now()
    const disponible =
      row &&
      (row.estado === 'pendiente' ||
        row.estado === 'fallido' ||
        (row.estado === 'generando' && !generacionVigente(row, now)))
    if (!disponible) throw new Error('El certificado no está disponible para reintento.')
    const intento = row.intentos + 1
    await ctx.db.patch(certificateId, {
      estado: 'generando',
      intentos: intento,
      intentoActivo: intento,
      generandoDesde: now,
      error: null,
      updatedAt: now,
    })
    const ronda = await ctx.db.get(row.rondaId)
    await ctx.scheduler.runAfter(0, internal.pt.certificate_generation.generate, {
      certificateId,
      intento,
      ...(ronda?.certificadosDriveFolderId ? { driveFolderId: ronda.certificadosDriveFolderId } : {}),
    })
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
