import { inicializarDriveRondaConfig } from './drive'
import { errorArchivo, exigirServidor, servidorArg } from '../archivos/servidor'
import { exigirArchivoNuevo, exigirNoCaducadoPorCron, metadatosArchivo, refArchivoArgs, retirarArchivoVinculado, urlArchivoApp, vincularArchivo } from '../archivos/vinculo'
import { conservarPdfActaHeredado } from '../archivos/migracion'
import { v, type Infer } from 'convex/values'
import type { Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import {
  definitivoSgcVisibleParaParticipante,
  requireParticipanteOAdmin,
  requireSgcAdmin,
  requireSgcManage,
  type SgcMutationConfig,
  type SgcQueryConfig,
  writeAudit,
} from './shared'

const ACTA_CODIGO = 'F-PSEA-19'
const metodoValorAsignadoValidator = v.union(
  v.literal('referencia'),
  v.literal('consenso_made'),
  v.literal('consenso_niqr'),
  v.literal('algoritmo_a'),
  v.literal('expertos'),
)
const LUGAR_INSTITUCIONAL = 'Laboratorio Calaire, Universidad Nacional de Colombia - Sede Medellin'

async function getActa(ctx: QueryCtx | MutationCtx, rondaId: Id<'rondas'>) {
  return ctx.db.query('sgcActasInicio').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).first()
}

async function getFirmantes(ctx: QueryCtx | MutationCtx, actaId: Id<'sgcActasInicio'>) {
  return ctx.db.query('sgcActaInicioFirmantes').withIndex('by_actaId', (q) => q.eq('actaId', actaId)).collect()
}

async function getEquipos(ctx: QueryCtx | MutationCtx, rondaId: Id<'rondas'>) {
  const relacion = await ctx.db.query('sgcInstrumentosRonda').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).first()
  if (!relacion) return []
  const items = await ctx.db.query('sgcInstrumentosRondaItems').withIndex('by_relacionId', (q) => q.eq('relacionId', relacion._id)).collect()
  return items
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((item) => ({ tipo: item.tipo, codigoInterno: item.codigoInterno, marca: item.marca, modelo: item.modelo, serialIdentificacion: item.serialIdentificacion }))
}

async function getRecurso(ctx: QueryCtx | MutationCtx, rondaId: Id<'rondas'>) {
  return ctx.db
    .query('sgcDriveRecursos')
    .withIndex('by_rondaId_and_codigo', (q) => q.eq('rondaId', rondaId).eq('codigo', ACTA_CODIGO))
    .first()
}

const getActaInicioArgs = { rondaId: v.id('rondas') }
export const getActaInicioConfig = {
  args: getActaInicioArgs,
  returns: v.union(v.any(), v.null()),
  handler: async (ctx, { rondaId }) => {
    await requireSgcManage(ctx)
    const acta = await getActa(ctx, rondaId)
    if (!acta) return null
    const [firmantes, equipos] = await Promise.all([getFirmantes(ctx, acta._id), getEquipos(ctx, rondaId)])
    return { ...acta, firmantes: firmantes.sort((a, b) => a.sortOrder - b.sortOrder), equipos }
  },
} satisfies SgcQueryConfig<typeof getActaInicioArgs>

