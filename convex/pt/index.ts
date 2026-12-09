import { ConvexError, v } from 'convex/values'
import { query, mutation, MutationCtx, QueryCtx } from '../_generated/server'
import { Doc, Id } from '../_generated/dataModel'
import { assertCapacidadNivelesPT } from '../rondas/ptLevels'
import { assertReplicateCodeManual } from '../rondas/codes'
import {
  requireAdminIdentity,
  requireManagerIdentity,
  requireParticipantOrAdminForRonda,
  requireParticipantOrAdminForRondaParticipante,
} from '../access'


type PTReadCtx = QueryCtx | MutationCtx

async function getEstadoEnvioPTForParticipante(
  ctx: PTReadCtx,
  participante: Doc<'rondaParticipantes'>
) {
  const rondaId = participante.rondaId
  const [items, sampleGroups, envios] = await Promise.all([
    ctx.db.query('rondaPtItems').withIndex('by_ronda', (q) => q.eq('rondaId', rondaId)).collect(),
    ctx.db.query('rondaPtSampleGroups').withIndex('by_ronda', (q) => q.eq('rondaId', rondaId)).collect(),
    ctx.db
      .query('enviosPt')
      .withIndex('by_participante', (q) => q.eq('rondaParticipanteId', participante._id))
      .collect(),
  ])

  const expectedKeys = new Set(
    items.flatMap((item) => sampleGroups.map((group) => `${item._id}:${group._id}`))
  )
  const validEnvios = envios.filter(
    (envio) =>
      envio.rondaId === rondaId &&
      expectedKeys.has(`${envio.ptItemId}:${envio.sampleGroupId}`)
  )
  const savedKeys = new Set(
    validEnvios.map((envio) => `${envio.ptItemId}:${envio.sampleGroupId}`)
  )
  const totalEsperado = expectedKeys.size
  const totalGuardado = savedKeys.size
  const completo = totalEsperado > 0 && totalGuardado === totalEsperado
  const submitted = validEnvios.filter((envio) => envio.finalSubmittedAt != null)
  const finalTimes = new Set(submitted.map((envio) => envio.finalSubmittedAt as number))
  const enviado = completo && submitted.length === validEnvios.length && finalTimes.size === 1
  const finalTime = enviado ? submitted[0]?.finalSubmittedAt : undefined

  return {
    completo,
    enviado,
    enviados_at: finalTime != null ? new Date(finalTime).toISOString() : null,
    total_esperado: totalEsperado,
    total_guardado: totalGuardado,
    envios: validEnvios,
    hasPartialFinal: submitted.length > 0 && !enviado,
  }
}

async function submitFinalPTForParticipante(
  ctx: MutationCtx,
  participante: Doc<'rondaParticipantes'>
) {
  const ronda = await ctx.db.get(participante.rondaId)
  if (!ronda || ronda.estado !== 'activa') throw new ConvexError('La ronda no está activa.')
  if (!participante.participantCode || participante.replicateCode == null) {
    throw new ConvexError('El participante no tiene código PT y código de réplica asignados.')
  }

  const estado = await getEstadoEnvioPTForParticipante(ctx, participante)
  if (estado.enviado && estado.enviados_at) return estado.enviados_at
  if (estado.hasPartialFinal) {
    throw new ConvexError('El envío final tiene un estado inconsistente y requiere revisión administrativa.')
  }
  if (!estado.completo) throw new ConvexError('Faltan datos para completar el envio final')

  const now = Date.now()
  await Promise.all(
    estado.envios.map((envio) => ctx.db.patch(envio._id, { finalSubmittedAt: now, updatedAt: now }))
  )
  return new Date(now).toISOString()
}

