import { errorArchivo, exigirServidor, servidorArg } from '../archivos/servidor'
import { esSubidaCaducadaPorCron, MENSAJE_STORAGE_RECHAZADO, MENSAJE_SUBIDA_CADUCADA, retirarArchivoVinculado, urlArchivoApp } from '../archivos/vinculo'
import { ConvexError, v } from 'convex/values'
import { query, mutation, QueryCtx, MutationCtx } from '../_generated/server'
import { Doc, Id } from '../_generated/dataModel'
import { requireManagerIdentity, requireParticipantOrAdminForFicha, requireParticipantOrAdminForRondaParticipante } from '../access'

/** H3 (punto 6): los soportes ARL nunca exponen URL firmada al cliente; heredados pasan por el proxy de Next. */
function urlArlAcompanante(
  fichaId: Id<'fichasRegistro'>,
  acompanante: Pick<Doc<'fichasAcompanantes'>, '_id' | 'seguridadSocialArlArchivoId' | 'seguridadSocialArlStorageId'>,
): string | null {
  if (acompanante.seguridadSocialArlArchivoId) return urlArchivoApp(acompanante.seguridadSocialArlArchivoId)
  if (acompanante.seguridadSocialArlStorageId) {
    return `/api/fichas/${encodeURIComponent(String(fichaId))}/acompanantes/${encodeURIComponent(String(acompanante._id))}/arl`
  }
  return null
}

async function getLatestFichaByRondaParticipante(
  ctx: QueryCtx | MutationCtx,
  rondaParticipanteId: Id<'rondaParticipantes'>
): Promise<Doc<'fichasRegistro'> | null> {
  const fichas = await ctx.db
    .query('fichasRegistro')
    .withIndex('by_ronda_participante', (q) => q.eq('rondaParticipanteId', rondaParticipanteId))
    .collect()
  fichas.sort((a, b) => b.updatedAt - a.updatedAt)
  return fichas[0] ?? null
}

/**
 * Ficha más reciente del mismo usuario en otra ronda (prefiere una enviada): sus datos base
 * (laboratorio, contacto, analizadores e instrumentos) se reutilizan al crear una ficha nueva.
 */
async function getFichaPreviaDelUsuario(ctx: MutationCtx, participante: Doc<'rondaParticipantes'>) {
  const otros = await ctx.db
    .query('rondaParticipantes')
    .withIndex('by_user', (q) => q.eq('workosUserId', participante.workosUserId))
    .take(100)
  let mejor: Doc<'fichasRegistro'> | null = null
  for (const otro of otros) {
    if (otro._id === participante._id) continue
    const ficha = await getLatestFichaByRondaParticipante(ctx, otro._id)
    if (!ficha) continue
    const rank = (f: Doc<'fichasRegistro'>) => (f.estado === 'enviado' ? 1 : 0)
    if (!mejor || rank(ficha) > rank(mejor) || (rank(ficha) === rank(mejor) && ficha.updatedAt > mejor.updatedAt)) mejor = ficha
  }
  return mejor
}

async function getDirectorioById(
  ctx: QueryCtx | MutationCtx,
  directorioParticipanteId: Id<'directorioParticipantes'> | null | undefined
) {
  if (!directorioParticipanteId) return null
  return ctx.db.get(directorioParticipanteId)
}

async function getDirectorioByLookup(
  ctx: QueryCtx | MutationCtx,
  lookup: string
) {
  const normalized = lookup.trim().toLowerCase()
  if (!normalized) return null
  const byNit = await ctx.db
    .query('directorioParticipantes')
    .withIndex('by_nit', (q) => q.eq('nit', lookup.trim()))
    .first()
  if (byNit) return byNit
  return ctx.db
    .query('directorioParticipantes')
    .withIndex('by_correo', (q) => q.eq('correo', normalized))
    .first()
}

function normalizeLookupValue(value: string) {
  return value.trim().toLowerCase()
}

async function getRondaByFichaId(
  ctx: QueryCtx | MutationCtx,
  fichaId: Id<'fichasRegistro'>
) {
  const ficha = await ctx.db.get(fichaId)
  if (!ficha) return null
  const rp = await ctx.db.get(ficha.rondaParticipanteId)
  if (!rp) return null
  return ctx.db.get(rp.rondaId)
}

function assertRondaActiva(ronda: Doc<'rondas'> | null) {
  if (!ronda) throw new Error('Ronda no encontrada')
  if (ronda.estado !== 'activa') {
    throw new Error('La ronda no está activa y no admite edición')
  }
}

