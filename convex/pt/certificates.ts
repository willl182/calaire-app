import { v } from 'convex/values'
import { internalMutation, internalQuery, mutation, query, type MutationCtx } from '../_generated/server'
import { internal } from '../_generated/api'
import type { Doc, Id } from '../_generated/dataModel'
import { requireAdminIdentity, requireParticipantForRonda } from '../access'
import { writeAudit } from '../sgc/shared'
import { exigirServidor, servidorArg } from '../archivos/servidor'
import { urlDeRef } from '../archivos/vinculo'

/** Caducidad de una generación en curso antes de permitir un nuevo intento (trabajos muertos). */
export const GENERACION_TTL_MS = 10 * 60 * 1000

export function generacionVigente(
  row: { estado: string; generandoDesde?: number | null; updatedAt: number },
  now: number,
) {
  if (row.estado !== 'generando') return false
  const inicio = row.generandoDesde ?? row.updatedAt
  return now - inicio < GENERACION_TTL_MS
}

export function certificadoReintentable(
  row: { estado: string; generandoDesde?: number | null; updatedAt: number },
  now: number,
) {
  return (
    row.estado === 'pendiente' ||
    row.estado === 'fallido' ||
    (row.estado === 'generando' && !generacionVigente(row, now))
  )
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

/** Relectura autoritativa para B2: comprobar si `markResultDrive` persistió antes de mandar a la papelera. */
export const getConfirmationState = internalQuery({
  args: { certificateId: v.id('ptCertificados'), archivoId: v.id('archivos') },
  handler: async (ctx, { certificateId, archivoId }) => {
    const [certificado, archivo] = await Promise.all([ctx.db.get(certificateId), ctx.db.get(archivoId)])
    return {
      certificadoEstado: certificado?.estado ?? null,
      certificadoArchivoId: certificado?.archivoId ?? null,
      archivoEstado: archivo?.estado ?? null,
      archivoDriveFileId: archivo?.driveFileId ?? null,
      archivoPapeleraPendiente: archivo?.papeleraPendiente === true,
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
 * I3: invalida la carpeta de certificados cacheada en `rondas` cuando Drive indica que fue
 * eliminada (404) o enviada a la papelera. Si se pasa `expectedDriveFolderId`, solo limpia
 * si sigue coincidiendo para no pisar una carpeta nueva resuelta por otro intento concurrente.
 */
export const clearRondaCertificatesFolder = internalMutation({
  args: { rondaId: v.id('rondas'), expectedDriveFolderId: v.optional(v.string()) },
  handler: async (ctx, { rondaId, expectedDriveFolderId }) => {
    const ronda = await ctx.db.get(rondaId)
    if (!ronda) return null
    if (expectedDriveFolderId && ronda.certificadosDriveFolderId !== expectedDriveFolderId) {
      return ronda.certificadosDriveFolderId ?? null
    }
    await ctx.db.patch(rondaId, { certificadosDriveFolderId: null })
    return null
  },
})

export const TAMANO_LOTE_CERTIFICADOS = 200

type LoteCertificados = {
  certificateIds: Array<Id<'ptCertificados'>>
  driveFolderId?: string
  errorCarpeta?: string
  ahora?: number
}

/** Reserva los intentos de un lote y deja el resto a otra mutación del planificador. */
export async function programarLoteCertificados(ctx: MutationCtx, args: LoteCertificados) {
  const { certificateIds, driveFolderId, errorCarpeta } = args
  const now = args.ahora ?? Date.now()
  let programados = 0
  let fallidos = 0
  for (const certificateId of certificateIds.slice(0, TAMANO_LOTE_CERTIFICADOS)) {
    const row = await ctx.db.get(certificateId)
    if (!row || !certificadoReintentable(row, now)) continue
    if (errorCarpeta) {
      await ctx.db.patch(certificateId, {
        estado: 'fallido',
        intentoActivo: null,
        generandoDesde: null,
        error: errorCarpeta.slice(0, 500),
        updatedAt: now,
      })
      fallidos += 1
      continue
    }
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
      ...(driveFolderId ? { driveFolderId } : {}),
    })
    programados += 1
  }
  if (certificateIds.length > TAMANO_LOTE_CERTIFICADOS) {
    await ctx.scheduler.runAfter(0, internal.pt.certificates.scheduleCertificatesBatch, {
      certificateIds: certificateIds.slice(TAMANO_LOTE_CERTIFICADOS),
      ...(args.ahora !== undefined ? { ahora: args.ahora } : {}),
      ...(driveFolderId ? { driveFolderId } : {}),
      ...(errorCarpeta ? { errorCarpeta } : {}),
    })
  }
  return { programados, fallidos }
}

export const scheduleCertificatesBatch = internalMutation({
  args: {
    certificateIds: v.array(v.id('ptCertificados')),
    driveFolderId: v.optional(v.string()),
    errorCarpeta: v.optional(v.string()),
    ahora: v.optional(v.number()),
  },
  handler: programarLoteCertificados,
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

async function retirarArchivoCertificado(ctx: MutationCtx, archivo: Doc<'archivos'> | null, datos: {
  certificateId: Id<'ptCertificados'>
  motivo: string
  ahora: number
  driveFileId?: string
  driveFolderId?: string
}) {
  if (archivo?.entidadTipo !== 'ptCertificados' || archivo.entidadId !== datos.certificateId || archivo.estado === 'activo') return
  if (archivo.estado === 'retirado' && (!datos.driveFileId || archivo.driveFileId === datos.driveFileId) &&
      (archivo.papeleraPendiente || archivo.papeleraAt != null)) return

  await ctx.db.patch(archivo._id, {
    estado: 'retirado',
    ...(datos.driveFileId ? { driveFileId: datos.driveFileId } : {}),
    ...(datos.driveFolderId ? { driveFolderId: datos.driveFolderId } : {}),
    driveSesionUrl: null,
    retiradoAt: datos.ahora,
    retiradoPor: datos.motivo,
    papeleraPendiente: true,
    papeleraIntentos: 0,
    papeleraError: null,
  })
}

export const descartarCopiaCertificado = internalMutation({
  args: {
    certificateId: v.id('ptCertificados'),
    archivoId: v.id('archivos'),
    driveFileId: v.string(),
    driveFolderId: v.string(),
  },
  handler: async (ctx, args) => {
    const archivo = await ctx.db.get(args.archivoId)
    await retirarArchivoCertificado(ctx, archivo, { ...args, ahora: Date.now(), motivo: 'sistema:certificado-carpeta-en-papelera' })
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
      await retirarArchivoCertificado(ctx, archivo, { ...args, ahora: now, motivo: 'sistema:certificado-fallido' })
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

    const retirarDescartado = (motivo: string) => retirarArchivoCertificado(ctx, archivo, { ...args, ahora: now, motivo })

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
    if (!row || !certificadoReintentable(row, now)) {
      throw new Error('El certificado no está disponible para reintento.')
    }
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

/** I4: resumen del estado de certificados de una ronda para administración. */
export const getRoundCertificatesSummary = query({
  args: { rondaId: v.id('rondas'), ahora: v.optional(v.number()) },
  handler: async (ctx, { rondaId, ahora }) => {
    await requireAdminIdentity(ctx)
    const now = ahora ?? Date.now()
    const rows = await ctx.db
      .query('ptCertificados')
      .withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId))
      .take(5000)
    let generados = 0
    let pendientes = 0
    let generando = 0
    let fallidos = 0
    let atascados = 0
    for (const row of rows) {
      if (row.estado === 'generado') generados += 1
      else if (row.estado === 'pendiente') pendientes += 1
      else if (row.estado === 'fallido') fallidos += 1
      else if (row.estado === 'generando') {
        if (generacionVigente(row, now)) generando += 1
        else atascados += 1
      }
    }
    return {
      total: rows.length,
      generados,
      pendientes,
      generando,
      fallidos,
      atascados,
      reintentables: fallidos + atascados + pendientes,
    }
  },
})

/** Lista de certificados generados de una ronda, para que la coordinación los descargue. */
export const listRoundCertificates = query({
  args: { rondaId: v.id('rondas') },
  handler: async (ctx, { rondaId }) => {
    await requireAdminIdentity(ctx)
    const rows = await ctx.db
      .query('ptCertificados')
      .withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId))
      .take(5000)
    const lista = []
    for (const row of rows) {
      if (row.estado !== 'generado' || !row.archivoId) continue
      const participante = await ctx.db.get(row.rondaParticipanteId)
      lista.push({
        id: row._id,
        archivoId: row.archivoId,
        participantCode: participante?.participantCode ?? null,
        email: participante?.email ?? '',
        referencia: participante?.participantProfile === 'member_special',
      })
    }
    return lista.sort((a, b) => (a.participantCode ?? '').localeCompare(b.participantCode ?? ''))
  },
})

/**
 * I4: reprograma todos los certificados `fallido`, `generando` caducados o `pendiente`
 * de una ronda desde administración, reservando intento igual que `retry`.
 */
export const retryRoundCertificates = mutation({
  args: { rondaId: v.id('rondas'), ahora: v.optional(v.number()) },
  handler: async (ctx, { rondaId, ahora }) => {
    await requireAdminIdentity(ctx)
    const [ronda, rows] = await Promise.all([
      ctx.db.get(rondaId),
      ctx.db.query('ptCertificados').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).take(5000),
    ])
    if (!ronda) throw new Error('Ronda no encontrada.')
    const now = ahora ?? Date.now()
    const elegibles = rows.filter((row) => certificadoReintentable(row, now))
    if (!elegibles.length) return { reprogramados: 0 }
    if (ronda.certificadosDriveFolderId) {
      await programarLoteCertificados(ctx, {
        certificateIds: elegibles.map((row) => row._id),
        driveFolderId: ronda.certificadosDriveFolderId,
        ...(ahora !== undefined ? { ahora } : {}),
      })
      return { reprogramados: elegibles.length }
    }
    await ctx.scheduler.runAfter(0, internal.pt.certificate_generation.prepareBatch, {
      rondaId,
      certificateIds: elegibles.map((row) => row._id),
    })
    return { reprogramados: elegibles.length }
  },
})

export const getMine = query({
  args: { rondaId: v.id('rondas') },
  handler: async (ctx, { rondaId }) => {
    const { participante } = await requireParticipantForRonda(ctx, rondaId)
    const row = await ctx.db.query('ptCertificados').withIndex('by_rondaId_and_rondaParticipanteId', (q) => q.eq('rondaId', rondaId).eq('rondaParticipanteId', participante._id)).unique()
    if (!row) return null
    const ronda = row.estado === 'generado' && (row.archivoId || row.storageId) ? await ctx.db.get(rondaId) : null
    const url = ronda
      ? `/ronda/${encodeURIComponent(ronda.codigo)}/resultados/certificado`
      : null
    return { id: row._id, estado: row.estado, url }
  },
})

export const getMineDownload = mutation({
  args: { ...servidorArg, rondaId: v.id('rondas'), auditar: v.optional(v.boolean()) },
  handler: async (ctx, { servidor, rondaId, auditar = true }) => {
    await exigirServidor(servidor)
    const { participante, identity } = await requireParticipantForRonda(ctx, rondaId)
    const row = await ctx.db.query('ptCertificados').withIndex('by_rondaId_and_rondaParticipanteId', (q) => q.eq('rondaId', rondaId).eq('rondaParticipanteId', participante._id)).unique()
    if (!row || row.estado !== 'generado' || (!row.storageId && !row.archivoId)) return null
    if (auditar) await writeAudit(ctx, { rondaId, actor: identity.subject, evento: 'pt.certificado.descargado', targetTipo: 'ptCertificados', targetId: row._id })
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