async function requireActiveRondaPTReferences(
  ctx: MutationCtx,
  rondaId: Id<'rondas'>,
  rondaParticipanteId: Id<'rondaParticipantes'>,
  ptItemId: Id<'rondaPtItems'>,
  sampleGroupId: Id<'rondaPtSampleGroups'>
) {
  const [participante, ptItem, sampleGroup, ronda] = await Promise.all([
    ctx.db.get(rondaParticipanteId),
    ctx.db.get(ptItemId),
    ctx.db.get(sampleGroupId),
    ctx.db.get(rondaId),
  ])
  if (!participante || !ptItem || !sampleGroup || !ronda) throw new ConvexError('Referencia inválida.')
  if (participante.rondaId !== rondaId || ptItem.rondaId !== rondaId || sampleGroup.rondaId !== rondaId) {
    throw new ConvexError('Los identificadores no pertenecen a la ronda.')
  }
  if (ronda.estado !== 'activa') throw new ConvexError('La ronda no está activa.')
  return { participante, ptItem, sampleGroup, ronda }
}

// ---------------------------------------------------------------------------
// PT Items & Sample Groups — read
// ---------------------------------------------------------------------------

export const listPTItems = query({
  args: { rondaId: v.id('rondas') },
  handler: async (ctx, { rondaId }) => {
    const { participante } = await requireParticipantOrAdminForRonda(ctx, rondaId)
    const items = await ctx.db
      .query('rondaPtItems')
      .withIndex('by_ronda', (q) => q.eq('rondaId', rondaId))
      .collect()
    items.sort((a, b) => {
      if (a.contaminante !== b.contaminante) return a.contaminante.localeCompare(b.contaminante)
      return a.sortOrder - b.sortOrder
    })
    // El participante solo ve "Nivel 1..n": la etiqueta de pt_app (valor nominal) no se le envía.
    if (participante) return items.map(({ ptAppLevel: _ptAppLevel, ...item }) => item)
    return items
  },
})

export const listPTSampleGroups = query({
  args: { rondaId: v.id('rondas') },
  handler: async (ctx, { rondaId }) => {
    await requireParticipantOrAdminForRonda(ctx, rondaId)
    const groups = await ctx.db
      .query('rondaPtSampleGroups')
      .withIndex('by_ronda', (q) => q.eq('rondaId', rondaId))
      .collect()
    groups.sort((a, b) => a.sortOrder - b.sortOrder)
    return groups
  },
})

// ---------------------------------------------------------------------------
// Participantes PT — read
// ---------------------------------------------------------------------------

export const getRondaParticipantePT = query({
  args: { rondaId: v.id('rondas') },
  handler: async (ctx, { rondaId }) => {
    const { identity } = await requireParticipantOrAdminForRonda(ctx, rondaId)
    return ctx.db
      .query('rondaParticipantes')
      .withIndex('by_ronda_user', (q) => q.eq('rondaId', rondaId).eq('workosUserId', identity.subject))
      .unique()
  },
})

export const listParticipantesPT = query({
  args: { rondaId: v.id('rondas') },
  handler: async (ctx, { rondaId }) => {
    await requireManagerIdentity(ctx)
    const rows = await ctx.db
      .query('rondaParticipantes')
      .withIndex('by_ronda', (q) => q.eq('rondaId', rondaId))
      .collect()
    rows.sort((a, b) => a.invitadoAt - b.invitadoAt)
    return rows
  },
})

// ---------------------------------------------------------------------------
// Envios PT — read
// ---------------------------------------------------------------------------

export const listEnviosPT = query({
  args: { rondaId: v.id('rondas') },
  handler: async (ctx, { rondaId }) => {
    const { identity } = await requireParticipantOrAdminForRonda(ctx, rondaId)
    const participante = await ctx.db
      .query('rondaParticipantes')
      .withIndex('by_ronda_user', (q) => q.eq('rondaId', rondaId).eq('workosUserId', identity.subject))
      .unique()
    if (!participante) return []

    return ctx.db
      .query('enviosPt')
      .withIndex('by_participante', (q) => q.eq('rondaParticipanteId', participante._id))
      .collect()
  },
})

export const listEnviosPTByParticipante = query({
  args: { rondaParticipanteId: v.id('rondaParticipantes') },
  handler: async (ctx, { rondaParticipanteId }) => {
    await requireParticipantOrAdminForRondaParticipante(ctx, rondaParticipanteId)
    return ctx.db
      .query('enviosPt')
      .withIndex('by_participante', (q) => q.eq('rondaParticipanteId', rondaParticipanteId))
      .collect()
  },
})

