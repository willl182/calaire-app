import { errorArchivo, exigirServidor, servidorArg } from '../archivos/servidor'
import { exigirArchivoNuevo, exigirMetadatos, exigirNoCaducadoPorCron, metadatosArchivo, refArchivoArgs, retirarArchivoVinculado, urlArchivoApp, vincularArchivo, type RefArchivo } from '../archivos/vinculo'
import { v } from 'convex/values'
import type { Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import { requireSgcAdmin, requireSgcManage, type SgcMutationConfig, type SgcQueryConfig, writeAudit } from './shared'

const tipoValidator = v.union(
  v.literal('analizador'),
  v.literal('aire_cero'),
  v.literal('calibrador_dinamico'),
  v.literal('cilindro'),
  v.literal('otro')
)
type TipoInstrumento = 'analizador' | 'aire_cero' | 'calibrador_dinamico' | 'cilindro' | 'otro'

const MINIMOS: TipoInstrumento[] = ['analizador', 'analizador', 'analizador', 'analizador', 'aire_cero', 'calibrador_dinamico', 'cilindro']

async function getRelacion(ctx: QueryCtx | MutationCtx, rondaId: Id<'rondas'>) {
  return ctx.db.query('sgcInstrumentosRonda').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).first()
}
async function getItems(ctx: QueryCtx | MutationCtx, relacionId: Id<'sgcInstrumentosRonda'>) {
  return ctx.db.query('sgcInstrumentosRondaItems').withIndex('by_relacionId', (q) => q.eq('relacionId', relacionId)).collect()
}

async function getRecurso(ctx: QueryCtx | MutationCtx, rondaId: Id<'rondas'>) {
  return ctx.db
    .query('sgcDriveRecursos')
    .withIndex('by_rondaId_and_codigo', (q) => q.eq('rondaId', rondaId).eq('codigo', 'F-PSEA-21'))
    .first()
}

async function getFoto(ctx: QueryCtx, ruta: string, storageId?: Id<'_storage'> | null, archivoId?: Id<'archivos'> | null) {
  if (archivoId) {
    const archivo = await ctx.db.get(archivoId)
    return { url: urlArchivoApp(archivoId), contentType: archivo?.mimeType ?? null }
  }
  if (!storageId) return { url: null, contentType: null }
  const metadata = await ctx.db.system.get(storageId)
  return { url: metadata ? ruta : null, contentType: metadata?.contentType ?? null }
}

function evaluar(items: Array<{
  tipo: TipoInstrumento
  codigoInterno: string
  marca: string
  modelo: string
  serialIdentificacion: string
  fotoGeneralStorageId?: Id<'_storage'> | null
  fotoPlacaStorageId?: Id<'_storage'> | null
  fotoGeneralArchivoId?: Id<'archivos'> | null
  fotoPlacaArchivoId?: Id<'archivos'> | null
}>) {
  const porTipo = {
    analizadores: items.filter((item) => item.tipo === 'analizador').length,
    aireCero: items.filter((item) => item.tipo === 'aire_cero').length,
    calibradores: items.filter((item) => item.tipo === 'calibrador_dinamico').length,
    cilindros: items.filter((item) => item.tipo === 'cilindro').length,
  }
  const itemsSinIdentificacion = items.filter((item) => !item.codigoInterno.trim() || !item.marca.trim() || !item.modelo.trim() || !item.serialIdentificacion.trim()).length
  const itemsSinFotoGeneral = items.filter((item) => !item.fotoGeneralStorageId && !item.fotoGeneralArchivoId).length
  const itemsSinFotoPlaca = items.filter((item) => !item.fotoPlacaStorageId && !item.fotoPlacaArchivoId).length
  const errores: string[] = []
  if (items.length < 7) errores.push('Se requieren al menos siete instrumentos.')
  if (porTipo.analizadores < 4) errores.push('Se requieren cuatro analizadores.')
  if (porTipo.aireCero < 1) errores.push('Se requiere un sistema de aire cero.')
  if (porTipo.calibradores < 1) errores.push('Se requiere un calibrador dinamico.')
  if (porTipo.cilindros < 1) errores.push('Se requiere un cilindro.')
  if (itemsSinIdentificacion) errores.push(`${itemsSinIdentificacion} instrumento(s) sin identificacion completa.`)
  if (itemsSinFotoGeneral) errores.push(`${itemsSinFotoGeneral} instrumento(s) sin foto general.`)
  if (itemsSinFotoPlaca) errores.push(`${itemsSinFotoPlaca} instrumento(s) sin foto de placa o serial.`)
  return { completo: errores.length === 0, total: items.length, ...porTipo, itemsSinIdentificacion, itemsSinFotoGeneral, itemsSinFotoPlaca, errores }
}