// ---------------------------------------------------------------------------
// Fichas — read
// ---------------------------------------------------------------------------

export const getFichaById = query({
  args: { fichaId: v.id('fichasRegistro') },
  handler: async (ctx, { fichaId }) => {
    await requireParticipantOrAdminForFicha(ctx, fichaId)
    return ctx.db.get(fichaId)
  },
})

export const getFichaByRondaParticipante = query({
  args: { rondaParticipanteId: v.id('rondaParticipantes') },
  handler: async (ctx, { rondaParticipanteId }) => {
    await requireParticipantOrAdminForRondaParticipante(ctx, rondaParticipanteId)
    const ficha = await getLatestFichaByRondaParticipante(ctx, rondaParticipanteId)
    if (!ficha) return null

    const [acompanantes, analizadores, instrumentos] = await Promise.all([
      ctx.db.query('fichasAcompanantes').withIndex('by_ficha', (q) => q.eq('fichaId', ficha._id)).collect(),
      ctx.db.query('fichasAnalizadores').withIndex('by_ficha', (q) => q.eq('fichaId', ficha._id)).collect(),
      ctx.db.query('fichasInstrumentos').withIndex('by_ficha', (q) => q.eq('fichaId', ficha._id)).collect(),
    ])

    acompanantes.sort((a, b) => a.sortOrder - b.sortOrder)
    analizadores.sort((a, b) => a.sortOrder - b.sortOrder)
    instrumentos.sort((a, b) => a.sortOrder - b.sortOrder)

    const acompanantesConUrl = acompanantes.map((acompanante) => ({
      ...acompanante,
      seguridadSocialArlUrl: urlArlAcompanante(ficha._id, acompanante),
    }))

    return { ...ficha, acompanantes: acompanantesConUrl, analizadores, instrumentos }
  },
})

/** H3 (punto 6): resuelve en el servidor el soporte ARL (Drive o heredado) para la ruta proxy de Next. */
export const getAcompananteArlDescarga = query({
  args: {
    ...servidorArg,
    fichaId: v.id('fichasRegistro'),
    acompananteId: v.id('fichasAcompanantes'),
  },
  handler: async (ctx, { servidor, fichaId, acompananteId }) => {
    await exigirServidor(servidor)
    await requireParticipantOrAdminForFicha(ctx, fichaId)
    const acompanante = await ctx.db.get(acompananteId)
    if (!acompanante || acompanante.fichaId !== fichaId) return null
    if (acompanante.seguridadSocialArlArchivoId) {
      const archivo = await ctx.db.get(acompanante.seguridadSocialArlArchivoId)
      if (!archivo || archivo.estado !== 'activo') return null
      return {
        archivoId: archivo._id,
        storageUrl: null,
        nombre: archivo.nombre,
        mimeType: archivo.mimeType,
      }
    }
    if (!acompanante.seguridadSocialArlStorageId) return null
    const storageUrl = await ctx.storage.getUrl(acompanante.seguridadSocialArlStorageId)
    if (!storageUrl) return null
    return {
      archivoId: null,
      storageUrl,
      nombre: acompanante.seguridadSocialArlFileName ?? 'seguridad-social-arl.pdf',
      mimeType: acompanante.seguridadSocialArlContentType ?? 'application/pdf',
    }
  },
})

export const getFichaDirectorioPreview = query({
  args: { lookup: v.string() },
  handler: async (ctx, { lookup }) => {
    await requireManagerIdentity(ctx)
    const directorio = await getDirectorioByLookup(ctx, lookup)
    if (!directorio) return null
    return {
      id: directorio._id,
      nit: directorio.nit,
      correo: directorio.correo,
      nombre_laboratorio: directorio.nombreLaboratorio ?? null,
      nombre_responsable: directorio.nombreResponsable ?? null,
      cargo: directorio.cargo ?? null,
      ciudad: directorio.ciudad ?? null,
      departamento: directorio.departamento ?? null,
      telefono: directorio.telefono ?? null,
    }
  },
})

export const getFichaResumenByRondaParticipante = query({
  args: { rondaParticipanteId: v.id('rondaParticipantes') },
  handler: async (ctx, { rondaParticipanteId }) => {
    await requireParticipantOrAdminForRondaParticipante(ctx, rondaParticipanteId)
    const ficha = await getLatestFichaByRondaParticipante(ctx, rondaParticipanteId)
    if (!ficha) return null
    return { id: ficha._id, rondaParticipanteId: ficha.rondaParticipanteId, estado: ficha.estado }
  },
})