export const getEnvioPT = query({
  args: {
    rondaParticipanteId: v.id('rondaParticipantes'),
    ptItemId:            v.id('rondaPtItems'),
    sampleGroupId:       v.id('rondaPtSampleGroups'),
  },
  handler: async (ctx, { rondaParticipanteId, ptItemId, sampleGroupId }) => {
    await requireParticipantOrAdminForRondaParticipante(ctx, rondaParticipanteId)
    return ctx.db
      .query('enviosPt')
      .withIndex('by_participante_item_group', (q) =>
        q.eq('rondaParticipanteId', rondaParticipanteId).eq('ptItemId', ptItemId).eq('sampleGroupId', sampleGroupId)
      )
      .unique()
  },
})

export const getEstadoEnvioPTParticipante = query({
  args: { rondaId: v.id('rondas') },
  handler: async (ctx, { rondaId }) => {
    const { participante } = await requireParticipantOrAdminForRonda(ctx, rondaId)
    if (!participante) {
      return { completo: false, enviado: false, enviados_at: null, total_esperado: 0, total_guardado: 0 }
    }
    const estado = await getEstadoEnvioPTForParticipante(ctx, participante)
    return {
      completo: estado.completo,
      enviado: estado.enviado,
      enviados_at: estado.enviados_at,
      total_esperado: estado.total_esperado,
      total_guardado: estado.total_guardado,
    }
  },
})

export const getEstadoEnvioPTByParticipante = query({
  args: { rondaParticipanteId: v.id('rondaParticipantes') },
  handler: async (ctx, { rondaParticipanteId }) => {
    const { participante } = await requireParticipantOrAdminForRondaParticipante(ctx, rondaParticipanteId)
    if (!participante) throw new ConvexError('Participante no encontrado.')
    const estado = await getEstadoEnvioPTForParticipante(ctx, participante)
    return {
      completo: estado.completo,
      enviado: estado.enviado,
      enviados_at: estado.enviados_at,
      total_esperado: estado.total_esperado,
      total_guardado: estado.total_guardado,
    }
  },
})

export const listResultadosPTRonda = query({
  args: { rondaId: v.id('rondas') },
  handler: async (ctx, { rondaId }) => {
    await requireManagerIdentity(ctx)
    const [participantes, items, sampleGroups] = await Promise.all([
      ctx.db.query('rondaParticipantes').withIndex('by_ronda', (q) => q.eq('rondaId', rondaId)).collect(),
      ctx.db.query('rondaPtItems').withIndex('by_ronda', (q) => q.eq('rondaId', rondaId)).collect(),
      ctx.db.query('rondaPtSampleGroups').withIndex('by_ronda', (q) => q.eq('rondaId', rondaId)).collect(),
    ])
    participantes.sort((a, b) => a.invitadoAt - b.invitadoAt)

    const totalEsperado = items.length * sampleGroups.length

    const enviosAll = await ctx.db
      .query('enviosPt')
      .withIndex('by_ronda', (q) => q.eq('rondaId', rondaId))
      .collect()

    const enviosPorParticipante = new Map<string, typeof enviosAll>()
    for (const e of enviosAll) {
      const list = enviosPorParticipante.get(e.rondaParticipanteId) ?? []
      list.push(e)
      enviosPorParticipante.set(e.rondaParticipanteId, list)
    }

    return participantes.map((p) => {
      const celdas = enviosPorParticipante.get(p._id) ?? []
      const completados = celdas.length
      const finalTimes = Array.from(
        new Set(celdas.map((c) => c.finalSubmittedAt).filter((t): t is number => t !== undefined && t !== null))
      )

      return {
        participante_id: p._id,
        workos_user_id: p.workosUserId,
        email: p.email,
        participant_code: p.participantCode ?? null,
        replicate_code: p.replicateCode ?? null,
        completados,
        total_esperado: totalEsperado,
        porcentaje_completitud: totalEsperado > 0 ? Math.round((completados / totalEsperado) * 100) : 0,
        enviados_at: finalTimes.length === 1 ? new Date(finalTimes[0]!).toISOString() : null,
        celdas: celdas.map((c) => ({
          pt_item_id: c.ptItemId,
          sample_group_id: c.sampleGroupId,
          mean_value: c.meanValue,
          sd_value: c.sdValue,
          draft_saved_at: new Date(c.draftSavedAt).toISOString(),
          final_submitted_at: c.finalSubmittedAt ? new Date(c.finalSubmittedAt).toISOString() : null,
          updated_at: new Date(c.updatedAt).toISOString(),
        })),
      }
    })
  },
})