async function invalidar(ctx: MutationCtx, relacionId: Id<'sgcInstrumentosRonda'>, actor: string) {
  const relacion = await ctx.db.get(relacionId)
  if (!relacion) throw errorArchivo(404, 'Relacion no encontrada.')
  const now = Date.now()
  await ctx.db.patch(relacionId, {
    estado: relacion.estado === 'validado' ? 'requiere_ajustes' : 'borrador',
    revision: relacion.revision + 1,
    coordinadorNombre: null,
    validadoAt: null,
    pdfStorageId: null,
    pdfArchivoId: null,
    pdfRevision: null,
    xlsxStorageId: null,
    xlsxArchivoId: null,
    xlsxRevision: null,
    updatedAt: now,
    updatedBy: actor,
  })
  const duenoRelacion = { entidadTipo: 'sgcInstrumentosRonda', entidadId: relacion._id }
  await retirarArchivoVinculado(ctx, relacion.pdfArchivoId, duenoRelacion)
  await retirarArchivoVinculado(ctx, relacion.xlsxArchivoId, duenoRelacion)
  const recurso = await getRecurso(ctx, relacion.rondaId)
  if (recurso) {
    const defAnterior = recurso.definitivo && 'archivoId' in recurso.definitivo ? recurso.definitivo.archivoId : null
    if (defAnterior && defAnterior !== relacion.pdfArchivoId && defAnterior !== relacion.xlsxArchivoId) {
      await retirarArchivoVinculado(ctx, defAnterior, { entidadTipo: 'sgcDriveRecursos', entidadId: recurso._id })
    }
    await ctx.db.patch(recurso._id, {
      definitivo: null,
      estado: recurso.webUrl ? 'creado' : 'pendiente',
      publicaParticipante: false,
      updatedAt: now,
      updatedBy: actor,
    })
  }
  return relacion
}

const getArgs = { rondaId: v.id('rondas') }
export const getRelacionInstrumentosRondaConfig = {
  args: getArgs,
  returns: v.union(v.any(), v.null()),
  handler: async (ctx, { rondaId }) => {
    await requireSgcManage(ctx)
    const relacion = await getRelacion(ctx, rondaId)
    if (!relacion) return null
    const items = (await getItems(ctx, relacion._id)).sort((a, b) => a.sortOrder - b.sortOrder)
    const itemsConFotos = await Promise.all(items.map(async (item) => {
      const [fotoGeneral, fotoPlaca] = await Promise.all([
        getFoto(ctx, `/api/sgc/archivos/foto/${item._id}/general`, item.fotoGeneralStorageId, item.fotoGeneralArchivoId),
        getFoto(ctx, `/api/sgc/archivos/foto/${item._id}/placa_serial`, item.fotoPlacaStorageId, item.fotoPlacaArchivoId),
      ])
      return {
        ...item,
        fotoGeneralUrl: fotoGeneral.url,
        fotoGeneralContentType: fotoGeneral.contentType,
        fotoPlacaUrl: fotoPlaca.url,
        fotoPlacaContentType: fotoPlaca.contentType,
      }
    }))
    return { ...relacion, items: itemsConFotos, resumen: evaluar(items) }
  },
} satisfies SgcQueryConfig<typeof getArgs>