export const findFichaTemplateByLookup = query({
  args: {
    lookup: v.string(),
    excludeFichaId: v.optional(v.id('fichasRegistro')),
  },
  handler: async (ctx, { lookup, excludeFichaId }) => {
    await requireManagerIdentity(ctx)
    const normalizedLookup = normalizeLookupValue(lookup)
    if (!normalizedLookup) return null

    const fichas = await ctx.db.query('fichasRegistro').collect()
    const matches = fichas.filter((ficha) => {
      if (excludeFichaId && ficha._id === excludeFichaId) return false
      const correo = normalizeLookupValue(String(ficha.correoLaboratorio ?? ''))
      const nit = normalizeLookupValue(String(ficha.nitLaboratorio ?? ''))
      return correo === normalizedLookup || nit === normalizedLookup
    })

    if (matches.length === 0) return null

    matches.sort((a, b) => b.updatedAt - a.updatedAt)
    const ficha = matches[0]

    const [acompanantes, analizadores, instrumentos] = await Promise.all([
      ctx.db.query('fichasAcompanantes').withIndex('by_ficha', (q) => q.eq('fichaId', ficha._id)).collect(),
      ctx.db.query('fichasAnalizadores').withIndex('by_ficha', (q) => q.eq('fichaId', ficha._id)).collect(),
      ctx.db.query('fichasInstrumentos').withIndex('by_ficha', (q) => q.eq('fichaId', ficha._id)).collect(),
    ])

    acompanantes.sort((a, b) => a.sortOrder - b.sortOrder)
    analizadores.sort((a, b) => a.sortOrder - b.sortOrder)
    instrumentos.sort((a, b) => a.sortOrder - b.sortOrder)

    const acompanantesConUrl = acompanantes.map((acompanante) => ({
      ...acompanante,
      seguridadSocialArlUrl: urlArlAcompanante(ficha._id, acompanante),
    }))

    return { ...ficha, acompanantes: acompanantesConUrl, analizadores, instrumentos }
  },
})

export const listFichaResumenesByRpIds = query({
  args: { rpIds: v.array(v.id('rondaParticipantes')) },
  handler: async (ctx, { rpIds }) => {
    await requireManagerIdentity(ctx)
    if (rpIds.length === 0) return {}
    const fichas = await Promise.all(
      rpIds.map((rpId) => getLatestFichaByRondaParticipante(ctx, rpId))
    )
    const result: Record<string, { id: string; rondaParticipanteId: string; estado: string }> = {}
    for (const ficha of fichas) {
      if (ficha) result[ficha.rondaParticipanteId] = { id: ficha._id, rondaParticipanteId: ficha.rondaParticipanteId, estado: ficha.estado }
    }
    return result
  },
})

export const listFichaResumenesByRonda = query({
  args: { rondaId: v.id('rondas') },
  handler: async (ctx, { rondaId }) => {
    await requireManagerIdentity(ctx)
    const participantes = await ctx.db
      .query('rondaParticipantes')
      .withIndex('by_ronda', (q) => q.eq('rondaId', rondaId))
      .collect()

    const fichas = await Promise.all(
      participantes.map((p) => getLatestFichaByRondaParticipante(ctx, p._id))
    )

    const result: Record<string, { id: string; rondaParticipanteId: string; estado: string }> = {}
    for (const ficha of fichas) {
      if (ficha) result[ficha.rondaParticipanteId] = { id: ficha._id, rondaParticipanteId: ficha.rondaParticipanteId, estado: ficha.estado }
    }
    return result
  },
})

// ---------------------------------------------------------------------------
// Fichas — mutations
// ---------------------------------------------------------------------------

