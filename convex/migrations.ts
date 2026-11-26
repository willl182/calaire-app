import { v } from 'convex/values'
import { internalMutation, internalQuery, type QueryCtx } from './_generated/server'
import type { Id } from './_generated/dataModel'
import { planReplicateCodes } from './rondas/codes'
import { migrarLote, resumenMigracionTodasLasTablas, TABLAS_MIGRABLES, type TablaMigrable } from './archivos/migracion'

const PARTICIPANT_CODE_LENGTH = 6
const PARTICIPANT_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const PARTICIPANT_CODE_MAX_ATTEMPTS = 20

const TABLES = [
  'directorioParticipantes',
  'fichasInstrumentos',
  'fichasAnalizadores',
  'fichasAcompanantes',
  'fichasRegistro',
  'enviosPt',
  'envios',
  'rondaPtSampleGroups',
  'rondaPtItems',
  'rondaParticipantes',
  'rondaContaminantes',
  'rondas',
] as const

function clean<T extends Record<string, unknown>>(obj: T): T {
  return Object.fromEntries(
    Object.entries(obj).filter(([, value]) => value !== undefined)
  ) as T
}

function generateParticipantCode(): string {
  let code = ''
  for (let i = 0; i < PARTICIPANT_CODE_LENGTH; i += 1) {
    const idx = Math.floor(Math.random() * PARTICIPANT_CODE_ALPHABET.length)
    code += PARTICIPANT_CODE_ALPHABET[idx]
  }
  return code
}

function generateUniqueBackfillParticipantCode(existingCodes: Set<string>): string {
  for (let attempt = 0; attempt < PARTICIPANT_CODE_MAX_ATTEMPTS; attempt += 1) {
    const code = generateParticipantCode()
    if (!existingCodes.has(code)) {
      existingCodes.add(code)
      return code
    }
  }

  throw new Error('No se pudo generar un codigo de participante unico para esta ronda.')
}

export const counts = internalQuery({
  args: {},
  handler: async (ctx) => {
    const result: Record<string, number> = {}
    for (const table of TABLES) {
      result[table] = (await ctx.db.query(table).collect()).length
    }
    return result
  },
})

export const wipeAll = internalMutation({
  args: { confirm: v.literal('WIPE_CONVEX_MIGRATION_TABLES') },
  handler: async (ctx) => {
    for (const table of TABLES) {
      const rows = await ctx.db.query(table).collect()
      await Promise.all(rows.map((row) => ctx.db.delete(row._id)))
    }
  },
})

export const backfillParticipantCodes = internalMutation({
  args: {
    dryRun: v.optional(v.boolean()),
  },
  handler: async (ctx, { dryRun = true }) => {
    const rows = await ctx.db.query('rondaParticipantes').collect()
    const byRonda = new Map<Id<'rondas'>, typeof rows>()

    for (const row of rows) {
      const rondaRows = byRonda.get(row.rondaId) ?? []
      rondaRows.push(row)
      byRonda.set(row.rondaId, rondaRows)
    }

    let missing = 0
    let updated = 0
    const duplicateCodes: Array<{
      rondaId: Id<'rondas'>
      participantCode: string
      count: number
    }> = []
    const planned: Array<{
      participanteId: Id<'rondaParticipantes'>
      rondaId: Id<'rondas'>
      participantCode: string
    }> = []

    for (const [rondaId, rondaRows] of byRonda) {
      const existingCodes = new Set<string>()
      const codeCounts = new Map<string, number>()

      for (const row of rondaRows) {
        if (!row.participantCode) continue
        codeCounts.set(row.participantCode, (codeCounts.get(row.participantCode) ?? 0) + 1)
        existingCodes.add(row.participantCode)
      }

      for (const [participantCode, count] of codeCounts) {
        if (count > 1) {
          duplicateCodes.push({ rondaId, participantCode, count })
        }
      }

      for (const row of rondaRows) {
        if (row.participantCode) continue
        missing += 1
        planned.push({
          participanteId: row._id,
          rondaId,
          participantCode: generateUniqueBackfillParticipantCode(existingCodes),
        })
      }
    }

    if (duplicateCodes.length > 0) {
      return {
        ok: false,
        dryRun,
        total: rows.length,
        missing,
        updated: 0,
        duplicateCodes,
        planned: dryRun ? planned : [],
      }
    }

    if (!dryRun) {
      for (const item of planned) {
        await ctx.db.patch(item.participanteId, {
          participantCode: item.participantCode,
        })
        updated += 1
      }
    }

    return {
      ok: true,
      dryRun,
      total: rows.length,
      missing,
      updated,
      duplicateCodes,
      planned: dryRun ? planned : [],
    }
  },
})