export const listEnviosPTRound = query({
  args: { rondaId: v.id('rondas') },
  handler: async (ctx, { rondaId }) => {
    await requireManagerIdentity(ctx)
    const envios = await ctx.db
      .query('enviosPt')
      .withIndex('by_ronda', (q) => q.eq('rondaId', rondaId))
      .collect()

    const submitted = envios.filter((e) => e.finalSubmittedAt !== undefined && e.finalSubmittedAt !== null)

    const [items, sampleGroups, participantes] = await Promise.all([
      ctx.db.query('rondaPtItems').withIndex('by_ronda', (q) => q.eq('rondaId', rondaId)).collect(),
      ctx.db.query('rondaPtSampleGroups').withIndex('by_ronda', (q) => q.eq('rondaId', rondaId)).collect(),
      ctx.db.query('rondaParticipantes').withIndex('by_ronda', (q) => q.eq('rondaId', rondaId)).collect(),
    ])

    const itemMap = new Map(items.map((i) => [i._id, i]))
    const groupMap = new Map(sampleGroups.map((g) => [g._id, g]))
    const participanteMap = new Map(participantes.map((p) => [p._id, p]))

    const exported = submitted
      .map((e) => {
        const item = itemMap.get(e.ptItemId)
        const group = groupMap.get(e.sampleGroupId)
        const participante = participanteMap.get(e.rondaParticipanteId)
        if (!item || !group || !participante) return null

        return {
          pollutant: item.contaminante.toLowerCase(),
          run: item.runCode,
          // pt_app empareja con homogeneidad/estabilidad por esta etiqueta.
          level: item.ptAppLevel ?? item.levelLabel,
          participant_id: participante.participantCode ?? '',
          participant_profile: participante.participantProfile ?? 'member',
          replicate: participante.replicateCode ?? 0,
          sample_group: group.sampleGroup,
          d1: e.d1 ?? null,
          d2: e.d2 ?? null,
          d3: e.d3 ?? null,
          mean_value: e.meanValue,
          sd_value: e.sdValue,
          ux: e.ux ?? null,
          k: e.k ?? null,
          ux_exp: e.uxExp ?? null,
        }
      })
      .filter((r): r is NonNullable<typeof r> => r !== null)

    exported.sort((a, b) => {
      if (a.pollutant !== b.pollutant) return a.pollutant.localeCompare(b.pollutant)
      if (a.run !== b.run) return a.run.localeCompare(b.run)
      if (a.level !== b.level) return a.level.localeCompare(b.level)
      if (a.participant_id !== b.participant_id) return a.participant_id.localeCompare(b.participant_id)
      if (a.replicate !== b.replicate) return a.replicate - b.replicate
      return a.sample_group.localeCompare(b.sample_group)
    })

    return exported
  },
})

export const listAllEnviosPT = query({
  args: { rondaId: v.id('rondas') },
  handler: async (ctx, { rondaId }) => {
    const [envios, items, sampleGroups, participantes] = await Promise.all([
      ctx.db.query('enviosPt').withIndex('by_ronda', (q) => q.eq('rondaId', rondaId)).collect(),
      ctx.db.query('rondaPtItems').withIndex('by_ronda', (q) => q.eq('rondaId', rondaId)).collect(),
      ctx.db.query('rondaPtSampleGroups').withIndex('by_ronda', (q) => q.eq('rondaId', rondaId)).collect(),
      ctx.db.query('rondaParticipantes').withIndex('by_ronda', (q) => q.eq('rondaId', rondaId)).collect(),
    ])

    const itemMap = new Map(items.map((item) => [item._id, item]))
    const groupMap = new Map(sampleGroups.map((group) => [group._id, group]))
    const participanteMap = new Map(participantes.map((participante) => [participante._id, participante]))

    return envios
      .map((envio) => {
        const ptItem = itemMap.get(envio.ptItemId)
        const sampleGroup = groupMap.get(envio.sampleGroupId)
        const participante = participanteMap.get(envio.rondaParticipanteId)

        if (!ptItem || !sampleGroup || !participante) return null

        return {
          envio,
          ptItem,
          sampleGroup,
          participante,
        }
      })
      .filter((row): row is NonNullable<typeof row> => row !== null)
  },
})