export const getOrCreateFicha = mutation({
  args: { rondaParticipanteId: v.id('rondaParticipantes') },
  handler: async (ctx, { rondaParticipanteId }) => {
    await requireParticipantOrAdminForRondaParticipante(ctx, rondaParticipanteId)
    const participante = await ctx.db.get(rondaParticipanteId)
    if (!participante) throw new Error('Participante no encontrado.')
    const ronda = await ctx.db.get(participante.rondaId)
    assertRondaActiva(ronda)

    const existing = await getLatestFichaByRondaParticipante(ctx, rondaParticipanteId)
    if (existing) return existing._id

    const directorio = await getDirectorioById(ctx, participante.directorioParticipanteId)
    // Datos base reutilizables: los de la ficha previa del mismo usuario y, si faltan, el directorio.
    const previa = await getFichaPreviaDelUsuario(ctx, participante)
    const now = Date.now()
    const insertedId = await ctx.db.insert('fichasRegistro', {
      rondaParticipanteId,
      directorioParticipanteId: participante.directorioParticipanteId ?? null,
      nitLaboratorio: previa?.nitLaboratorio ?? directorio?.nit ?? null,
      correoLaboratorio: previa?.correoLaboratorio ?? directorio?.correo ?? participante.email ?? null,
      nombreLaboratorio: previa?.nombreLaboratorio ?? directorio?.nombreLaboratorio ?? null,
      nombreResponsable: previa?.nombreResponsable ?? directorio?.nombreResponsable ?? null,
      cargo: previa?.cargo ?? directorio?.cargo ?? null,
      ciudad: previa?.ciudad ?? directorio?.ciudad ?? null,
      departamento: previa?.departamento ?? directorio?.departamento ?? null,
      telefono: previa?.telefono ?? directorio?.telefono ?? null,
      estacionamiento: false,
      decDatosCorrectos: false,
      decAceptaCondiciones: false,
      decCompromisos: false,
      decProcedimientosCalaire: false,
      decFirmaAutorizada: false,
      estado: 'borrador',
      createdAt: now,
      updatedAt: now,
    })
    if (previa) {
      const analizadores = await ctx.db.query('fichasAnalizadores').withIndex('by_ficha', (q) => q.eq('fichaId', previa._id)).collect()
      for (const { _id, _creationTime, fichaId, ...analizador } of analizadores) {
        void _id; void _creationTime; void fichaId
        await ctx.db.insert('fichasAnalizadores', { ...analizador, fichaId: insertedId })
      }
      const instrumentos = await ctx.db.query('fichasInstrumentos').withIndex('by_ficha', (q) => q.eq('fichaId', previa._id)).collect()
      for (const { _id, _creationTime, fichaId, ...instrumento } of instrumentos) {
        void _id; void _creationTime; void fichaId
        await ctx.db.insert('fichasInstrumentos', { ...instrumento, fichaId: insertedId })
      }
    }
    const inserted = await getLatestFichaByRondaParticipante(ctx, rondaParticipanteId)
    return inserted?._id ?? insertedId
  },
})

export const upsertFichaScalar = mutation({
  args: {
    fichaId: v.id('fichasRegistro'),
    field: v.union(
      v.literal('nitLaboratorio'),
      v.literal('correoLaboratorio'),
      v.literal('nombreLaboratorio'),
      v.literal('nombreResponsable'),
      v.literal('cargo'),
      v.literal('ciudad'),
      v.literal('departamento'),
      v.literal('telefono'),
      v.literal('transporte'),
      v.literal('diaLlegada'),
      v.literal('horaLlegada'),
      v.literal('estacionamiento'),
      v.literal('observaciones'),
      v.literal('justificacionCambioEquipo'),
      v.literal('decDatosCorrectos'),
      v.literal('decAceptaCondiciones'),
      v.literal('decCompromisos'),
      v.literal('decProcedimientosCalaire'),
      v.literal('decFirmaAutorizada'),
      v.literal('nombreFirma'),
    ),
    valueString:  v.optional(v.union(v.string(), v.null())),
    valueBoolean: v.optional(v.boolean()),
  },
  handler: async (ctx, { fichaId, field, valueString, valueBoolean }) => {
    await requireParticipantOrAdminForFicha(ctx, fichaId)
    const ficha = await ctx.db.get(fichaId)
    if (!ficha) throw new Error('Ficha no encontrada')

    const ronda = await getRondaByFichaId(ctx, fichaId)
    assertRondaActiva(ronda)

    const hasValue = valueBoolean !== undefined || valueString !== undefined
    if (!hasValue) {
      await ctx.db.patch(fichaId, { updatedAt: Date.now() })
      return
    }

    const value = valueBoolean !== undefined ? valueBoolean : valueString
    await ctx.db.patch(fichaId, { [field]: value, updatedAt: Date.now() })

    if ([
      'nitLaboratorio',
      'correoLaboratorio',
      'nombreLaboratorio',
      'nombreResponsable',
      'cargo',
      'ciudad',
      'departamento',
      'telefono',
    ].includes(field)) {
      const directorio = await getDirectorioById(ctx, ficha.directorioParticipanteId)
      if (directorio) {
        const patch: Record<string, string | null> = {}
        if (field === 'nitLaboratorio' && typeof value === 'string') patch.nit = value.trim()
        if (field === 'correoLaboratorio' && typeof value === 'string') patch.correo = value.trim().toLowerCase()
        if (field === 'nombreLaboratorio') patch.nombreLaboratorio = value as string | null
        if (field === 'nombreResponsable') patch.nombreResponsable = value as string | null
        if (field === 'cargo') patch.cargo = value as string | null
        if (field === 'ciudad') patch.ciudad = value as string | null
        if (field === 'departamento') patch.departamento = value as string | null
        if (field === 'telefono') patch.telefono = value as string | null
        await ctx.db.patch(directorio._id, {
          ...patch,
          updatedAt: Date.now(),
        } as never)
      }
    }
  },
})