type ReplicateCodePlan = {
  participanteId: Id<'rondaParticipantes'>
  email: string
  participantProfile: 'member' | 'member_special'
  anterior: number | null
  replicateCode: number
}

/**
 * Indica por que una ronda tiene resultados PT. Se considera que los tiene si hay envios
 * finales (ya exportables a pt_app) o puntajes, evaluaciones o resultados de pt_app importados.
 */
async function motivosResultadosRonda(ctx: QueryCtx, rondaId: Id<'rondas'>): Promise<string[]> {
  const [envios, score, evaluacion, resultadoPtApp] = await Promise.all([
    ctx.db.query('enviosPt').withIndex('by_ronda', (q) => q.eq('rondaId', rondaId)).collect(),
    ctx.db.query('ptScores').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).first(),
    ctx.db.query('ptEvaluaciones').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).first(),
    ctx.db.query('sgcResultadosPtApp').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).first(),
  ])
  const motivos: string[] = []
  const finales = envios.filter((e) => e.finalSubmittedAt != null).length
  if (finales > 0) motivos.push(`${finales} envio(s) PT finales`)
  if (score) motivos.push('puntajes importados')
  if (evaluacion) motivos.push('evaluacion PT')
  if (resultadoPtApp) motivos.push('resultados de pt_app')
  return motivos
}

/**
 * Normaliza replicateCode segun la convencion pt_app: referencia = 1, participantes 2, 3, ...
 * La referencia recibe 1 aunque un participante ya lo tenga, y el participante que choque
 * pasa al siguiente codigo libre (>= 2). Idempotente. Por defecto dryRun = true.
 *
 * Las rondas con resultados PT (envios finales o datos importados) se excluyen: su CSV para
 * pt_app pudo exportarse ya con los codigos actuales. Solo se tocan si se listan en
 * incluirRondasConResultados, como correccion aparte y revisada.
 */
export const backfillReplicateCodes = internalMutation({
  args: {
    dryRun: v.optional(v.boolean()),
    incluirRondasConResultados: v.optional(v.array(v.id('rondas'))),
  },
  handler: async (ctx, { dryRun = true, incluirRondasConResultados = [] }) => {
    const incluidas = new Set<Id<'rondas'>>(incluirRondasConResultados)
    const rows = await ctx.db.query('rondaParticipantes').collect()
    const byRonda = new Map<Id<'rondas'>, typeof rows>()
    for (const row of rows) {
      const rondaRows = byRonda.get(row.rondaId) ?? []
      rondaRows.push(row)
      byRonda.set(row.rondaId, rondaRows)
    }

    const planned: Array<ReplicateCodePlan & { rondaId: Id<'rondas'>; codigo: string }> = []
    const excluidas: Array<{ rondaId: Id<'rondas'>; codigo: string; motivos: string[]; cambios: ReplicateCodePlan[] }> = []
    for (const [rondaId, rondaRows] of byRonda) {
      const cambios = planReplicateCodes(rondaRows)
      if (cambios.length === 0) continue
      const porId = new Map(rondaRows.map((row) => [row._id, row]))
      const detalle: ReplicateCodePlan[] = cambios.map((cambio) => {
        const row = porId.get(cambio.participanteId)!
        return { ...cambio, email: row.email, participantProfile: row.participantProfile }
      })
      const codigo = (await ctx.db.get(rondaId))?.codigo ?? String(rondaId)
      const motivos = await motivosResultadosRonda(ctx, rondaId)
      if (motivos.length > 0 && !incluidas.has(rondaId)) {
        excluidas.push({ rondaId, codigo, motivos, cambios: detalle })
        continue
      }
      planned.push(...detalle.map((item) => ({ ...item, rondaId, codigo })))
    }

    if (!dryRun) {
      for (const item of planned) {
        await ctx.db.patch(item.participanteId, { replicateCode: item.replicateCode })
      }
    }

    return {
      dryRun,
      total: rows.length,
      cambios: planned.length,
      asignados: planned.filter((item) => item.anterior === null).length,
      renumerados: planned.filter((item) => item.anterior !== null).length,
      updated: dryRun ? 0 : planned.length,
      planned,
      excluidas,
    }
  },
})

/**
 * Borra los envios PT en borrador (sin finalSubmittedAt) de un cupo, por ejemplo datos de prueba.
 * Los envios finales no se tocan nunca. Solo admite cupos pendientes (sin reclamar), porque
 * reclamar un cupo reutiliza la fila y el laboratorio veria esos borradores en su formulario.
 * Por defecto dryRun = true.
 */