const inicializarArgs = { rondaId: v.id('rondas') }
export const inicializarActaInicioConfig = {
  args: inicializarArgs,
  returns: v.object({ actaId: v.id('sgcActasInicio'), creada: v.boolean(), firmantesCreados: v.number() }),
  handler: async (ctx, { rondaId }) => {
    const actor = await requireSgcManage(ctx)
    const existing = await getActa(ctx, rondaId)
    if (existing) {
      const firmantes = await getFirmantes(ctx, existing._id)
      return { actaId: existing._id, creada: false, firmantesCreados: firmantes.length }
    }
    const ronda = await ctx.db.get(rondaId)
    if (!ronda) throw new Error('Ronda no encontrada.')
    const hitos = await ctx.db.query('sgcHitosRonda').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).collect()
    const hitoInicio = hitos.find((hito) => hito.codigo === 'INICIO_RONDA' || hito.formatoRelacionado === ACTA_CODIGO)
    if (!hitoInicio?.fechaObjetivo) throw new Error('Configure el hito INICIO_RONDA con fecha objetivo antes de inicializar el acta.')

    const recurso = await getRecurso(ctx, rondaId)
    const now = Date.now()
    const actaId = await ctx.db.insert('sgcActasInicio', {
      rondaId,
      fecha: hitoInicio.fechaObjetivo,
      lugar: LUGAR_INSTITUCIONAL,
      textoInicio: 'Se declara formalmente iniciada la ronda. El valor asignado se determina por el metodo descrito en esta acta.',
      metodoValorAsignado: 'referencia',
      estado: 'borrador',
      versionBaseId: recurso?.documentoSgcVersionId ?? null,
      docxStorageId: null,
      docxArchivoId: null,
      docxFileName: null,
      pdfStorageId: null,
      pdfArchivoId: null,
      pdfFileName: null,
      publicaParticipante: false,
      createdAt: now,
      createdBy: actor,
      updatedAt: now,
      updatedBy: actor,
    })

    const participantes = await ctx.db.query('rondaParticipantes').withIndex('by_ronda', (q) => q.eq('rondaId', rondaId)).collect()
    let sortOrder = 0
    for (const participante of participantes) {
      const ficha = await ctx.db
        .query('fichasRegistro')
        .withIndex('by_ronda_participante', (q) => q.eq('rondaParticipanteId', participante._id))
        .first()
      await ctx.db.insert('sgcActaInicioFirmantes', {
        actaId,
        tipo: 'participante',
        rondaParticipanteId: participante._id,
        nombre: ficha?.nombreFirma?.trim() || ficha?.nombreResponsable?.trim() || participante.email,
        entidad: ficha?.nombreLaboratorio?.trim() || 'Entidad pendiente',
        sortOrder: sortOrder++,
      })
    }
    for (let index = 0; index < 2; index += 1) {
      await ctx.db.insert('sgcActaInicioFirmantes', {
        actaId,
        tipo: 'organizador',
        rondaParticipanteId: null,
        nombre: '',
        entidad: 'Laboratorio Calaire',
        sortOrder: sortOrder++,
      })
    }
    await writeAudit(ctx, { rondaId, actor, evento: 'sgc.f19.inicializada', targetTipo: 'sgcActasInicio', targetId: actaId })
    return { actaId, creada: true, firmantesCreados: sortOrder }
  },
} satisfies SgcMutationConfig<typeof inicializarArgs>

const actualizarArgs = {
  actaId: v.id('sgcActasInicio'),
  fecha: v.string(),
  lugar: v.string(),
  textoInicio: v.string(),
  // Opcional para no romper clientes anteriores: si falta, se conserva el método vigente del acta.
  metodoValorAsignado: v.optional(metodoValorAsignadoValidator),
  organizadores: v.array(v.object({ nombre: v.string(), entidad: v.string() })),
}
export const actualizarActaInicioConfig = {
  args: actualizarArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await requireSgcManage(ctx)
    const acta = await ctx.db.get(args.actaId)
    if (!acta) throw new Error('Acta no encontrada.')
    if (args.organizadores.length !== 2) throw new Error('Debe registrar exactamente dos organizadores.')
    if (!args.fecha.trim() || !args.lugar.trim() || !args.textoInicio.trim()) throw new Error('Fecha, lugar y texto de inicio son obligatorios.')
    const organizadores = (await getFirmantes(ctx, acta._id)).filter((item) => item.tipo === 'organizador').sort((a, b) => a.sortOrder - b.sortOrder)
    if (organizadores.length !== 2) throw new Error('El acta debe contener exactamente dos filas de organizador.')
    for (let index = 0; index < 2; index += 1) {
      await ctx.db.patch(organizadores[index]._id, {
        nombre: args.organizadores[index].nombre.trim(),
        entidad: args.organizadores[index].entidad.trim(),
      })
    }
    const now = Date.now()
    // El DOCX generado es regenerable y se retira al quedar desreferenciado;
    // el PDF firmado se conserva `activo` como registro histórico del SGC.
    await retirarArchivoVinculado(ctx, acta.docxArchivoId, { entidadTipo: 'sgcActasInicio', entidadId: acta._id })
    await conservarPdfActaHeredado(ctx, acta)
    await ctx.db.patch(acta._id, {
      fecha: args.fecha.trim(),
      lugar: args.lugar.trim(),
      textoInicio: args.textoInicio.trim(),
      metodoValorAsignado: args.metodoValorAsignado ?? acta.metodoValorAsignado ?? 'referencia',
      estado: 'borrador',
      docxStorageId: null,
      docxArchivoId: null,
      docxFileName: null,
      pdfStorageId: null,
      pdfArchivoId: null,
      pdfFileName: null,
      publicaParticipante: false,
      updatedAt: now,
      updatedBy: actor,
    })
    const recurso = await getRecurso(ctx, acta.rondaId)
    if (recurso) {
      const defAnterior = recurso.definitivo && 'archivoId' in recurso.definitivo ? recurso.definitivo.archivoId : null
      await retirarArchivoVinculado(ctx, defAnterior, { entidadTipo: 'sgcDriveRecursos', entidadId: recurso._id })
      await ctx.db.patch(recurso._id, {
        definitivo: null,
        estado: recurso.webUrl ? 'creado' : 'pendiente',
        publicaParticipante: false,
        updatedAt: now,
        updatedBy: actor,
      })
    }
    await writeAudit(ctx, { rondaId: acta.rondaId, actor, evento: 'sgc.f19.actualizada', targetTipo: 'sgcActasInicio', targetId: acta._id })
    return null
  },
} satisfies SgcMutationConfig<typeof actualizarArgs>

