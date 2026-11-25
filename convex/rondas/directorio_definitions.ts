import type { Id } from '../_generated/dataModel'
import { v } from 'convex/values'
import { defineRondaMutation, defineRondaQuery } from './definitions'
import { getDirectorioByLookup, resolverVinculoDirectorio, upsertDirectorioFromParticipant } from './directorio'
import { mapDirectorioParticipante } from './mapping'
import { requireManagerIdentity } from '../access'

export const listDirectorioParticipantesDefinition = defineRondaQuery({
  args: {},
  handler: async (ctx) => {
    await requireManagerIdentity(ctx)
    const rows = await ctx.db.query('directorioParticipantes').collect()
    rows.sort((a, b) => {
      const nitCmp = a.nit.localeCompare(b.nit)
      if (nitCmp !== 0) return nitCmp
      return a.correo.localeCompare(b.correo)
    })

    const links = await ctx.db.query('rondaParticipantes').collect()
    const resolverDirectorio = resolverVinculoDirectorio(rows)
    const rondasPorLaboratorio = new Map<Id<'directorioParticipantes'>, Set<Id<'rondas'>>>()
    for (const cupo of links) {
      const laboratorio = resolverDirectorio(cupo)
      if (!laboratorio) continue
      const rondas = rondasPorLaboratorio.get(laboratorio._id) ?? new Set<Id<'rondas'>>()
      rondas.add(cupo.rondaId)
      rondasPorLaboratorio.set(laboratorio._id, rondas)
    }

    return rows.map((row) => ({
      ...mapDirectorioParticipante(row),
      rondas_count: rondasPorLaboratorio.get(row._id)?.size ?? 0,
    }))
  },
})

export const getDirectorioParticipanteByLookupDefinition = defineRondaQuery({
  args: { lookup: v.string() },
  handler: async (ctx, { lookup }) => {
    await requireManagerIdentity(ctx)
    const row = await getDirectorioByLookup(ctx, lookup)
    if (!row) return null
    return mapDirectorioParticipante(row)
  },
})

export const upsertDirectorioParticipanteDefinition = defineRondaMutation({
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
  },
  handler: async (ctx, args) => {
    await requireManagerIdentity(ctx)
    return upsertDirectorioFromParticipant(ctx, args)
  },
})