export const eliminarBorradoresPT = internalMutation({
  args: {
    participanteId: v.id('rondaParticipantes'),
    dryRun: v.optional(v.boolean()),
  },
  handler: async (ctx, { participanteId, dryRun = true }) => {
    const participante = await ctx.db.get(participanteId)
    if (!participante) throw new Error('Participante no encontrado.')
    if (participante.claimedAt) {
      throw new Error('El cupo ya fue reclamado por un laboratorio: sus borradores no se borran desde aqui.')
    }

    const envios = await ctx.db
      .query('enviosPt')
      .withIndex('by_participante', (q) => q.eq('rondaParticipanteId', participanteId))
      .collect()
    const borradores = envios.filter((envio) => envio.finalSubmittedAt == null)

    if (!dryRun) {
      for (const envio of borradores) await ctx.db.delete(envio._id)
    }

    return {
      dryRun,
      participanteId,
      participantCode: participante.participantCode ?? null,
      email: participante.email,
      borradores: borradores.length,
      finalesConservados: envios.length - borradores.length,
      eliminados: dryRun ? 0 : borradores.length,
    }
  },
})

export const insertRonda = internalMutation({
  args: {
    codigo: v.string(),
    nombre: v.string(),
    estado: v.union(
      v.literal('borrador'),
      v.literal('activa'),
      v.literal('documentacion_pendiente'),
      v.literal('cerrada')
    ),
    createdAt: v.number(),
  },
  handler: async (ctx, args) => ctx.db.insert('rondas', args),
})

export const insertRondaContaminante = internalMutation({
  args: {
    rondaId: v.id('rondas'),
    contaminante: v.union(v.literal('CO'), v.literal('SO2'), v.literal('O3'), v.literal('NO'), v.literal('NO2')),
    niveles: v.number(),
    replicas: v.union(v.literal(2), v.literal(3)),
  },
  handler: async (ctx, args) => ctx.db.insert('rondaContaminantes', args),
})

