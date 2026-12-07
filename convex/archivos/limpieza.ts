import { v } from 'convex/values'
import { internal } from '../_generated/api'
import type { Id } from '../_generated/dataModel'
import { internalMutation, internalQuery, type MutationCtx } from '../_generated/server'
import { ESPERA_BUSQUEDA_DRIVE_MS, requierePapeleraDrive, RETIRO_POR_ABANDONO, RETIRO_POR_HUERFANO } from './vinculo'

// F4 (punto 5) + H2 (ciclo de vida):
// - Las subidas `pendiente` abandonadas (> 24 h) se marcan `fallido`. Si Drive llegó a
//   recibir el último trozo pero se perdió la confirmación en Convex, el binario pudo
//   crearse con `appProperties.calaireArchivoId`; por eso los registros de Drive quedan
//   con `papeleraPendiente: true` para que `procesarPapeleraPendiente` lo busque y lo
//   envíe a la papelera si existe (tras esperar al menos 30 min desde `retiradoAt`).
// - Los archivos `activo` de Drive sin `entidadId` (> 24 h desde su confirmación) se
//   verifican contra todas las tablas de dominio antes de retirarse; además, el cron
//   automático solo retira registros confirmados desde `CORTE_HUERFANOS_MS`.

export const ANTIGUEDAD_MAXIMA_MS = 24 * 60 * 60 * 1000
export const MAX_INTENTOS_PAPELERA = 10
const BUSQUEDAS_VACIAS_PARA_CERRAR = 3
/** Fecha de corte a partir de la cual el cron automático puede retirar huérfanos sin vincular. */
export const CORTE_HUERFANOS_MS = Date.parse('2026-11-26T00:00:00Z')
const LOTE = 200
const LOTE_PAPELERA_POR_DEFECTO = 50

export const marcarSubidasAbandonadas = internalMutation({
  args: { ahora: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const ahora = args.ahora ?? Date.now()
    const limite = ahora - ANTIGUEDAD_MAXIMA_MS
    const viejas = await ctx.db
      .query('archivos')
      .withIndex('by_estado_and_subidoAt', (q) => q.eq('estado', 'pendiente').lt('subidoAt', limite))
      .take(LOTE)
    for (const archivo of viejas) {
      const revisarDrive = archivo.proveedor === 'drive'
      await ctx.db.patch(archivo._id, {
        estado: 'fallido',
        driveSesionUrl: null,
        retiradoAt: ahora,
        retiradoPor: RETIRO_POR_ABANDONO,
        ...(revisarDrive ? { papeleraPendiente: true, papeleraIntentos: 0, papeleraError: null } : {}),
      })
    }
    // Si quedan más, se continúa en otra transacción (evita límites de lectura/escritura).
    if (viejas.length === LOTE) await ctx.scheduler.runAfter(0, internal.archivos.limpieza.marcarSubidasAbandonadas, { ahora })
    return { marcadas: viejas.length }
  },
})

type DuenoDominio = { entidadTipo: string; entidadId: string }

type ResultadoReferencias = {
  totalReferencias: number
  duenosUnicos: DuenoDominio[]
  ambigua: boolean
  verificacionIncompleta: boolean
}

/**
 * Busca cualquier referencia de dominio a `archivoId` en todas las tablas con campos
 * `...ArchivoId` (usando índices `by_*ArchivoId`). Si algún campo no puede comprobarse
 * completamente, devuelve `verificacionIncompleta: true` para fallar cerrado (no retirar).
 */