// ---------------------------------------------------------------------------
// Envios PT — mutations
// ---------------------------------------------------------------------------

export const upsertEnvioPT = mutation({
  args: {
    rondaId:             v.id('rondas'),
    rondaParticipanteId: v.id('rondaParticipantes'),
    ptItemId:            v.id('rondaPtItems'),
    sampleGroupId:       v.id('rondaPtSampleGroups'),
    d1:                  v.optional(v.number()),
    d2:                  v.optional(v.number()),
    d3:                  v.optional(v.number()),
    meanValue:           v.number(),
    sdValue:             v.number(),
    ux:                  v.optional(v.number()),
    k:                   v.optional(v.number()),
    uxExp:               v.optional(v.number()),
  },
  handler: async (ctx, { rondaId, rondaParticipanteId, ptItemId, sampleGroupId, d1, d2, d3, meanValue, sdValue, ux, k, uxExp }) => {
    await requireParticipantOrAdminForRondaParticipante(ctx, rondaParticipanteId)
    await requireActiveRondaPTReferences(ctx, rondaId, rondaParticipanteId, ptItemId, sampleGroupId)
    if (d1 != null && !Number.isFinite(d1)) throw new ConvexError('d1 debe ser un número válido.')
    if (d2 != null && !Number.isFinite(d2)) throw new ConvexError('d2 debe ser un número válido o quedar en NA.')
    if (d3 != null && !Number.isFinite(d3)) throw new ConvexError('d3 debe ser un número válido o quedar en NA.')
    if (!Number.isFinite(meanValue)) throw new ConvexError('El promedio debe ser un número válido.')
    if (!Number.isFinite(sdValue) || sdValue < 0) throw new ConvexError('La desviación estándar debe ser mayor o igual a cero.')
    if (ux != null && (!Number.isFinite(ux) || ux < 0)) throw new ConvexError('u(x) debe ser mayor o igual a cero.')
    if (k != null && (!Number.isFinite(k) || k < 0)) throw new ConvexError('k debe ser mayor o igual a cero.')
    if (uxExp != null && (!Number.isFinite(uxExp) || uxExp < 0)) throw new ConvexError('U(X) debe ser mayor o igual a cero.')
    const now = Date.now()

    const existing = await ctx.db
      .query('enviosPt')
      .withIndex('by_participante_item_group', (q) =>
        q.eq('rondaParticipanteId', rondaParticipanteId).eq('ptItemId', ptItemId).eq('sampleGroupId', sampleGroupId)
      )
      .unique()

    if (existing) {
      if (existing.finalSubmittedAt) throw new ConvexError('El envio final ya fue enviado y no admite edición')
      await ctx.db.patch(existing._id, { d1, d2, d3, meanValue, sdValue, ux, k, uxExp, draftSavedAt: now, updatedAt: now })
      return existing._id
    }

    return ctx.db.insert('enviosPt', {
      rondaId,
      rondaParticipanteId,
      ptItemId,
      sampleGroupId,
      d1,
      d2,
      d3,
      meanValue,
      sdValue,
      ux,
      k,
      uxExp,
      draftSavedAt: now,
      updatedAt: now,
    })
  },
})

export const submitFinalPT = mutation({
  args: { rondaId: v.id('rondas') },
  handler: async (ctx, { rondaId }) => {
    const { participante } = await requireParticipantOrAdminForRonda(ctx, rondaId)
    if (!participante) throw new ConvexError('Participante no encontrado.')
    return submitFinalPTForParticipante(ctx, participante)
  },
})