const registrarArchivoArgs = {
  actaId: v.id('sgcActasInicio'),
  ...refArchivoArgs,
  fileName: v.string(),
  contentType: v.string(),
  size: v.number(),
}

export const registrarDocxActaInicioConfig = {
  args: registrarArchivoArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await requireSgcManage(ctx)
    const acta = await ctx.db.get(args.actaId)
    if (!acta) throw errorArchivo(404, 'Acta no encontrada.')
    if (acta.pdfArchivoId || acta.pdfStorageId) throw errorArchivo(400, 'El acta ya tiene PDF firmado.')
    if (!args.fileName.toLowerCase().endsWith('.docx') || args.size <= 0 || args.size > 25 * 1024 * 1024) throw errorArchivo(400, 'Seleccione un Word .docx de hasta 25 MB.')
    if (args.contentType !== 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') throw errorArchivo(400, 'El archivo debe ser DOCX.')
    exigirArchivoNuevo(args)
    const stored = await metadatosArchivo(ctx, args)
    if (!stored) await exigirNoCaducadoPorCron(ctx, args.archivoId)
    if (!stored || stored.size !== args.size) throw errorArchivo(400, 'Archivo DOCX no disponible o metadata inconsistente.')
    if (stored.contentType && stored.contentType !== args.contentType) throw errorArchivo(400, 'El objeto almacenado no es un DOCX.')
    if (args.archivoId) await vincularArchivo(ctx, args.archivoId, { entidadTipo: 'sgcActasInicio', entidadId: acta._id, rondaId: acta.rondaId })
    if (acta.docxArchivoId && acta.docxArchivoId !== args.archivoId) {
      await retirarArchivoVinculado(ctx, acta.docxArchivoId, { entidadTipo: 'sgcActasInicio', entidadId: acta._id })
    }
    await ctx.db.patch(acta._id, { docxStorageId: null, docxArchivoId: args.archivoId ?? null, docxFileName: args.fileName, estado: 'docx_generado', updatedAt: Date.now(), updatedBy: actor })
    await writeAudit(ctx, { rondaId: acta.rondaId, actor, evento: 'sgc.f19.docx_cargado', targetTipo: 'sgcActasInicio', targetId: acta._id })
    return null
  },
} satisfies SgcMutationConfig<typeof registrarArchivoArgs>