async function buscarReferenciasDominio(ctx: MutationCtx, archivoId: Id<'archivos'>): Promise<ResultadoReferencias> {
  const duenos = new Map<string, DuenoDominio>()
  let totalReferencias = 0
  let ambigua = false
  let verificacionIncompleta = false

  const registrar = (dueno: DuenoDominio | null) => {
    totalReferencias += 1
    if (!dueno) {
      ambigua = true
      return
    }
    duenos.set(`${dueno.entidadTipo}:${dueno.entidadId}`, dueno)
  }

  const buscar = async (fn: () => Promise<void>) => {
    try {
      await fn()
    } catch {
      verificacionIncompleta = true
    }
  }

  await buscar(async () => {
    const rows = await ctx.db.query('ptEvaluaciones').withIndex('by_csvArchivoId', (q) => q.eq('csvArchivoId', archivoId)).take(2)
    for (const r of rows) registrar({ entidadTipo: 'ptEvaluaciones', entidadId: r._id })
  })
  await buscar(async () => {
    const rows = await ctx.db.query('ptEvaluaciones').withIndex('by_informeArchivoId', (q) => q.eq('informeArchivoId', archivoId)).take(2)
    for (const r of rows) registrar({ entidadTipo: 'ptEvaluaciones', entidadId: r._id })
  })
  await buscar(async () => {
    const rows = await ctx.db.query('ptInformes').withIndex('by_archivoId', (q) => q.eq('archivoId', archivoId)).take(2)
    for (const r of rows) registrar({ entidadTipo: 'ptInformes', entidadId: r._id })
  })
  await buscar(async () => {
    const rows = await ctx.db.query('ptCertificados').withIndex('by_archivoId', (q) => q.eq('archivoId', archivoId)).take(2)
    for (const r of rows) registrar({ entidadTipo: 'ptCertificados', entidadId: r._id })
  })
  await buscar(async () => {
    const rows = await ctx.db
      .query('fichasAcompanantes')
      .withIndex('by_seguridadSocialArlArchivoId', (q) => q.eq('seguridadSocialArlArchivoId', archivoId))
      .take(2)
    for (const r of rows) registrar({ entidadTipo: 'fichasRegistro', entidadId: r.fichaId })
  })
  await buscar(async () => {
    const rows = await ctx.db.query('sgcEvidenciaVersiones').withIndex('by_archivoId', (q) => q.eq('archivoId', archivoId)).take(2)
    for (const r of rows) registrar({ entidadTipo: 'sgcEvidenciaVersiones', entidadId: r._id })
  })
  await buscar(async () => {
    const rows = await ctx.db
      .query('sgcDriveRecursos')
      .withIndex('by_definitivoArchivoId', (q) => q.eq('definitivo.archivoId', archivoId))
      .take(2)
    for (const r of rows) registrar({ entidadTipo: 'sgcDriveRecursos', entidadId: r._id })
  })
  await buscar(async () => {
    const rows = await ctx.db.query('sgcActasInicio').withIndex('by_docxArchivoId', (q) => q.eq('docxArchivoId', archivoId)).take(2)
    for (const r of rows) registrar({ entidadTipo: 'sgcActasInicio', entidadId: r._id })
  })
  await buscar(async () => {
    const rows = await ctx.db.query('sgcActasInicio').withIndex('by_pdfArchivoId', (q) => q.eq('pdfArchivoId', archivoId)).take(2)
    for (const r of rows) registrar({ entidadTipo: 'sgcActasInicio', entidadId: r._id })
  })
  await buscar(async () => {
    const rows = await ctx.db.query('sgcInstrumentosRonda').withIndex('by_pdfArchivoId', (q) => q.eq('pdfArchivoId', archivoId)).take(2)
    for (const r of rows) registrar({ entidadTipo: 'sgcInstrumentosRonda', entidadId: r._id })
  })
  await buscar(async () => {
    const rows = await ctx.db.query('sgcInstrumentosRonda').withIndex('by_xlsxArchivoId', (q) => q.eq('xlsxArchivoId', archivoId)).take(2)
    for (const r of rows) registrar({ entidadTipo: 'sgcInstrumentosRonda', entidadId: r._id })
  })
  await buscar(async () => {
    const rows = await ctx.db
      .query('sgcInstrumentosRondaItems')
      .withIndex('by_fotoGeneralArchivoId', (q) => q.eq('fotoGeneralArchivoId', archivoId))
      .take(2)
    for (const r of rows) registrar({ entidadTipo: 'sgcInstrumentosRondaItems', entidadId: r._id })
  })
  await buscar(async () => {
    const rows = await ctx.db
      .query('sgcInstrumentosRondaItems')
      .withIndex('by_fotoPlacaArchivoId', (q) => q.eq('fotoPlacaArchivoId', archivoId))
      .take(2)
    for (const r of rows) registrar({ entidadTipo: 'sgcInstrumentosRondaItems', entidadId: r._id })
  })
  await buscar(async () => {
    const rows = await ctx.db.query('casoDocumentoVersiones').withIndex('by_archivoId', (q) => q.eq('archivoId', archivoId)).take(2)
    for (const r of rows) {
      const docCaso = await ctx.db.get(r.documentoId)
      registrar(docCaso ? { entidadTipo: 'sgcCasos', entidadId: docCaso.casoId } : null)
    }
  })
  await buscar(async () => {
    const rows = await ctx.db.query('documentoSgcVersiones').withIndex('by_archivoId', (q) => q.eq('archivoId', archivoId)).take(2)
    for (const r of rows) registrar({ entidadTipo: 'documentoSgcVersiones', entidadId: r._id })
  })
  await buscar(async () => {
    const rows = await ctx.db.query('documentoSgcAnexos').withIndex('by_archivoId', (q) => q.eq('archivoId', archivoId)).take(2)
    for (const r of rows) registrar({ entidadTipo: 'documentoSgcAnexos', entidadId: r._id })
  })
  await buscar(async () => {
    const rows = await ctx.db.query('registrosSgc').withIndex('by_archivoId', (q) => q.eq('archivoId', archivoId)).take(2)
    for (const r of rows) registrar({ entidadTipo: 'registrosSgc', entidadId: r._id })
  })

  return {
    totalReferencias,
    duenosUnicos: Array.from(duenos.values()),
    ambigua,
    verificacionIncompleta,
  }
}