export const submitFinalPTByParticipante = mutation({
  args: { rondaParticipanteId: v.id('rondaParticipantes') },
  handler: async (ctx, { rondaParticipanteId }) => {
    const { participante } = await requireParticipantOrAdminForRondaParticipante(ctx, rondaParticipanteId)
    if (!participante) throw new ConvexError('Participante no encontrado.')
    return submitFinalPTForParticipante(ctx, participante)
  },
})

export const reabrirEnvioFinalPT = mutation({
  args: { rondaParticipanteId: v.id('rondaParticipantes') },
  handler: async (ctx, { rondaParticipanteId }) => {
    await requireAdminIdentity(ctx)
    const participante = await ctx.db.get(rondaParticipanteId)
    if (!participante) throw new ConvexError('Participante no encontrado.')
    const ronda = await ctx.db.get(participante.rondaId)
    if (!ronda || ronda.estado !== 'activa') throw new ConvexError('La ronda no está activa.')

    const estado = await getEstadoEnvioPTForParticipante(ctx, participante)
    if ((!estado.enviado || !estado.enviados_at) && !estado.hasPartialFinal) {
      throw new ConvexError('El participante no tiene un envío final consistente para reabrir.')
    }

    const now = Date.now()
    await Promise.all(
      estado.envios.map((envio) =>
        ctx.db.patch(envio._id, { finalSubmittedAt: undefined, updatedAt: now })
      )
    )
    return {
      previousSubmittedAt: estado.enviados_at,
      updatedCells: estado.envios.length,
    }
  },
})

// ---------------------------------------------------------------------------
// Admin PT — mutations
// ---------------------------------------------------------------------------

export const createPTItem = mutation({
  args: {
    rondaId:      v.id('rondas'),
    contaminante: v.union(
      v.literal('CO'), v.literal('SO2'), v.literal('O3'), v.literal('NO'), v.literal('NO2')
    ),
    runCode:    v.string(),
    levelLabel: v.string(),
    sortOrder:  v.number(),
  },
  handler: async (ctx, { rondaId, contaminante, runCode, levelLabel, sortOrder }) => {
    await requireManagerIdentity(ctx)
    await assertCapacidadNivelesPT(ctx, rondaId, contaminante, 1)
    const id = await ctx.db.insert('rondaPtItems', { rondaId, contaminante, runCode, levelLabel, sortOrder, createdAt: Date.now() })
    return ctx.db.get(id)
  },
})

export const createPTItemsBulk = mutation({
  args: {
    rondaId:      v.id('rondas'),
    contaminante: v.union(
      v.literal('CO'), v.literal('SO2'), v.literal('O3'), v.literal('NO'), v.literal('NO2')
    ),
    items: v.array(v.object({
      runCode:    v.string(),
      levelLabel: v.string(),
      sortOrder:  v.number(),
    })),
  },
  handler: async (ctx, { rondaId, contaminante, items }) => {
    await requireManagerIdentity(ctx)
    await assertCapacidadNivelesPT(ctx, rondaId, contaminante, items.length)
    const now = Date.now()
    const ids = []
    for (const item of items) {
      const id = await ctx.db.insert('rondaPtItems', {
        rondaId,
        contaminante,
        runCode: item.runCode,
        levelLabel: item.levelLabel,
        sortOrder: item.sortOrder,
        createdAt: now,
      })
      ids.push(id)
    }
    return Promise.all(ids.map((id) => ctx.db.get(id)))
  },
})

export const createPTSampleGroup = mutation({
  args: {
    rondaId:     v.id('rondas'),
    sampleGroup: v.string(),
    sortOrder:   v.number(),
  },
  handler: async (ctx, { rondaId, sampleGroup, sortOrder }) => {
    await requireManagerIdentity(ctx)
    const id = await ctx.db.insert('rondaPtSampleGroups', { rondaId, sampleGroup, sortOrder, createdAt: Date.now() })
    return ctx.db.get(id)
  },
})