export const registrarPdfFirmadoActaInicioConfig = {
  args: registrarArchivoArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await requireSgcManage(ctx)
    const acta = await ctx.db.get(args.actaId)
    if (!acta) throw errorArchivo(404, 'Acta no encontrada.')
    if (args.contentType !== 'application/pdf') throw errorArchivo(415, 'El acta firmada debe ser PDF.')
    const fileName = args.fileName.trim()
    if (!fileName || !fileName.toLowerCase().endsWith('.pdf')) throw errorArchivo(400, 'El acta firmada debe tener nombre de archivo .pdf.')
    if (args.size <= 0 || args.size > 25 * 1024 * 1024) throw errorArchivo(400, 'PDF vacio o superior a 25 MB.')
    exigirArchivoNuevo(args)
    const stored = await metadatosArchivo(ctx, args)
    if (!stored) await exigirNoCaducadoPorCron(ctx, args.archivoId)
    if (!stored || stored.size !== args.size) throw errorArchivo(400, 'PDF no disponible o metadata inconsistente.')
    // El contentType confiable es el registrado por storage, no el enviado por el cliente.
    if (stored.contentType && stored.contentType !== 'application/pdf') throw errorArchivo(400, 'El objeto almacenado no es un PDF.')
    if (args.archivoId) await vincularArchivo(ctx, args.archivoId, { entidadTipo: 'sgcActasInicio', entidadId: acta._id, rondaId: acta.rondaId })
    // Política SGC: el PDF firmado anterior de F-PSEA-19 se conserva `activo` como historial.
    await conservarPdfActaHeredado(ctx, acta)
    await ctx.db.patch(acta._id, { pdfStorageId: null, pdfArchivoId: args.archivoId ?? null, pdfFileName: fileName, publicaParticipante: false, estado: 'pdf_firmado_cargado', updatedAt: Date.now(), updatedBy: actor })
    const recurso = await getRecurso(ctx, acta.rondaId)
    if (recurso) {
      const defAnterior = recurso.definitivo && 'archivoId' in recurso.definitivo ? recurso.definitivo.archivoId : null
      if (defAnterior && defAnterior !== args.archivoId && defAnterior !== acta.pdfArchivoId && defAnterior !== acta.docxArchivoId) {
        await retirarArchivoVinculado(ctx, defAnterior, { entidadTipo: 'sgcDriveRecursos', entidadId: recurso._id })
      }
      await ctx.db.patch(recurso._id, {
        definitivo: args.archivoId
          ? { archivoId: args.archivoId, fileName, contentType: args.contentType, size: args.size, tipo: 'pdf' }
          : { storageId: args.storageId!, fileName, contentType: args.contentType, size: args.size, tipo: 'pdf' },
        estado: 'diligenciado',
        publicaParticipante: false,
        updatedAt: Date.now(),
        updatedBy: actor,
      })
    }
    await writeAudit(ctx, { rondaId: acta.rondaId, actor, evento: 'sgc.f19.pdf_firmado_cargado', targetTipo: 'sgcActasInicio', targetId: acta._id })
    return null
  },
} satisfies SgcMutationConfig<typeof registrarArchivoArgs>

const publicacionArgs = { actaId: v.id('sgcActasInicio'), publicaParticipante: v.boolean() }
export const cambiarPublicacionActaInicioConfig = {
  args: publicacionArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await requireSgcAdmin(ctx)
    const acta = await ctx.db.get(args.actaId)
    if (!acta) throw new Error('Acta no encontrada.')
    if (args.publicaParticipante && !acta.pdfStorageId && !acta.pdfArchivoId) throw new Error('Cargue PDF firmado antes de publicar.')
    await ctx.db.patch(acta._id, { publicaParticipante: args.publicaParticipante, estado: args.publicaParticipante ? 'publicado' : 'pdf_firmado_cargado', updatedAt: Date.now(), updatedBy: actor })
    const recurso = await getRecurso(ctx, acta.rondaId)
    if (recurso) await ctx.db.patch(recurso._id, { publicaParticipante: args.publicaParticipante, updatedAt: Date.now(), updatedBy: actor })
    await writeAudit(ctx, { rondaId: acta.rondaId, actor, evento: args.publicaParticipante ? 'sgc.f19.publicada' : 'sgc.f19.despublicada', targetTipo: 'sgcActasInicio', targetId: acta._id })
    return null
  },
} satisfies SgcMutationConfig<typeof publicacionArgs>