export const inicializarRelacionInstrumentosConfig = {
  args: getArgs,
  returns: v.object({ relacionId: v.id('sgcInstrumentosRonda'), creada: v.boolean(), precargados: v.number(), minimosAgregados: v.number() }),
  handler: async (ctx, { rondaId }) => {
    const actor = await requireSgcManage(ctx)
    const existing = await getRelacion(ctx, rondaId)
    if (existing) return { relacionId: existing._id, creada: false, precargados: 0, minimosAgregados: 0 }
    if (!(await ctx.db.get(rondaId))) throw new Error('Ronda no encontrada.')
    const now = Date.now()
    const relacionId = await ctx.db.insert('sgcInstrumentosRonda', {
      rondaId, estado: 'borrador', revision: 1, tecnicoNombre: null, enviadoAt: null,
      coordinadorNombre: null, validadoAt: null, observacionDevolucion: null,
      pdfStorageId: null, pdfArchivoId: null, pdfRevision: null, xlsxStorageId: null, xlsxArchivoId: null, xlsxRevision: null,
      createdAt: now, createdBy: actor, updatedAt: now, updatedBy: actor,
    })
    for (let index = 0; index < MINIMOS.length; index += 1) {
      await ctx.db.insert('sgcInstrumentosRondaItems', {
        relacionId, tipo: MINIMOS[index], origen: 'placeholder_minimo', codigoInterno: '', marca: '', modelo: '',
        serialIdentificacion: '', observaciones: '', fotoGeneralStorageId: null, fotoGeneralFileName: null,
        fotoPlacaStorageId: null, fotoPlacaFileName: null, sortOrder: index, createdAt: now, updatedAt: now, updatedBy: actor,
      })
    }
    await writeAudit(ctx, { rondaId, actor, evento: 'sgc.f21.inicializada', detalle: 'Siete placeholders minimos creados.', targetTipo: 'sgcInstrumentosRonda', targetId: relacionId })
    return { relacionId, creada: true, precargados: 0, minimosAgregados: MINIMOS.length }
  },
} satisfies SgcMutationConfig<typeof getArgs>

const itemArgs = {
  relacionId: v.id('sgcInstrumentosRonda'), tipo: tipoValidator, codigoInterno: v.string(), marca: v.string(),
  modelo: v.string(), serialIdentificacion: v.string(), observaciones: v.string(),
}
export const crearInstrumentoRondaConfig = {
  args: itemArgs,
  returns: v.object({ itemId: v.id('sgcInstrumentosRondaItems') }),
  handler: async (ctx, args) => {
    const actor = await requireSgcManage(ctx)
    const relacion = await invalidar(ctx, args.relacionId, actor)
    const items = await getItems(ctx, args.relacionId)
    const itemId = await ctx.db.insert('sgcInstrumentosRondaItems', {
      ...args, origen: 'manual', fotoGeneralStorageId: null, fotoGeneralFileName: null, fotoPlacaStorageId: null,
      fotoPlacaFileName: null, sortOrder: items.length, createdAt: Date.now(), updatedAt: Date.now(), updatedBy: actor,
    })
    await writeAudit(ctx, { rondaId: relacion.rondaId, actor, evento: 'sgc.f21.instrumento_creado', targetTipo: 'sgcInstrumentosRondaItems', targetId: itemId })
    return { itemId }
  },
} satisfies SgcMutationConfig<typeof itemArgs>

const actualizarItemArgs = { itemId: v.id('sgcInstrumentosRondaItems'), tipo: tipoValidator, codigoInterno: v.string(), marca: v.string(), modelo: v.string(), serialIdentificacion: v.string(), observaciones: v.string() }
export const actualizarInstrumentoRondaConfig = {
  args: actualizarItemArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await requireSgcManage(ctx)
    const item = await ctx.db.get(args.itemId)
    if (!item) throw new Error('Instrumento no encontrado.')
    const relacion = await invalidar(ctx, item.relacionId, actor)
    await ctx.db.patch(item._id, { tipo: args.tipo, codigoInterno: args.codigoInterno.trim(), marca: args.marca.trim(), modelo: args.modelo.trim(), serialIdentificacion: args.serialIdentificacion.trim(), observaciones: args.observaciones.trim(), updatedAt: Date.now(), updatedBy: actor })
    await writeAudit(ctx, { rondaId: relacion.rondaId, actor, evento: 'sgc.f21.instrumento_actualizado', targetTipo: 'sgcInstrumentosRondaItems', targetId: item._id })
    return null
  },
} satisfies SgcMutationConfig<typeof actualizarItemArgs>