async function listarSinVincularEnRango(
  ctx: MutationCtx,
  desde: number,
  limite: number,
  omitidos: boolean,
  cursor: string | null,
) {
  return ctx.db
    .query('archivos')
    .withIndex('by_estado_proveedor_entidadId_confirmadoAt', (q) => {
      const base = q.eq('estado', 'activo').eq('proveedor', 'drive').eq('entidadId', omitidos ? undefined : null)
      return desde > 0 ? base.gte('confirmadoAt', desde).lt('confirmadoAt', limite) : base.gt('confirmadoAt', 0).lt('confirmadoAt', limite)
    })
    .paginate({ numItems: LOTE, cursor })
}

/**
 * H2 (punto 5) + I2: retira archivos `activo` de Drive sin vincular (`entidadId` vacío)
 * con más de 24 h desde su confirmación.
 * - Comprueba todas las tablas de dominio antes de retirar cada candidato: si está
 *   referenciado y tiene dueño inequívoco, lo repara; si la referencia no es inequívoca,
 *   lo conserva y lo cuenta en `referenciadoSinVincular`; si algún campo no puede
 *   verificarse por completo, falla cerrado (`omitidosPorVerificacion`).
 * - `dryRun: true` devuelve candidatos y un objeto `continuacion` con los argumentos
 *   para inspeccionar la siguiente página sin escribir en la base de datos.
 * - `soloConfirmadosDesde`: por defecto `CORTE_HUERFANOS_MS` en ejecución real (el cron
 *   nunca retira automáticamente registros anteriores al corte) y `0` en `dryRun` para
 *   inspeccionar también los registros previos y decidir manualmente.
 */