export const adminUpsertFichaScalar = mutation({
  args: {
    fichaId: v.id('fichasRegistro'),
    field: v.union(
      v.literal('nitLaboratorio'),
      v.literal('correoLaboratorio'),
      v.literal('nombreLaboratorio'),
      v.literal('nombreResponsable'),
      v.literal('cargo'),
      v.literal('ciudad'),
      v.literal('departamento'),
      v.literal('telefono'),
      v.literal('transporte'),
      v.literal('diaLlegada'),
      v.literal('horaLlegada'),
      v.literal('estacionamiento'),
      v.literal('observaciones'),
      v.literal('justificacionCambioEquipo'),
      v.literal('decDatosCorrectos'),
      v.literal('decAceptaCondiciones'),
      v.literal('decCompromisos'),
      v.literal('decProcedimientosCalaire'),
      v.literal('decFirmaAutorizada'),
      v.literal('nombreFirma'),
    ),
    valueString:  v.optional(v.union(v.string(), v.null())),
    valueBoolean: v.optional(v.boolean()),
  },
  handler: async (ctx, { fichaId, field, valueString, valueBoolean }) => {
    await requireManagerIdentity(ctx)
    const ficha = await ctx.db.get(fichaId)
    if (!ficha) throw new Error('Ficha no encontrada')

    const ronda = await getRondaByFichaId(ctx, fichaId)
    assertRondaActiva(ronda)

    const hasValue = valueBoolean !== undefined || valueString !== undefined
    if (!hasValue) {
      await ctx.db.patch(fichaId, { updatedAt: Date.now() })
      return
    }

    const value = valueBoolean !== undefined ? valueBoolean : valueString
    await ctx.db.patch(fichaId, { [field]: value, updatedAt: Date.now() })
  },
})

type AcompananteInput = {
  sortOrder: number
  nombreCompleto: string
  documentoIdentidad: string
  correo?: string | null
  telefono?: string | null
  rol: string
  seguridadSocialArlStorageId?: Id<'_storage'> | null
  seguridadSocialArlArchivoId?: Id<'archivos'> | null
  seguridadSocialArlFileName?: string | null
  seguridadSocialArlContentType?: string | null
  seguridadSocialArlSize?: number | null
}

/**
 * F2 + H3 (punto 4c): valida cada soporte ARL, deriva nombre/tipo/tamaño del registro `archivos`
 * cuando hay `seguridadSocialArlArchivoId` y prohíbe combinar un `archivoId` con un `storageId`
 * heredado distinto del que ya tenía esa fila.
 */