const fotoArgs = { itemId: v.id('sgcInstrumentosRondaItems'), tipoFoto: v.union(v.literal('general'), v.literal('placa_serial')), ...refArchivoArgs, fileName: v.string(), contentType: v.string(), size: v.number() }
export const registrarFotoInstrumentoRondaConfig = {
  args: fotoArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await requireSgcManage(ctx)
    const item = await ctx.db.get(args.itemId)
    if (!item) throw errorArchivo(404, 'Instrumento no encontrado.')
    if (!['image/jpeg', 'image/png'].includes(args.contentType)) throw errorArchivo(415, 'Foto debe ser JPEG o PNG.')
    if (args.size <= 0 || args.size > 10 * 1024 * 1024) throw errorArchivo(400, 'Foto vacia o superior a 10 MB.')
    exigirArchivoNuevo(args)
    // H3 (punto 4b): contrasta también `stored.contentType` contra el registro `archivos` (evita registrar un PDF como foto).
    const stored = await exigirMetadatos(ctx, args, { contentType: args.contentType, size: args.size })
    if (!stored.contentType || !['image/jpeg', 'image/png'].includes(stored.contentType)) {
      throw errorArchivo(415, 'El objeto almacenado debe ser JPEG o PNG.')
    }
    const otraFoto = args.tipoFoto === 'general' ? item.fotoPlacaArchivoId : item.fotoGeneralArchivoId
    if (args.archivoId && args.archivoId === otraFoto) throw errorArchivo(409, 'Cada tipo de foto requiere un archivo distinto.')
    const relacion = await invalidar(ctx, item.relacionId, actor)
    if (args.archivoId) await vincularArchivo(ctx, args.archivoId, { entidadTipo: 'sgcInstrumentosRondaItems', entidadId: item._id, rondaId: relacion.rondaId })
    const anteriorFoto = args.tipoFoto === 'general' ? item.fotoGeneralArchivoId : item.fotoPlacaArchivoId
    if (anteriorFoto && anteriorFoto !== args.archivoId && anteriorFoto !== otraFoto) {
      await retirarArchivoVinculado(ctx, anteriorFoto, { entidadTipo: 'sgcInstrumentosRondaItems', entidadId: item._id })
    }
    const storageId = null
    const archivoId = args.archivoId ?? null
    await ctx.db.patch(item._id, args.tipoFoto === 'general'
      ? { fotoGeneralStorageId: storageId, fotoGeneralArchivoId: archivoId, fotoGeneralFileName: args.fileName, updatedAt: Date.now(), updatedBy: actor }
      : { fotoPlacaStorageId: storageId, fotoPlacaArchivoId: archivoId, fotoPlacaFileName: args.fileName, updatedAt: Date.now(), updatedBy: actor })
    await writeAudit(ctx, { rondaId: relacion.rondaId, actor, evento: 'sgc.f21.foto_registrada', detalle: args.tipoFoto, targetTipo: 'sgcInstrumentosRondaItems', targetId: item._id })
    return null
  },
} satisfies SgcMutationConfig<typeof fotoArgs>