export const retirarHuerfanosSinVincular = internalMutation({
  args: {
    ahora: v.optional(v.number()),
    dryRun: v.optional(v.boolean()),
    soloConfirmadosDesde: v.optional(v.union(v.number(), v.null())),
    cursor: v.optional(v.union(v.string(), v.null())),
    entidadIdOmitido: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const ahora = args.ahora ?? Date.now()
    const dryRun = args.dryRun ?? false
    const desde = args.soloConfirmadosDesde === undefined ? (dryRun ? 0 : CORTE_HUERFANOS_MS) : (args.soloConfirmadosDesde ?? 0)
    const limite = ahora - ANTIGUEDAD_MAXIMA_MS

    const entidadIdOmitido = args.entidadIdOmitido ?? false
    const pagina = limite > desde
      ? await listarSinVincularEnRango(ctx, desde, limite, entidadIdOmitido, args.cursor ?? null)
      : null
    const filas = pagina?.page ?? []
    const continuacion = pagina && (!pagina.isDone || !entidadIdOmitido)
      ? {
        ahora,
        dryRun,
        soloConfirmadosDesde: desde,
        cursor: pagina.isDone ? null : pagina.continueCursor,
        entidadIdOmitido: pagina.isDone || entidadIdOmitido,
      }
      : null
    let retirados = 0
    let porRetirar = 0
    let reparados = 0
    let porReparar = 0
    let referenciadoSinVincular = 0
    let omitidosPorVerificacion = 0
    const candidatos: Array<{
      archivoId: Id<'archivos'>
      nombre: string
      entidadTipo: string | null
      confirmadoAt: number | null
      anteriorAlCorte: boolean
    }> = []

    for (const archivo of filas) {
      if (archivo.estado !== 'activo' || archivo.proveedor !== 'drive' || archivo.entidadId) continue
      const refs = await buscarReferenciasDominio(ctx, archivo._id)

      if (refs.totalReferencias > 0) {
        const unico = refs.duenosUnicos.length === 1 ? refs.duenosUnicos[0] : null
        const tipoCompatible = unico ? !archivo.entidadTipo || archivo.entidadTipo === unico.entidadTipo : false
        if (!refs.verificacionIncompleta && !refs.ambigua && unico && tipoCompatible) {
          porReparar += 1
          if (!dryRun) {
            await ctx.db.patch(archivo._id, {
              entidadTipo: unico.entidadTipo,
              entidadId: unico.entidadId,
            })
            reparados += 1
          }
        } else {
          referenciadoSinVincular += 1
        }
        continue
      }

      if (refs.verificacionIncompleta) {
        omitidosPorVerificacion += 1
        continue
      }

      porRetirar += 1
      if (dryRun) {
        candidatos.push({
          archivoId: archivo._id,
          nombre: archivo.nombre,
          entidadTipo: archivo.entidadTipo ?? null,
          confirmadoAt: archivo.confirmadoAt ?? null,
          anteriorAlCorte: (archivo.confirmadoAt ?? 0) < CORTE_HUERFANOS_MS,
        })
        continue
      }

      const pendiente = requierePapeleraDrive(archivo)
      await ctx.db.patch(archivo._id, {
        estado: 'retirado',
        driveSesionUrl: null,
        retiradoAt: ahora,
        retiradoPor: RETIRO_POR_HUERFANO,
        ...(pendiente ? { papeleraPendiente: true, papeleraIntentos: 0, papeleraError: null } : {}),
      })
      retirados += 1
    }

    if (!dryRun && continuacion) {
      await ctx.scheduler.runAfter(0, internal.archivos.limpieza.retirarHuerfanosSinVincular, continuacion)
    }

    return {
      dryRun,
      soloConfirmadosDesde: desde,
      revisados: filas.length,
      retirados,
      porRetirar,
      reparados,
      porReparar,
      referenciadoSinVincular,
      omitidosPorVerificacion,
      candidatos,
      continuacion: dryRun ? continuacion : null,
    }
  },
})

/**
 * Lista un lote de archivos de Drive con papelera pendiente por debajo del tope de intentos.
 * Nunca devuelve archivos `activo` ni `pendiente`: solo `retirado` o `fallido`.
 */