async function validarYNormalizarArchivosArl(
  ctx: MutationCtx,
  ficha: Doc<'fichasRegistro'>,
  items: AcompananteInput[],
  existentes: Array<Doc<'fichasAcompanantes'>>,
): Promise<AcompananteInput[]> {
  // F4: un PDF heredado de Convex Storage solo se conserva; nunca se registra uno nuevo.
  const heredados = new Map(existentes.filter((fila) => fila.seguridadSocialArlStorageId).map((fila) => [fila.seguridadSocialArlStorageId, fila]))
  for (const item of items) {
    const storageId = item.seguridadSocialArlStorageId
    if (storageId && !heredados.has(storageId)) throw errorArchivo(400, MENSAJE_STORAGE_RECHAZADO)
    if (item.seguridadSocialArlArchivoId && storageId && !existentes.some((fila) =>
      fila.documentoIdentidad.trim() === item.documentoIdentidad.trim() && fila.seguridadSocialArlStorageId === storageId
    )) {
      throw errorArchivo(400, 'No se puede combinar un archivo de Drive con un soporte ARL heredado de otro acompañante.')
    }
  }
  const normalizados: AcompananteInput[] = []
  for (const item of items) {
    if (!item.seguridadSocialArlArchivoId) {
      const storageId = item.seguridadSocialArlStorageId
      const anterior = storageId && (existentes.find((fila) =>
        fila.seguridadSocialArlStorageId === storageId && fila.documentoIdentidad.trim() === item.documentoIdentidad.trim()
      ) ?? heredados.get(storageId))
      normalizados.push(anterior ? {
        ...item,
        seguridadSocialArlFileName: anterior.seguridadSocialArlFileName,
        seguridadSocialArlContentType: anterior.seguridadSocialArlContentType,
        seguridadSocialArlSize: anterior.seguridadSocialArlSize,
      } : item)
      continue
    }
    const archivo = await ctx.db.get(item.seguridadSocialArlArchivoId)
    if (archivo && archivo.rondaParticipanteId === ficha.rondaParticipanteId && esSubidaCaducadaPorCron(archivo)) {
      throw new ConvexError({ codigo: 410, mensaje: MENSAJE_SUBIDA_CADUCADA, archivoId: item.seguridadSocialArlArchivoId })
    }
    if (!archivo || archivo.estado !== 'activo' || archivo.rondaParticipanteId !== ficha.rondaParticipanteId) {
      throw errorArchivo(404, 'El PDF de seguridad social y ARL no está disponible.')
    }
    // F4 (#16): el registro de Drive debe ser un PDF de hasta 10 MB.
    if (archivo.mimeType !== 'application/pdf' || archivo.tamano > 10 * 1024 * 1024) {
      throw errorArchivo(400, 'El soporte de seguridad social y ARL debe ser un PDF de hasta 10 MB.')
    }
    if (archivo.entidadId && archivo.entidadId !== ficha._id) throw errorArchivo(409, 'El PDF de seguridad social y ARL pertenece a otra ficha.')
    if (!archivo.entidadId) await ctx.db.patch(archivo._id, { entidadTipo: 'fichasRegistro', entidadId: ficha._id })
    // H3 (punto 4c): metadatos derivados del registro confiable `archivos`, no del cliente.
    normalizados.push({
      ...item,
      seguridadSocialArlFileName: archivo.nombre,
      seguridadSocialArlContentType: archivo.mimeType,
      seguridadSocialArlSize: archivo.tamano,
    })
  }
  return normalizados
}

/** H2 (punto 3): retira los PDF de ARL reemplazados o eliminados junto al acompañante. */
async function retirarArlDesvinculados(
  ctx: MutationCtx,
  fichaId: Id<'fichasRegistro'>,
  existentes: Array<Doc<'fichasAcompanantes'>>,
  items: Array<{ seguridadSocialArlArchivoId?: Id<'archivos'> | null }>,
) {
  const vigentes = new Set(
    items.map((item) => item.seguridadSocialArlArchivoId).filter((id): id is Id<'archivos'> => Boolean(id)),
  )
  const retirados = new Set<Id<'archivos'>>()
  for (const fila of existentes) {
    const id = fila.seguridadSocialArlArchivoId
    if (id && !vigentes.has(id) && !retirados.has(id)) {
      retirados.add(id)
      await retirarArchivoVinculado(ctx, id, { entidadTipo: 'fichasRegistro', entidadId: fichaId })
    }
  }
}

export const replaceAcompanantes = mutation({
  args: {
    fichaId: v.id('fichasRegistro'),
    items: v.array(v.object({
      sortOrder:          v.number(),
      nombreCompleto:     v.string(),
      documentoIdentidad: v.string(),
      correo:             v.optional(v.union(v.string(), v.null())),
      telefono:           v.optional(v.union(v.string(), v.null())),
      rol:                v.string(),
      seguridadSocialArlStorageId: v.optional(v.union(v.id('_storage'), v.null())),
      seguridadSocialArlArchivoId: v.optional(v.union(v.id('archivos'), v.null())),
      seguridadSocialArlFileName:  v.optional(v.union(v.string(), v.null())),
      seguridadSocialArlContentType: v.optional(v.union(v.string(), v.null())),
      seguridadSocialArlSize:      v.optional(v.union(v.number(), v.null())),
    })),
  },
  handler: async (ctx, { fichaId, items }) => {
    await requireParticipantOrAdminForFicha(ctx, fichaId)
    const ficha = await ctx.db.get(fichaId)
    if (!ficha) throw new Error('Ficha no encontrada')

    const ronda = await getRondaByFichaId(ctx, fichaId)
    assertRondaActiva(ronda)

    const existing = await ctx.db
      .query('fichasAcompanantes')
      .withIndex('by_ficha', (q) => q.eq('fichaId', fichaId))
      .collect()
    const normalizados = await validarYNormalizarArchivosArl(ctx, ficha, items, existing)
    await Promise.all(existing.map((r) => ctx.db.delete(r._id)))
    await Promise.all(normalizados.map((item) => ctx.db.insert('fichasAcompanantes', { fichaId, ...item })))
    await retirarArlDesvinculados(ctx, fichaId, existing, normalizados)
    await ctx.db.patch(fichaId, { updatedAt: Date.now() })
  },
})