const enviarArgs = { relacionId: v.id('sgcInstrumentosRonda'), tecnicoNombre: v.string() }
export const enviarRelacionInstrumentosAValidacionConfig = {
  args: enviarArgs,
  returns: v.object({ estado: v.literal('pendiente_validacion') }),
  handler: async (ctx, args) => {
    const actor = await requireSgcManage(ctx)
    const relacion = await ctx.db.get(args.relacionId)
    if (!relacion) throw new Error('Relacion no encontrada.')
    if (relacion.estado !== 'borrador' && relacion.estado !== 'requiere_ajustes') {
      throw new Error('Solo una relacion en borrador o con ajustes pendientes puede enviarse a validacion.')
    }
    const resumen = evaluar(await getItems(ctx, relacion._id))
    if (!resumen.completo) throw new Error(resumen.errores.join(' '))
    if (!args.tecnicoNombre.trim()) throw new Error('Nombre del tecnico es obligatorio.')
    await ctx.db.patch(relacion._id, { estado: 'pendiente_validacion', tecnicoNombre: args.tecnicoNombre.trim(), enviadoAt: Date.now(), observacionDevolucion: null, updatedAt: Date.now(), updatedBy: actor })
    await writeAudit(ctx, { rondaId: relacion.rondaId, actor, evento: 'sgc.f21.enviada_validacion', targetTipo: 'sgcInstrumentosRonda', targetId: relacion._id })
    return { estado: 'pendiente_validacion' as const }
  },
} satisfies SgcMutationConfig<typeof enviarArgs>

const validarArgs = { relacionId: v.id('sgcInstrumentosRonda'), coordinadorNombre: v.string() }
export const validarRelacionInstrumentosConfig = {
  args: validarArgs,
  returns: v.object({ estado: v.literal('validado') }),
  handler: async (ctx, args) => {
    const actor = await requireSgcAdmin(ctx)
    const relacion = await ctx.db.get(args.relacionId)
    if (!relacion) throw new Error('Relacion no encontrada.')
    if (relacion.estado !== 'pendiente_validacion') throw new Error('Relacion no esta pendiente de validacion.')
    const resumen = evaluar(await getItems(ctx, relacion._id))
    if (!resumen.completo) throw new Error(resumen.errores.join(' '))
    if (!args.coordinadorNombre.trim()) throw new Error('Nombre del coordinador es obligatorio.')
    await ctx.db.patch(relacion._id, { estado: 'validado', coordinadorNombre: args.coordinadorNombre.trim(), validadoAt: Date.now(), updatedAt: Date.now(), updatedBy: actor })
    await writeAudit(ctx, { rondaId: relacion.rondaId, actor, evento: 'sgc.f21.validada', targetTipo: 'sgcInstrumentosRonda', targetId: relacion._id })
    return { estado: 'validado' as const }
  },
} satisfies SgcMutationConfig<typeof validarArgs>

const devolverArgs = { relacionId: v.id('sgcInstrumentosRonda'), observacion: v.string() }
export const devolverRelacionInstrumentosConfig = {
  args: devolverArgs,
  returns: v.object({ estado: v.literal('requiere_ajustes') }),
  handler: async (ctx, args) => {
    const actor = await requireSgcAdmin(ctx)
    const relacion = await ctx.db.get(args.relacionId)
    if (!relacion) throw new Error('Relacion no encontrada.')
    if (relacion.estado !== 'pendiente_validacion') throw new Error('Relacion no esta pendiente de validacion.')
    if (!args.observacion.trim()) throw new Error('Observacion es obligatoria.')
    await ctx.db.patch(relacion._id, { estado: 'requiere_ajustes', observacionDevolucion: args.observacion.trim(), updatedAt: Date.now(), updatedBy: actor })
    await writeAudit(ctx, { rondaId: relacion.rondaId, actor, evento: 'sgc.f21.devuelta', detalle: args.observacion.trim(), targetTipo: 'sgcInstrumentosRonda', targetId: relacion._id })
    return { estado: 'requiere_ajustes' as const }
  },
} satisfies SgcMutationConfig<typeof devolverArgs>