export const listarPapeleraPendiente = internalQuery({
  args: { limite: v.optional(v.number()), ahora: v.number(), cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const limite = Math.min(Math.max(Math.trunc(args.limite ?? LOTE_PAPELERA_POR_DEFECTO), 1), LOTE)
    const corte = args.ahora - ESPERA_BUSQUEDA_DRIVE_MS
    // El cursor no depende del contador de intentos, que puede cambiar al procesar la página.
    const pagina = await ctx.db
      .query('archivos')
      .withIndex('by_papeleraPendiente', (q) => q.eq('papeleraPendiente', true))
      .filter((q) => {
        const sinValor = (campo: 'retiradoAt' | 'driveFileId') =>
          q.or(q.eq(q.field(campo), undefined), q.eq(q.field(campo), null))
        const ultimaBusqueda = q.field('papeleraUltimaBusquedaVaciaAt')
        const retiradoAt = q.field('retiradoAt')
        return q.and(
          q.eq(q.field('proveedor'), 'drive'),
          q.or(q.eq(q.field('estado'), 'retirado'), q.eq(q.field('estado'), 'fallido')),
          q.lt(q.field('papeleraIntentos'), MAX_INTENTOS_PAPELERA),
          q.or(
            q.not(sinValor('driveFileId')),
            q.and(q.neq(ultimaBusqueda, undefined), q.lte(ultimaBusqueda, corte)),
            q.and(q.eq(ultimaBusqueda, undefined), q.or(
              q.and(q.not(sinValor('retiradoAt')), q.lte(retiradoAt, corte)),
              q.and(sinValor('retiradoAt'), q.lte(q.field('subidoAt'), corte)),
            )),
          ),
        )
      })
      .paginate({ numItems: limite, cursor: args.cursor ?? null, maximumRowsRead: LOTE })
    return {
      pendientes: pagina.page.map((a) => ({ _id: a._id, driveFileId: a.driveFileId ?? null })),
      cursor: pagina.isDone ? null : pagina.continueCursor,
    }
  },
})

/** M2: lista archivos de Drive cuya tarea de papelera agotó `MAX_INTENTOS_PAPELERA` para revisión manual. */
export const listarPapeleraAgotada = internalQuery({
  args: { limite: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limite = Math.min(Math.max(Math.trunc(args.limite ?? LOTE_PAPELERA_POR_DEFECTO), 1), LOTE)
    const filas = await ctx.db
      .query('archivos')
      .withIndex('by_papeleraPendiente_and_papeleraIntentos', (q) =>
        q.eq('papeleraPendiente', true).gte('papeleraIntentos', MAX_INTENTOS_PAPELERA),
      )
      .take(limite)
    return filas
      .filter((a) => a.proveedor === 'drive' && (a.estado === 'retirado' || a.estado === 'fallido'))
      .map((a) => ({
        _id: a._id,
        nombre: a.nombre,
        estado: a.estado as 'retirado' | 'fallido',
        driveFileId: a.driveFileId ?? null,
        retiradoAt: a.retiradoAt ?? null,
        papeleraIntentos: a.papeleraIntentos ?? 0,
        papeleraError: a.papeleraError ?? null,
      }))
  },
})

/** M2: reinicia `papeleraIntentos` de un archivo puntual o de un lote de agotados para reprocesarlos. */
export const reiniciarIntentosPapelera = internalMutation({
  args: {
    archivoId: v.optional(v.id('archivos')),
    limite: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    if (args.archivoId) {
      const archivo = await ctx.db.get(args.archivoId)
      if (
        !archivo ||
        !archivo.papeleraPendiente ||
        archivo.proveedor !== 'drive' ||
        (archivo.estado !== 'retirado' && archivo.estado !== 'fallido')
      ) {
        return { reiniciados: 0 }
      }
      await ctx.db.patch(archivo._id, { papeleraIntentos: 0, papeleraError: null })
      return { reiniciados: 1 }
    }

    const limite = Math.min(Math.max(Math.trunc(args.limite ?? LOTE_PAPELERA_POR_DEFECTO), 1), LOTE)
    const agotados = await ctx.db
      .query('archivos')
      .withIndex('by_papeleraPendiente_and_papeleraIntentos', (q) =>
        q.eq('papeleraPendiente', true).gte('papeleraIntentos', MAX_INTENTOS_PAPELERA),
      )
      .take(limite)
    let reiniciados = 0
    for (const archivo of agotados) {
      if (archivo.proveedor !== 'drive' || (archivo.estado !== 'retirado' && archivo.estado !== 'fallido')) continue
      await ctx.db.patch(archivo._id, { papeleraIntentos: 0, papeleraError: null })
      reiniciados += 1
    }
    return { reiniciados }
  },
})