export const adminReplaceAcompanantes = mutation({
  args: {
    fichaId: v.id('fichasRegistro'),
    items: v.array(v.object({
      sortOrder:          v.number(),
      nombreCompleto:     v.string(),
      documentoIdentidad: v.string(),
      correo:             v.optional(v.union(v.string(), v.null())),
      telefono:           v.optional(v.union(v.string(), v.null())),
      rol:                v.string(),
      seguridadSocialArlStorageId: v.optional(v.union(v.id('_storage'), v.null())),
      seguridadSocialArlArchivoId: v.optional(v.union(v.id('archivos'), v.null())),
      seguridadSocialArlFileName:  v.optional(v.union(v.string(), v.null())),
      seguridadSocialArlContentType: v.optional(v.union(v.string(), v.null())),
      seguridadSocialArlSize:      v.optional(v.union(v.number(), v.null())),
    })),
  },
  handler: async (ctx, { fichaId, items }) => {
    await requireManagerIdentity(ctx)
    const ficha = await ctx.db.get(fichaId)
    if (!ficha) throw new Error('Ficha no encontrada')

    const ronda = await getRondaByFichaId(ctx, fichaId)
    assertRondaActiva(ronda)

    const existing = await ctx.db
      .query('fichasAcompanantes')
      .withIndex('by_ficha', (q) => q.eq('fichaId', fichaId))
      .collect()
    const normalizados = await validarYNormalizarArchivosArl(ctx, ficha, items, existing)
    await Promise.all(existing.map((r) => ctx.db.delete(r._id)))
    await Promise.all(normalizados.map((item) => ctx.db.insert('fichasAcompanantes', { fichaId, ...item })))
    await retirarArlDesvinculados(ctx, fichaId, existing, normalizados)
    await ctx.db.patch(fichaId, { updatedAt: Date.now() })
  },
})

export const replaceAnalizadores = mutation({
  args: {
    fichaId: v.id('fichasRegistro'),
    items: v.array(v.object({
      sortOrder:              v.number(),
      analito:                v.string(),
      fabricante:             v.string(),
      modelo:                 v.string(),
      numeroSerie:            v.string(),
      metodoEpa:              v.string(),
      fechaUltimaCalibracion: v.optional(v.string()),
      tipoVerificacion:       v.string(),
      incertidumbreDeclarada: v.string(),
      unidadSalida:           v.string(),
    })),
  },
  handler: async (ctx, { fichaId, items }) => {
    await requireParticipantOrAdminForFicha(ctx, fichaId)
    const ficha = await ctx.db.get(fichaId)
    if (!ficha) throw new Error('Ficha no encontrada')

    const ronda = await getRondaByFichaId(ctx, fichaId)
    assertRondaActiva(ronda)

    const existing = await ctx.db
      .query('fichasAnalizadores')
      .withIndex('by_ficha', (q) => q.eq('fichaId', fichaId))
      .collect()
    await Promise.all(existing.map((r) => ctx.db.delete(r._id)))
    await Promise.all(items.map((item) => ctx.db.insert('fichasAnalizadores', { fichaId, ...item })))
    await ctx.db.patch(fichaId, { updatedAt: Date.now() })
  },
})