const eliminarItemArgs = { itemId: v.id('sgcInstrumentosRondaItems') }
export const eliminarInstrumentoRondaConfig = {
  args: eliminarItemArgs,
  returns: v.null(),
  handler: async (ctx, { itemId }) => {
    const actor = await requireSgcManage(ctx)
    const item = await ctx.db.get(itemId)
    if (!item) throw errorArchivo(404, 'Instrumento no encontrado.')
    const relacion = await invalidar(ctx, item.relacionId, actor)
    const duenoItem = { entidadTipo: 'sgcInstrumentosRondaItems', entidadId: item._id }
    await retirarArchivoVinculado(ctx, item.fotoGeneralArchivoId, duenoItem)
    await retirarArchivoVinculado(ctx, item.fotoPlacaArchivoId, duenoItem)
    await ctx.db.delete(item._id)
    await writeAudit(ctx, { rondaId: relacion.rondaId, actor, evento: 'sgc.f21.instrumento_eliminado', targetTipo: 'sgcInstrumentosRondaItems', targetId: item._id })
    return null
  },
} satisfies SgcMutationConfig<typeof eliminarItemArgs>

const retirarFotoArgs = {
  itemId: v.id('sgcInstrumentosRondaItems'),
  tipoFoto: v.union(v.literal('general'), v.literal('placa_serial')),
}
export const retirarFotoInstrumentoRondaConfig = {
  args: retirarFotoArgs,
  // H2: retira el archivo en la misma transacción (papelera pendiente) y devuelve el id para intento inmediato desde Next.
  returns: v.union(v.id('archivos'), v.null()),
  handler: async (ctx, args) => {
    const actor = await requireSgcManage(ctx)
    const item = await ctx.db.get(args.itemId)
    if (!item) throw errorArchivo(404, 'Instrumento no encontrado.')
    const relacion = await invalidar(ctx, item.relacionId, actor)
    const seleccionada = args.tipoFoto === 'general' ? item.fotoGeneralArchivoId : item.fotoPlacaArchivoId
    const otraFoto = args.tipoFoto === 'general' ? item.fotoPlacaArchivoId : item.fotoGeneralArchivoId
    const retirado = seleccionada === otraFoto ? null : seleccionada ?? null
    await retirarArchivoVinculado(ctx, retirado, { entidadTipo: 'sgcInstrumentosRondaItems', entidadId: item._id })
    await ctx.db.patch(item._id, args.tipoFoto === 'general'
      ? { fotoGeneralStorageId: null, fotoGeneralArchivoId: null, fotoGeneralFileName: null, updatedAt: Date.now(), updatedBy: actor }
      : { fotoPlacaStorageId: null, fotoPlacaArchivoId: null, fotoPlacaFileName: null, updatedAt: Date.now(), updatedBy: actor })
    await writeAudit(ctx, { rondaId: relacion.rondaId, actor, evento: 'sgc.f21.foto_retirada', detalle: args.tipoFoto, targetTipo: 'sgcInstrumentosRondaItems', targetId: item._id })
    return retirado
  },
} satisfies SgcMutationConfig<typeof retirarFotoArgs>

const archivoExportacionValidator = v.object({
  ...refArchivoArgs,
  fileName: v.string(),
  contentType: v.string(),
  size: v.number(),
})
function definitivoPdf(ref: RefArchivo, fileName: string, contentType: string, size: number) {
  return ref.archivoId
    ? { archivoId: ref.archivoId, fileName, contentType, size, tipo: 'pdf' }
    : { storageId: ref.storageId!, fileName, contentType, size, tipo: 'pdf' }
}