export const updateParticipantePT = mutation({
  args: {
    participanteId:  v.id('rondaParticipantes'),
    participantCode: v.union(v.string(), v.null()),
    replicateCode:   v.union(v.number(), v.null()),
  },
  handler: async (ctx, { participanteId, participantCode, replicateCode }) => {
    await requireManagerIdentity(ctx)
    const participante = await ctx.db.get(participanteId)
    if (!participante) throw new ConvexError('Participante no encontrado.')
    await assertReplicateCodeManual(ctx, participante.rondaId, participanteId, participante.participantProfile, replicateCode)
    const patch: {
      participantCode?: string | null
      replicateCode?: number | null
    } = {}
    if (participantCode !== undefined) patch.participantCode = participantCode
    if (replicateCode !== undefined) patch.replicateCode = replicateCode
    if (Object.keys(patch).length > 0) await ctx.db.patch(participanteId, patch)
  },
})

export const updatePTItem = mutation({
  args: {
    rondaId: v.id('rondas'),
    itemId: v.id('rondaPtItems'),
    runCode: v.string(),
    levelLabel: v.string(),
    ptAppLevel: v.optional(v.string()),
  },
  handler: async (ctx, { rondaId, itemId, runCode, levelLabel, ptAppLevel }) => {
    await requireManagerIdentity(ctx)
    const item = await ctx.db.get(itemId)
    if (!item) throw new Error('Item PT no encontrado')
    if (item.rondaId !== rondaId) throw new Error('Item PT no pertenece a la ronda')

    const patch: { runCode: string; levelLabel: string; ptAppLevel?: string } = { runCode, levelLabel }
    if (ptAppLevel !== undefined) patch.ptAppLevel = ptAppLevel.trim() || undefined
    await ctx.db.patch(itemId, patch)
    return ctx.db.get(itemId)
  },
})

export const deleteParticipanteEnviosPT = mutation({
  args: {
    rondaId:             v.id('rondas'),
    rondaParticipanteId: v.id('rondaParticipantes'),
  },
  handler: async (ctx, { rondaId, rondaParticipanteId }) => {
    await requireParticipantOrAdminForRondaParticipante(ctx, rondaParticipanteId)
    const envios = await ctx.db
      .query('enviosPt')
      .withIndex('by_participante', (q) => q.eq('rondaParticipanteId', rondaParticipanteId))
      .collect()

    // Solo eliminar envíos de esta ronda que NO tengan envío final (draft)
    const drafts = envios.filter((e) => e.rondaId === rondaId && e.finalSubmittedAt == null)
    await Promise.all(drafts.map((e) => ctx.db.delete(e._id)))
    return drafts.length
  },
})

export const deletePTItem = mutation({
  args: { rondaId: v.id('rondas'), itemId: v.id('rondaPtItems') },
  handler: async (ctx, { rondaId, itemId }) => {
    await requireManagerIdentity(ctx)
    const item = await ctx.db.get(itemId)
    if (!item) return
    if (item.rondaId !== rondaId) throw new Error('Item PT no pertenece a la ronda')

    // Cascada manual: eliminar envios_pt relacionados
    const envios = await ctx.db
      .query('enviosPt')
      .withIndex('by_pt_item', (q) => q.eq('ptItemId', itemId))
      .collect()
    await Promise.all(envios.map((e) => ctx.db.delete(e._id)))
    await ctx.db.delete(itemId)
  },
})

export const deletePTSampleGroup = mutation({
  args: { rondaId: v.id('rondas'), groupId: v.id('rondaPtSampleGroups') },
  handler: async (ctx, { rondaId, groupId }) => {
    await requireManagerIdentity(ctx)
    const group = await ctx.db.get(groupId)
    if (!group) return
    if (group.rondaId !== rondaId) throw new Error('Grupo de muestra PT no pertenece a la ronda')

    // Cascada manual: eliminar envios_pt con este sampleGroupId
    const envios = await ctx.db
      .query('enviosPt')
      .withIndex('by_ronda', (q) => q.eq('rondaId', group.rondaId))
      .collect()
    const toDelete = envios.filter((e) => e.sampleGroupId === groupId)
    await Promise.all(toDelete.map((e) => ctx.db.delete(e._id)))
    await ctx.db.delete(groupId)
  },
})