// Una sola transacción para que la versión anterior siga disponible si falla la carga.
const cargarArgs = {
  rondaId: v.id('rondas'), archivoId: v.id('archivos'), tipo: v.union(v.literal('docx'), v.literal('pdf')),
  fileName: v.string(), contentType: v.string(), size: v.number(),
}
export const cargarActaConfig = {
  args: cargarArgs,
  returns: v.null(),
  handler: async (ctx, { rondaId, tipo, ...archivo }) => {
    const actor = await requireSgcAdmin(ctx)
    let recurso = await getRecurso(ctx, rondaId)
    if (!recurso) {
      await inicializarDriveRondaConfig.handler(ctx, { rondaId })
      recurso = await getRecurso(ctx, rondaId)
    }
    if (!recurso) throw new Error('No se encontró F-PSEA-19 en la ronda.')
    const acta = await getActa(ctx, rondaId)
    const now = Date.now()
    // Los campos del formulario antiguo se conservan solo para las actas históricas.
    const actaId = acta?._id ?? await ctx.db.insert('sgcActasInicio', {
      rondaId, fecha: '', lugar: '', textoInicio: '', estado: 'borrador', publicaParticipante: false,
      versionBaseId: recurso.documentoSgcVersionId ?? null,
      createdAt: now, createdBy: actor, updatedAt: now, updatedBy: actor,
    })
    if (tipo === 'pdf') {
      await registrarPdfFirmadoActaInicioConfig.handler(ctx, { actaId, ...archivo })
      await cambiarPublicacionActaInicioConfig.handler(ctx, { actaId, publicaParticipante: true })
    } else {
      await registrarDocxActaInicioConfig.handler(ctx, { actaId, ...archivo })
      await ctx.db.patch(actaId, { publicaParticipante: true })
      await ctx.db.patch(recurso._id, {
        definitivo: { ...archivo, tipo }, estado: 'creado', publicaParticipante: true, updatedAt: now, updatedBy: actor,
      })
      await writeAudit(ctx, { rondaId, actor, evento: 'sgc.f19.word_publicado', targetTipo: 'sgcActasInicio', targetId: actaId })
    }
    return null
  },
} satisfies SgcMutationConfig<typeof cargarArgs>

const downloadArgs = { rondaId: v.id('rondas'), tipo: v.union(v.literal('docx'), v.literal('pdf_firmado'), v.literal('pdf_firmado_interno')) }
async function referenciaActaDescargable(ctx: QueryCtx, rondaId: Id<'rondas'>, tipo: Infer<typeof downloadArgs.tipo>) {
  const acta = await getActa(ctx, rondaId)
  if (!acta) return null
  if (tipo === 'pdf_firmado') {
    await requireParticipanteOAdmin(ctx, rondaId)
    const [ronda, recursoF19] = await Promise.all([ctx.db.get(rondaId), getRecurso(ctx, rondaId)])
    if (!(await definitivoSgcVisibleParaParticipante(ctx, ronda, recursoF19, acta))) return null
  } else {
    await requireSgcManage(ctx)
  }

  return tipo === 'docx' ? {
    archivoId: acta.docxArchivoId ?? null,
    storageId: acta.docxStorageId,
    nombre: acta.docxFileName ?? 'F-PSEA-19-acta-inicio.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  } : {
    archivoId: acta.pdfArchivoId ?? null,
    storageId: acta.pdfStorageId,
    nombre: acta.pdfFileName ?? 'F-PSEA-19-acta-inicio.pdf',
    mimeType: 'application/pdf',
  }
}

export const getActaInicioDownloadUrlConfig = {
  args: downloadArgs,
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { rondaId, tipo }) => {
    const referencia = await referenciaActaDescargable(ctx, rondaId, tipo)
    if (referencia?.archivoId) return urlArchivoApp(referencia.archivoId)
    return referencia?.storageId ? `/api/sgc/archivos/acta/${rondaId}/${tipo}` : null
  },
} satisfies SgcQueryConfig<typeof downloadArgs>

export const getActaInicioArchivoDescargaConfig = {
  args: { ...servidorArg, ...downloadArgs },
  returns: v.union(
    v.object({
      archivoId: v.union(v.id('archivos'), v.null()),
      storageUrl: v.union(v.string(), v.null()),
      nombre: v.string(),
      mimeType: v.string(),
    }),
    v.null(),
  ),
  handler: async (ctx, { servidor, rondaId, tipo }) => {
    await exigirServidor(servidor)
    const referencia = await referenciaActaDescargable(ctx, rondaId, tipo)
    if (!referencia) return null
    const { archivoId, storageId, nombre, mimeType } = referencia
    const storageUrl = !archivoId && storageId ? await ctx.storage.getUrl(storageId) : null
    if (!archivoId && !storageUrl) return null
    return { archivoId, storageUrl, nombre, mimeType }
  },
} satisfies SgcQueryConfig<typeof servidorArg & typeof downloadArgs>