export const insertRondaParticipante = internalMutation({
  args: {
    rondaId: v.id('rondas'),
    workosUserId: v.string(),
    email: v.string(),
    directorioParticipanteId: v.optional(v.union(v.id('directorioParticipantes'), v.null())),
    invitadoAt: v.number(),
    participantProfile: v.union(v.literal('member'), v.literal('member_special')),
    participantCode: v.optional(v.string()),
    replicateCode: v.optional(v.number()),
    claimedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => ctx.db.insert('rondaParticipantes', clean(args)),
})

export const insertDirectorioParticipante = internalMutation({
  args: {
    nit: v.string(),
    correo: v.string(),
    nombreLaboratorio: v.optional(v.union(v.string(), v.null())),
    nombreResponsable: v.optional(v.union(v.string(), v.null())),
    cargo: v.optional(v.union(v.string(), v.null())),
    ciudad: v.optional(v.union(v.string(), v.null())),
    departamento: v.optional(v.union(v.string(), v.null())),
    telefono: v.optional(v.union(v.string(), v.null())),
    workosUserId: v.optional(v.union(v.string(), v.null())),
    createdAt: v.number(),
    updatedAt: v.number(),
  },
  handler: async (ctx, args) => ctx.db.insert('directorioParticipantes', clean(args)),
})

export const insertRondaPtItem = internalMutation({
  args: {
    rondaId: v.id('rondas'),
    contaminante: v.union(v.literal('CO'), v.literal('SO2'), v.literal('O3'), v.literal('NO'), v.literal('NO2')),
    runCode: v.string(),
    levelLabel: v.string(),
    sortOrder: v.number(),
    createdAt: v.number(),
  },
  handler: async (ctx, args) => ctx.db.insert('rondaPtItems', args),
})

export const insertRondaPtSampleGroup = internalMutation({
  args: {
    rondaId: v.id('rondas'),
    sampleGroup: v.string(),
    sortOrder: v.number(),
    createdAt: v.number(),
  },
  handler: async (ctx, args) => ctx.db.insert('rondaPtSampleGroups', args),
})

export const insertEnvio = internalMutation({
  args: {
    rondaId: v.id('rondas'),
    workosUserId: v.string(),
    contaminante: v.union(v.literal('CO'), v.literal('SO2'), v.literal('O3'), v.literal('NO'), v.literal('NO2')),
    nivel: v.number(),
    valores: v.array(v.number()),
    promedio: v.optional(v.number()),
    incertidumbre: v.optional(v.number()),
    submittedAt: v.number(),
    updatedAt: v.number(),
  },
  handler: async (ctx, args) => ctx.db.insert('envios', clean(args)),
})

export const insertEnvioPt = internalMutation({
  args: {
    rondaId: v.id('rondas'),
    rondaParticipanteId: v.id('rondaParticipantes'),
    ptItemId: v.id('rondaPtItems'),
    sampleGroupId: v.id('rondaPtSampleGroups'),
    d1: v.optional(v.number()),
    d2: v.optional(v.number()),
    d3: v.optional(v.number()),
    meanValue: v.number(),
    sdValue: v.number(),
    ux: v.optional(v.number()),
    k: v.optional(v.number()),
    uxExp: v.optional(v.number()),
    draftSavedAt: v.number(),
    finalSubmittedAt: v.optional(v.number()),
    updatedAt: v.number(),
  },
  handler: async (ctx, args) => ctx.db.insert('enviosPt', clean(args)),
})

export const insertFichaRegistro = internalMutation({
  args: {
    rondaParticipanteId: v.id('rondaParticipantes'),
    nombreLaboratorio: v.optional(v.string()),
    nombreResponsable: v.optional(v.string()),
    cargo: v.optional(v.string()),
    ciudad: v.optional(v.string()),
    departamento: v.optional(v.string()),
    telefono: v.optional(v.string()),
    transporte: v.optional(v.string()),
    horaLlegada: v.optional(v.string()),
    estacionamiento: v.boolean(),
    observaciones: v.optional(v.string()),
    decDatosCorrectos: v.boolean(),
    decAceptaCondiciones: v.boolean(),
    decCompromisos: v.boolean(),
    decFirmaAutorizada: v.boolean(),
    nombreFirma: v.optional(v.string()),
    estado: v.union(v.literal('borrador'), v.literal('enviado')),
    createdAt: v.number(),
    updatedAt: v.number(),
  },
  handler: async (ctx, args) => ctx.db.insert('fichasRegistro', clean(args)),
})

export const insertFichaAcompanante = internalMutation({
  args: {
    fichaId: v.id('fichasRegistro'),
    sortOrder: v.number(),
    nombreCompleto: v.string(),
    documentoIdentidad: v.string(),
    rol: v.string(),
  },
  handler: async (ctx, args) => ctx.db.insert('fichasAcompanantes', args),
})

export const insertFichaAnalizador = internalMutation({
  args: {
    fichaId: v.id('fichasRegistro'),
    sortOrder: v.number(),
    analito: v.string(),
    fabricante: v.string(),
    modelo: v.string(),
    numeroSerie: v.string(),
    metodoEpa: v.string(),
    fechaUltimaCalibracion: v.optional(v.string()),
    tipoVerificacion: v.string(),
    incertidumbreDeclarada: v.string(),
    unidadSalida: v.string(),
  },
  handler: async (ctx, args) => ctx.db.insert('fichasAnalizadores', clean(args)),
})

export const insertFichaInstrumento = internalMutation({
  args: {
    fichaId: v.id('fichasRegistro'),
    sortOrder: v.number(),
    equipo: v.string(),
    marcaModelo: v.string(),
    numeroSerie: v.string(),
    cantidad: v.number(),
  },
  handler: async (ctx, args) => ctx.db.insert('fichasInstrumentos', args),
})

/**
 * F3 (DIAG 4.6): enlaza los archivos heredados de Convex Storage al objeto `archivos`
 * (`proveedor: 'convex'`), por tabla y por lotes. Idempotente; `dryRun = true` por defecto.
 * No mueve binarios: la copia a Drive es una fase aparte desde Next.
 * Uso: `{ tabla: 'sgcEvidenciaVersiones' }` → revisar `plan` → repetir con `dryRun: false`
 * y el `cursor` devuelto hasta `terminado: true`.
 */
export const migrarStorageAArchivos = internalMutation({
  args: {
    tabla: v.string(),
    dryRun: v.optional(v.boolean()),
    cursor: v.optional(v.union(v.string(), v.null())),
    limite: v.optional(v.number()),
  },
  handler: async (ctx, { tabla, dryRun = true, cursor = null, limite = 50 }) => {
    if (!Number.isInteger(limite) || limite < 1 || limite > 200) throw new Error('limite debe estar entre 1 y 200.')
    if (tabla === 'todas') {
      if (!dryRun) throw new Error('La ejecución real (dryRun: false) debe hacerse tabla por tabla.')
      return resumenMigracionTodasLasTablas(ctx, limite, cursor)
    }
    if (!TABLAS_MIGRABLES.includes(tabla as TablaMigrable)) throw new Error(`Tabla no migrable: ${tabla}`)
    return migrarLote(ctx, { tabla: tabla as TablaMigrable, dryRun, cursor, limite })
  },
})