export const adminReplaceAnalizadores = mutation({
  args: {
    fichaId: v.id('fichasRegistro'),
    items: v.array(v.object({
      sortOrder:              v.number(),
      analito:                v.string(),
      fabricante:             v.string(),
      modelo:                 v.string(),
      numeroSerie:            v.string(),
      metodoEpa:              v.string(),
      fechaUltimaCalibracion: v.optional(v.string()),
      tipoVerificacion:       v.string(),
      incertidumbreDeclarada: v.string(),
      unidadSalida:           v.string(),
    })),
  },
  handler: async (ctx, { fichaId, items }) => {
    await requireManagerIdentity(ctx)
    const ficha = await ctx.db.get(fichaId)
    if (!ficha) throw new Error('Ficha no encontrada')

    const ronda = await getRondaByFichaId(ctx, fichaId)
    assertRondaActiva(ronda)

    const existing = await ctx.db
      .query('fichasAnalizadores')
      .withIndex('by_ficha', (q) => q.eq('fichaId', fichaId))
      .collect()
    await Promise.all(existing.map((r) => ctx.db.delete(r._id)))
    await Promise.all(items.map((item) => ctx.db.insert('fichasAnalizadores', { fichaId, ...item })))
    await ctx.db.patch(fichaId, { updatedAt: Date.now() })
  },
})

export const replaceInstrumentos = mutation({
  args: {
    fichaId: v.id('fichasRegistro'),
    items: v.array(v.object({
      sortOrder:   v.number(),
      equipo:      v.string(),
      marcaModelo: v.string(),
      numeroSerie: v.string(),
      cantidad:    v.number(),
    })),
  },
  handler: async (ctx, { fichaId, items }) => {
    await requireParticipantOrAdminForFicha(ctx, fichaId)
    const ficha = await ctx.db.get(fichaId)
    if (!ficha) throw new Error('Ficha no encontrada')

    const ronda = await getRondaByFichaId(ctx, fichaId)
    assertRondaActiva(ronda)

    const existing = await ctx.db
      .query('fichasInstrumentos')
      .withIndex('by_ficha', (q) => q.eq('fichaId', fichaId))
      .collect()
    await Promise.all(existing.map((r) => ctx.db.delete(r._id)))
    await Promise.all(items.map((item) => ctx.db.insert('fichasInstrumentos', { fichaId, ...item })))
    await ctx.db.patch(fichaId, { updatedAt: Date.now() })
  },
})

export const adminReplaceInstrumentos = mutation({
  args: {
    fichaId: v.id('fichasRegistro'),
    items: v.array(v.object({
      sortOrder:   v.number(),
      equipo:      v.string(),
      marcaModelo: v.string(),
      numeroSerie: v.string(),
      cantidad:    v.number(),
    })),
  },
  handler: async (ctx, { fichaId, items }) => {
    await requireManagerIdentity(ctx)
    const ficha = await ctx.db.get(fichaId)
    if (!ficha) throw new Error('Ficha no encontrada')

    const ronda = await getRondaByFichaId(ctx, fichaId)
    assertRondaActiva(ronda)

    const existing = await ctx.db
      .query('fichasInstrumentos')
      .withIndex('by_ficha', (q) => q.eq('fichaId', fichaId))
      .collect()
    await Promise.all(existing.map((r) => ctx.db.delete(r._id)))
    await Promise.all(items.map((item) => ctx.db.insert('fichasInstrumentos', { fichaId, ...item })))
    await ctx.db.patch(fichaId, { updatedAt: Date.now() })
  },
})

export const submitFicha = mutation({
  args: { fichaId: v.id('fichasRegistro') },
  handler: async (ctx, { fichaId }) => {
    await requireParticipantOrAdminForFicha(ctx, fichaId)
    const ficha = await ctx.db.get(fichaId)
    if (!ficha) throw new Error('Ficha no encontrada')
    if (ficha.estado !== 'borrador') throw new Error('Ficha no en estado borrador')

    const ronda = await getRondaByFichaId(ctx, fichaId)
    assertRondaActiva(ronda)

    await ctx.db.patch(fichaId, { estado: 'enviado', updatedAt: Date.now() })
  },
})

export const reabrirFicha = mutation({
  args: { fichaId: v.id('fichasRegistro') },
  handler: async (ctx, { fichaId }) => {
    await requireManagerIdentity(ctx)
    const ficha = await ctx.db.get(fichaId)
    if (!ficha) throw new Error('Ficha no encontrada')
    if (ficha.estado !== 'enviado') throw new Error('Ficha no enviada')

    const ronda = await getRondaByFichaId(ctx, fichaId)
    assertRondaActiva(ronda)

    await ctx.db.patch(fichaId, { estado: 'borrador', updatedAt: Date.now() })
  },
})