/** Marca como completada la tarea de papelera de Drive en un archivo retirado o fallido. */
export const marcarPapeleraCompletada = internalMutation({
  args: {
    archivoId: v.id('archivos'),
    ahora: v.optional(v.number()),
    driveFileId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo?.papeleraPendiente || (archivo.estado !== 'retirado' && archivo.estado !== 'fallido')) return null
    if (archivo.driveFileId && args.driveFileId && archivo.driveFileId !== args.driveFileId) return null
    await ctx.db.patch(archivo._id, {
      papeleraPendiente: false,
      papeleraAt: args.ahora ?? Date.now(),
      papeleraError: null,
      ...(!archivo.driveFileId && args.driveFileId ? { driveFileId: args.driveFileId } : {}),
    })
    return null
  },
})

/** Cuenta búsquedas vacías suficientemente espaciadas, incluso con ejecuciones concurrentes. */
export const registrarBusquedaVaciaPapelera = internalMutation({
  args: { archivoId: v.id('archivos'), ahora: v.number() },
  handler: async (ctx, { archivoId, ahora }) => {
    const archivo = await ctx.db.get(archivoId)
    if (!archivo?.papeleraPendiente || archivo.driveFileId) return false
    if (archivo.estado !== 'retirado' && archivo.estado !== 'fallido') return false
    const desde = archivo.papeleraUltimaBusquedaVaciaAt ?? archivo.retiradoAt ?? archivo.subidoAt
    if (ahora - desde < ESPERA_BUSQUEDA_DRIVE_MS) return false

    const busquedas = (archivo.papeleraBusquedasVacias ?? 0) + 1
    const cerrada = busquedas >= BUSQUEDAS_VACIAS_PARA_CERRAR
    await ctx.db.patch(archivoId, {
      papeleraBusquedasVacias: busquedas,
      papeleraUltimaBusquedaVaciaAt: ahora,
      ...(cerrada ? {
        papeleraPendiente: false,
        papeleraAt: ahora,
        papeleraError: null,
        papeleraCerradaPorAusencia: true,
      } : {}),
    })
    return cerrada
  },
})

/** Registra un fallo al mover el binario a la papelera e incrementa el contador de intentos. */
export const registrarFalloPapelera = internalMutation({
  args: { archivoId: v.id('archivos'), error: v.string() },
  handler: async (ctx, args) => {
    const archivo = await ctx.db.get(args.archivoId)
    if (!archivo || !archivo.papeleraPendiente) return null
    if (archivo.estado !== 'retirado' && archivo.estado !== 'fallido') return null
    const nuevosIntentos = (archivo.papeleraIntentos ?? 0) + 1
    const error = args.error.slice(0, 500)
    await ctx.db.patch(archivo._id, {
      papeleraIntentos: nuevosIntentos,
      papeleraError: error,
    })
    if (nuevosIntentos >= MAX_INTENTOS_PAPELERA) {
      console.error('[archivos:papelera] archivo agotó los intentos de envío a la papelera de Drive', {
        archivoId: archivo._id,
        driveFileId: archivo.driveFileId ?? null,
        estado: archivo.estado,
        intentos: nuevosIntentos,
        error,
      })
    }
    return null
  },
})