const registrarExportacionesArgs = {
  relacionId: v.id('sgcInstrumentosRonda'),
  revision: v.number(),
  pdf: archivoExportacionValidator,
  xlsx: archivoExportacionValidator,
}
export const registrarExportacionesInstrumentosConfig = {
  args: registrarExportacionesArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await requireSgcManage(ctx)
    const relacion = await ctx.db.get(args.relacionId)
    if (!relacion) throw errorArchivo(404, 'Relacion no encontrada.')
    if (relacion.estado !== 'validado') throw errorArchivo(409, 'Valide la relacion antes de exportar.')
    if (relacion.revision !== args.revision) throw errorArchivo(409, 'La revision exportada no coincide con la revision vigente.')
    if (!args.pdf.fileName.trim() || !args.xlsx.fileName.trim()) throw errorArchivo(400, 'Nombre de exportacion obligatorio.')
    exigirArchivoNuevo(args.pdf)
    exigirArchivoNuevo(args.xlsx)
    if ((args.pdf.archivoId ?? args.pdf.storageId) === (args.xlsx.archivoId ?? args.xlsx.storageId)) throw errorArchivo(400, 'PDF y XLSX deben ser archivos diferentes.')
    if (args.pdf.contentType !== 'application/pdf') throw errorArchivo(400, 'Tipo de archivo PDF invalido.')
    if (args.xlsx.contentType !== 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
      throw errorArchivo(400, 'Tipo de archivo XLSX invalido.')
    }
    if (args.pdf.size <= 0 || args.xlsx.size <= 0) throw errorArchivo(400, 'Exportacion vacia.')
    const [storedPdf, storedXlsx, recurso] = await Promise.all([
      metadatosArchivo(ctx, args.pdf),
      metadatosArchivo(ctx, args.xlsx),
      getRecurso(ctx, relacion.rondaId),
    ])
    if (!storedPdf) await exigirNoCaducadoPorCron(ctx, args.pdf.archivoId)
    if (!storedPdf || storedPdf.size !== args.pdf.size) {
      throw errorArchivo(400, 'Exportacion PDF no disponible o metadata inconsistente.')
    }
    if (storedPdf.contentType && storedPdf.contentType !== args.pdf.contentType) {
      throw errorArchivo(400, 'El objeto almacenado no es un PDF.')
    }
    if (!storedXlsx) await exigirNoCaducadoPorCron(ctx, args.xlsx.archivoId)
    if (!storedXlsx || storedXlsx.size !== args.xlsx.size) {
      throw errorArchivo(400, 'Exportacion XLSX no disponible o metadata inconsistente.')
    }
    if (storedXlsx.contentType && storedXlsx.contentType !== args.xlsx.contentType) {
      throw errorArchivo(400, 'El objeto almacenado no es un XLSX.')
    }
    if (!recurso) throw errorArchivo(404, 'Recurso Drive F-PSEA-21 no encontrado.')

    const duenoRelacion = { entidadTipo: 'sgcInstrumentosRonda', entidadId: relacion._id }
    for (const ref of [args.pdf, args.xlsx]) {
      if (ref.archivoId) await vincularArchivo(ctx, ref.archivoId, { ...duenoRelacion, rondaId: relacion.rondaId })
    }
    if (relacion.pdfArchivoId && relacion.pdfArchivoId !== args.pdf.archivoId) {
      await retirarArchivoVinculado(ctx, relacion.pdfArchivoId, duenoRelacion)
    }
    if (relacion.xlsxArchivoId && relacion.xlsxArchivoId !== args.xlsx.archivoId) {
      await retirarArchivoVinculado(ctx, relacion.xlsxArchivoId, duenoRelacion)
    }
    const defAnterior = recurso.definitivo && 'archivoId' in recurso.definitivo ? recurso.definitivo.archivoId : null
    if (defAnterior && defAnterior !== args.pdf.archivoId && defAnterior !== relacion.pdfArchivoId) {
      await retirarArchivoVinculado(ctx, defAnterior, { entidadTipo: 'sgcDriveRecursos', entidadId: recurso._id })
    }
    const now = Date.now()
    await ctx.db.patch(relacion._id, {
      pdfStorageId: null,
      pdfArchivoId: args.pdf.archivoId ?? null,
      pdfRevision: args.revision,
      xlsxStorageId: null,
      xlsxArchivoId: args.xlsx.archivoId ?? null,
      xlsxRevision: args.revision,
      updatedAt: now,
      updatedBy: actor,
    })
    await ctx.db.patch(recurso._id, {
      definitivo: definitivoPdf(args.pdf, args.pdf.fileName.trim(), args.pdf.contentType, args.pdf.size),
      estado: 'diligenciado',
      publicaParticipante: false,
      updatedAt: now,
      updatedBy: actor,
    })
    await writeAudit(ctx, {
      rondaId: relacion.rondaId,
      actor,
      evento: 'sgc.f21.exportaciones_generadas',
      detalle: `revision=${args.revision}`,
      targetTipo: 'sgcInstrumentosRonda',
      targetId: relacion._id,
    })
    return null
  },
} satisfies SgcMutationConfig<typeof registrarExportacionesArgs>

const downloadArgs = {
  rondaId: v.id('rondas'),
  tipo: v.union(v.literal('pdf'), v.literal('xlsx')),
}
export const getExportacionInstrumentosUrlConfig = {
  args: downloadArgs,
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) => {
    await requireSgcManage(ctx)
    const relacion = await getRelacion(ctx, args.rondaId)
    if (!relacion) return null
    const archivoId = args.tipo === 'pdf' ? relacion.pdfArchivoId : relacion.xlsxArchivoId
    const storageId = args.tipo === 'pdf' ? relacion.pdfStorageId : relacion.xlsxStorageId
    if (archivoId) return urlArchivoApp(archivoId)
    return storageId ? `/api/sgc/archivos/instrumentos/${args.rondaId}/${args.tipo}` : null
  },
} satisfies SgcQueryConfig<typeof downloadArgs>

/** H3 (punto 6): resuelve la exportación F-PSEA-21 solo para la ruta proxy de Next. */
export const getExportacionInstrumentosDescargaConfig = {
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
  handler: async (ctx, args) => {
    await exigirServidor(args.servidor)
    await requireSgcManage(ctx)
    const relacion = await getRelacion(ctx, args.rondaId)
    if (!relacion) return null
    const archivoId = args.tipo === 'pdf' ? relacion.pdfArchivoId : relacion.xlsxArchivoId
    const storageId = args.tipo === 'pdf' ? relacion.pdfStorageId : relacion.xlsxStorageId
    if (!archivoId && !storageId) return null
    const storageUrl = !archivoId && storageId ? await ctx.storage.getUrl(storageId) : null
    if (!archivoId && !storageUrl) return null
    return {
      archivoId: archivoId ?? null,
      storageUrl,
      nombre: args.tipo === 'pdf' ? 'F-PSEA-21-instrumentos.pdf' : 'F-PSEA-21-instrumentos.xlsx',
      mimeType: args.tipo === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }
  },
} satisfies SgcQueryConfig<typeof servidorArg & typeof downloadArgs>

const fotoDescargaArgs = {
  ...servidorArg,
  itemId: v.id('sgcInstrumentosRondaItems'),
  tipo: v.union(v.literal('general'), v.literal('placa_serial')),
}

export const getFotoInstrumentoDescargaConfig = {
  args: fotoDescargaArgs,
  handler: async (ctx, { servidor, itemId, tipo }) => {
    await exigirServidor(servidor)
    await requireSgcManage(ctx)
    const item = await ctx.db.get(itemId)
    if (!item) return null
    const archivoId = tipo === 'general' ? item.fotoGeneralArchivoId : item.fotoPlacaArchivoId
    const storageId = tipo === 'general' ? item.fotoGeneralStorageId : item.fotoPlacaStorageId
    const archivo = archivoId ? await ctx.db.get(archivoId) : null
    const storageUrl = !archivoId && storageId ? await ctx.storage.getUrl(storageId) : null
    if (archivo?.estado !== 'activo' && !storageUrl) return null
    const metadata = storageUrl && storageId ? await ctx.db.system.get(storageId) : null
    const mimeType = archivo?.mimeType ?? metadata?.contentType ?? 'application/octet-stream'
    const nombre = archivo?.nombre ?? (mimeType === 'image/png' ? 'instrumento.png' : 'instrumento.jpg')
    return { archivoId: archivoId ?? null, storageUrl, nombre, mimeType }
  },
} satisfies SgcQueryConfig<typeof fotoDescargaArgs>
