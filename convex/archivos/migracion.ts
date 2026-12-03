import type { Doc, Id, TableNames } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import { inferirMimeType } from '../../src/lib/archivos'
import { MAX_BYTES_ARCHIVO_MIGRACION } from '../../src/lib/archivos-migracion'

// Migración de archivos heredados de Convex Storage a Google Drive.
//
// ORDEN OPERATIVO. Cada paso va en seco por defecto; revise su resultado antes de repetirlo en
// real. Todos son por lotes: repita con el `cursor` devuelto hasta `terminado: true`.
// Salvo la fase 1, se invocan con `POST /api/admin/archivos/migrar-heredados` (solo rol admin).
//
// 1. Reconciliación de vínculos (`fase: 'vinculos'`), ANTES de abrir la versión nueva a los
//    usuarios: los binarios subidos por versiones previas no llevan `calaireArchivoId` en Drive y
//    la descarga los rechaza hasta fijarlo.
// 2. Fase 1 en seco y 3. fase 1 real (`internal.migrations.migrarStorageAArchivos`, solo Convex):
//    por cada `...StorageId` sin `...ArchivoId` crea un registro `archivos` con
//    `proveedor: 'convex'` (mismo binario y permisos de dominio) y lo enlaza. No borra ni mueve
//    el binario. La descarga pasa desde entonces por `/api/archivos/<id>`.
// 4. Fase 2 en seco y 5. fase 2 real (`fase: 2`): copia a Drive, verifica el resumen y cambia
//    `proveedor` a `drive`. Conserva el original en `_storage`.
// 6. Reverificación (`fase: 3, reverificarSinResumen: true`), en seco y en real: regulariza las
//    copias sin resumen guardado. Nunca borra.
// 7. Fase 3 en seco y 8. fase 3 real (`fase: 3`): borrado IRREVERSIBLE de originales. Exige que
//    cada copia del grupo esté verificada en Drive y que su SHA-256 sea el del original. Después
//    de los activos, el mismo cursor sigue con los originales de archivos retirados o fallidos.
// 9. Inventario de binarios sin referencia (`fase: 'inventario'`), en seco y en real: binarios de
//    `_storage` que ningún registro referencia. Va al final porque antes de la fase 1 todavía
//    pueden quedar reemplazos pendientes de revisar.
//
// Fuera de alcance, con contadores propios en seco:
// - Fase 2: archivos vacíos o mayores que `MAX_BYTES_ARCHIVO_MIGRACION` (`excluidos`). El tope se
//   puede subir con `maxBytesArchivo` hasta `MAX_BYTES_MIGRACION_DRIVE`.
// - Fase 3: copias sin `md5`/`sha256` o sin `copiadoADriveAt` (`sinVerificacionPreHito4`), hasta
//   reverificarlas, y referencias que no contienen los bytes del original
//   (`referencia_discordante`), que requieren conciliación manual.
//
// La fase 1 es idempotente: omite un campo con `...ArchivoId` ya lleno.

type Fila = Record<string, unknown> & { _id: string }
type Visibilidad = 'interna' | 'participante' | 'publica'
type Contexto = { visibilidad: Visibilidad; rondaId: Id<'rondas'> | null; rondaParticipanteId: Id<'rondaParticipantes'> | null }

type Campo = {
  storage: string
  archivo: string
  nombre: (fila: Fila) => string | null | undefined
}

type Descriptor = {
  campos: Campo[]
  contexto: (ctx: MutationCtx, fila: Fila) => Promise<Contexto>
}

const interna = (rondaId?: unknown): Contexto => ({ visibilidad: 'interna', rondaId: (rondaId as Id<'rondas'> | undefined) ?? null, rondaParticipanteId: null })
const texto = (campo: string) => (fila: Fila) => fila[campo] as string | null | undefined

export const MIGRACION_ARCHIVOS = {
  sgcEvidenciaVersiones: {
    campos: [{ storage: 'storageId', archivo: 'archivoId', nombre: texto('fileName') }],
    contexto: async (_ctx, fila) => interna(fila.rondaId),
  },
  documentoSgcVersiones: {
    campos: [{ storage: 'storageId', archivo: 'archivoId', nombre: texto('fileName') }],
    contexto: async () => interna(),
  },
  documentoSgcAnexos: {
    campos: [{ storage: 'storageId', archivo: 'archivoId', nombre: texto('fileName') }],
    contexto: async () => interna(),
  },
  registrosSgc: {
    campos: [{ storage: 'storageId', archivo: 'archivoId', nombre: texto('fileName') }],
    contexto: async (_ctx, fila) => interna(fila.rondaId),
  },
  sgcActasInicio: {
    // El PDF firmado se publica por el resolver de entidad `sgcActasInicio`.
    campos: [
      { storage: 'docxStorageId', archivo: 'docxArchivoId', nombre: texto('docxFileName') },
      { storage: 'pdfStorageId', archivo: 'pdfArchivoId', nombre: texto('pdfFileName') },
    ],
    contexto: async (_ctx, fila) => interna(fila.rondaId),
  },
  sgcInstrumentosRonda: {
    campos: [
      { storage: 'pdfStorageId', archivo: 'pdfArchivoId', nombre: (f) => `F-PSEA-21_rev${f.pdfRevision ?? ''}.pdf` },
      { storage: 'xlsxStorageId', archivo: 'xlsxArchivoId', nombre: (f) => `F-PSEA-21_rev${f.xlsxRevision ?? ''}.xlsx` },
    ],
    contexto: async (_ctx, fila) => interna(fila.rondaId),
  },
  sgcInstrumentosRondaItems: {
    campos: [
      { storage: 'fotoGeneralStorageId', archivo: 'fotoGeneralArchivoId', nombre: texto('fotoGeneralFileName') },
      { storage: 'fotoPlacaStorageId', archivo: 'fotoPlacaArchivoId', nombre: texto('fotoPlacaFileName') },
    ],
    contexto: async (ctx, fila) => {
      const relacion = await ctx.db.get(fila.relacionId as Id<'sgcInstrumentosRonda'>)
      return interna(relacion?.rondaId)
    },
  },
  ptEvaluaciones: {
    // El informe se vuelve visible al publicar por el resolver de entidad `ptEvaluaciones`
    // (que exige `evaluacion.informeArchivoId === archivo._id`, así `csvArchivoId` queda interno).
    campos: [
      { storage: 'informeStorageId', archivo: 'informeArchivoId', nombre: texto('informeNombreArchivo') },
      { storage: 'csvStorageId', archivo: 'csvArchivoId', nombre: (f) => `evaluacion-${String(f.rondaId)}.csv` },
    ],
    contexto: async (_ctx, fila) => interna(fila.rondaId),
  },
  ptInformes: {
    campos: [{ storage: 'storageId', archivo: 'archivoId', nombre: texto('nombreArchivo') }],
    contexto: async (_ctx, fila) => {
      if (!fila.publicado) return interna(fila.rondaId)
      if (fila.rondaParticipanteId) {
        return {
          visibilidad: 'participante',
          rondaId: fila.rondaId as Id<'rondas'>,
          rondaParticipanteId: fila.rondaParticipanteId as Id<'rondaParticipantes'>,
        }
      }
      return { visibilidad: 'publica', rondaId: fila.rondaId as Id<'rondas'>, rondaParticipanteId: null }
    },
  },
  ptCertificados: {
    campos: [{ storage: 'storageId', archivo: 'archivoId', nombre: (f) => `certificado-${f._id}.pdf` }],
    contexto: async (_ctx, fila) => ({ visibilidad: 'participante', rondaId: fila.rondaId as Id<'rondas'>, rondaParticipanteId: fila.rondaParticipanteId as Id<'rondaParticipantes'> }),
  },
  casoDocumentoVersiones: {
    campos: [{ storage: 'storageId', archivo: 'archivoId', nombre: texto('nombreArchivo') }],
    contexto: async (ctx, fila) => {
      const documento = await ctx.db.get(fila.documentoId as Id<'casoDocumentos'>)
      const caso = documento ? await ctx.db.get(documento.casoId) : null
      if (!caso?.rondaParticipanteId) return interna(caso?.rondaId)
      return { visibilidad: 'participante', rondaId: caso.rondaId, rondaParticipanteId: caso.rondaParticipanteId }
    },
  },
  fichasAcompanantes: {
    campos: [{ storage: 'seguridadSocialArlStorageId', archivo: 'seguridadSocialArlArchivoId', nombre: texto('seguridadSocialArlFileName') }],
    contexto: async (ctx, fila) => {
      const ficha = await ctx.db.get(fila.fichaId as Id<'fichasRegistro'>)
      const rp = ficha ? await ctx.db.get(ficha.rondaParticipanteId) : null
      if (!rp) return interna()
      return { visibilidad: 'participante', rondaId: rp.rondaId, rondaParticipanteId: rp._id }
    },
  },
} satisfies Partial<Record<TableNames, Descriptor>>

export type TablaMigrable = keyof typeof MIGRACION_ARCHIVOS | 'sgcDriveRecursos'
export const TABLAS_MIGRABLES = [...Object.keys(MIGRACION_ARCHIVOS), 'sgcDriveRecursos'] as TablaMigrable[]

export type PlanMigracion = {
  tabla: string
  filaId: string
  campo: string
  storageId: string
  nombre: string
  mimeType: string
  tamano: number
  visibilidad: Visibilidad
}

export type ResumenTablaMigracion = {
  revisadas: number
  pendientes: number
  bytes: number
  migrados: number
  sinBinario: number
}

function resolverMimeType(
  nombre: string,
  metaContentType: string | null | undefined,
  tipoDeclarado: string | null | undefined,
  fila: Fila,
) {
  const tipoBruto =
    metaContentType ??
    tipoDeclarado ??
    (typeof fila.contentType === 'string' ? fila.contentType : null)
  return inferirMimeType(nombre, tipoBruto)
}

async function crearArchivoHeredado(
  ctx: MutationCtx,
  args: { storageId: Id<'_storage'>; nombre: string; contexto: Contexto; entidadTipo: string; entidadId: string; fila: Fila; tipoDeclarado?: string | null },
) {
  const meta = await ctx.db.system.get(args.storageId)
  if (!meta) return null // binario ya no existe: no se migra (se informa en el plan)
  const mimeType = resolverMimeType(args.nombre, meta.contentType, args.tipoDeclarado, args.fila)
  return ctx.db.insert('archivos', {
    proveedor: 'convex',
    driveFileId: null,
    driveFolderId: null,
    storageId: args.storageId,
    nombre: args.nombre,
    mimeType,
    tamano: meta.size,
    rondaId: args.contexto.rondaId,
    entidadTipo: args.entidadTipo,
    entidadId: args.entidadId,
    visibilidad: args.contexto.visibilidad,
    rondaParticipanteId: args.contexto.rondaParticipanteId,
    estado: 'activo',
    subidoPor: String(args.fila.createdBy ?? args.fila.updatedBy ?? 'migracion'),
    subidoAt: typeof args.fila.createdAt === 'number' ? args.fila.createdAt : Date.now(),
    confirmadoAt: Date.now(),
  })
}

/**
 * El PDF firmado de F-PSEA-19 no se retira nunca. Antes de que el acta suelte un PDF heredado que
 * la fase 1 no enlazó, le crea su registro `archivos`: así sigue en el historial y en la migración,
 * y el inventario no lo toma por un binario sin referencia.
 */
export async function conservarPdfActaHeredado(ctx: MutationCtx, acta: Doc<'sgcActasInicio'>) {
  const storageId = acta.pdfStorageId
  if (!storageId) return
  // Otro registro del mismo binario puede retirarse por su cuenta: solo cuenta el de esta acta.
  const propios = ctx.db.query('archivos').withIndex('by_entidad', (q) => q.eq('entidadTipo', 'sgcActasInicio').eq('entidadId', acta._id))
  for await (const archivo of propios) {
    if (archivo.storageId === storageId && archivo.estado === 'activo') return
  }
  await crearArchivoHeredado(ctx, {
    storageId,
    nombre: acta.pdfFileName?.trim() || 'F-PSEA-19-acta-inicio.pdf',
    contexto: interna(acta.rondaId),
    entidadTipo: 'sgcActasInicio',
    entidadId: acta._id,
    fila: acta,
    tipoDeclarado: 'application/pdf',
  })
}

async function procesarFilasTabla(
  ctx: MutationCtx,
  tabla: TablaMigrable,
  docs: readonly unknown[],
  dryRun: boolean,
) {
  const plan: PlanMigracion[] = []
  const sinBinario: string[] = []
  let migrados = 0
  let bytes = 0
  let superaLimiteTamano = 0

  for (const doc of docs) {
    const fila = doc as unknown as Fila
    if (tabla === 'sgcDriveRecursos') {
      const definitivo = fila.definitivo as { storageId?: Id<'_storage'>; fileName?: string | null; contentType?: string | null; size?: number | null; tipo?: string | null } | null | undefined
      if (!definitivo?.storageId) continue
      const nombre = definitivo.fileName || `${String(fila.codigo)}-definitivo`
      const contexto = interna(fila.rondaId)
      // F4 (#13): también en seco se comprueba el binario, para que `sinBinario` sea fiable.
      const meta = await ctx.db.system.get(definitivo.storageId)
      if (!meta) { sinBinario.push(`${fila._id}.definitivo`); continue }
      if (meta.size > MAX_BYTES_ARCHIVO_MIGRACION) superaLimiteTamano += 1
      const mimeType = resolverMimeType(nombre, meta.contentType, definitivo.contentType, fila)
      bytes += meta.size
      plan.push({ tabla, filaId: fila._id, campo: 'definitivo', storageId: definitivo.storageId, nombre, mimeType, tamano: meta.size, visibilidad: contexto.visibilidad })
      if (dryRun) continue
      const archivoId = await crearArchivoHeredado(ctx, { storageId: definitivo.storageId, nombre, contexto, entidadTipo: 'sgcDriveRecursos', entidadId: fila._id, fila, tipoDeclarado: definitivo.contentType })
      if (!archivoId) { sinBinario.push(`${fila._id}.definitivo`); continue }
      const { storageId: _omitido, ...resto } = definitivo
      void _omitido
      await ctx.db.patch(fila._id as Id<'sgcDriveRecursos'>, { definitivo: { ...resto, archivoId } })
      migrados += 1
      continue
    }

    const descriptor: Descriptor = MIGRACION_ARCHIVOS[tabla]
    let contexto: Contexto | null = null
    for (const campo of descriptor.campos) {
      const storageId = fila[campo.storage] as Id<'_storage'> | null | undefined
      if (!storageId || fila[campo.archivo]) continue
      contexto ??= await descriptor.contexto(ctx, fila)
      const nombre = campo.nombre(fila)?.trim() || `${tabla}-${fila._id}`
      const meta = await ctx.db.system.get(storageId)
      if (!meta) { sinBinario.push(`${fila._id}.${campo.storage}`); continue }
      if (meta.size > MAX_BYTES_ARCHIVO_MIGRACION) superaLimiteTamano += 1
      const campoTipo = campo.storage === 'storageId' ? 'contentType' : campo.storage.replace(/StorageId$/, 'ContentType')
      const tipoDeclarado = fila[campoTipo] as string | null | undefined
      const mimeType = resolverMimeType(nombre, meta.contentType, tipoDeclarado, fila)
      bytes += meta.size
      plan.push({ tabla, filaId: fila._id, campo: campo.storage, storageId, nombre, mimeType, tamano: meta.size, visibilidad: contexto.visibilidad })
      if (dryRun) continue
      const entidadTipo = tabla === 'fichasAcompanantes' ? 'fichasRegistro' : tabla
      const entidadId = tabla === 'fichasAcompanantes' ? String(fila.fichaId) : fila._id
      const archivoId = await crearArchivoHeredado(ctx, { storageId, nombre, contexto, entidadTipo, entidadId, fila, tipoDeclarado })
      if (!archivoId) { sinBinario.push(`${fila._id}.${campo.storage}`); continue }
      await ctx.db.patch(fila._id as Id<typeof tabla>, { [campo.archivo]: archivoId } as never)
      migrados += 1
    }
  }

  return { plan, sinBinario, migrados, bytes, superaLimiteTamano }
}

/** Procesa un lote de `tabla`. Con `dryRun` solo devuelve el plan, sin escribir. */
export async function migrarLote(
  ctx: MutationCtx,
  args: { tabla: TablaMigrable; dryRun: boolean; cursor: string | null; limite: number },
) {
  const pagina = await ctx.db.query(args.tabla).paginate({ cursor: args.cursor, numItems: args.limite })
  const { plan, sinBinario, migrados, bytes, superaLimiteTamano } = await procesarFilasTabla(ctx, args.tabla, pagina.page, args.dryRun)

  const resumenTabla: ResumenTablaMigracion = {
    revisadas: pagina.page.length,
    pendientes: plan.length,
    bytes,
    migrados,
    sinBinario: sinBinario.length,
  }

  return {
    tabla: args.tabla,
    dryRun: args.dryRun,
    revisadas: pagina.page.length,
    pendientes: plan.length,
    bytes,
    migrados,
    sinBinario,
    plan: args.dryRun ? plan : [],
    fueraDeAlcance: { superaLimiteTamano },
    resumen: {
      ...resumenTabla,
      superaLimiteTamano,
      porTabla: { [args.tabla]: resumenTabla },
    },
    cursor: pagina.isDone ? null : pagina.continueCursor,
    terminado: pagina.isDone,
  }
}

type CursorGlobal = { tablaIndex: number; cursor: string | null }

function parsearCursorGlobal(raw: string | null): CursorGlobal | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<CursorGlobal>
    if (
      typeof parsed.tablaIndex === 'number' &&
      Number.isInteger(parsed.tablaIndex) &&
      parsed.tablaIndex >= 0 &&
      parsed.tablaIndex < TABLAS_MIGRABLES.length &&
      (parsed.cursor === null || typeof parsed.cursor === 'string')
    ) {
      return { tablaIndex: parsed.tablaIndex, cursor: parsed.cursor }
    }
  } catch {
    // cursor inválido
  }
  throw new Error('Cursor de inventario global inválido.')
}

/**
 * Ensayo en seco consolidado y paginable sobre todas las tablas migrables (M6).
 * Respeta el límite de una sola consulta `.paginate()` por ejecución de Convex:
 * - Las tablas con `<= limitePorTabla` filas se recorren completas en la misma llamada.
 * - Cuando alguna tabla supera `limitePorTabla`, se pagina con `.paginate()` y devuelve
 *   `cursor` + `parcial: true` + `tablasIncompletas` para continuar hasta `terminado: true`.
 */
export async function resumenMigracionTodasLasTablas(
  ctx: MutationCtx,
  limitePorTabla: number,
  cursor: string | null = null,
) {
  const estadoCursor = parsearCursorGlobal(cursor)
  const porTabla: Record<string, ResumenTablaMigracion & { terminado: boolean }> = {}
  const sinBinario: string[] = []
  let revisadas = 0
  let pendientes = 0
  let bytes = 0
  let superaLimiteTamano = 0
  let cursorSiguiente: string | null = null
  let tablasIncompletas: TablaMigrable[] = []
  let yaPagino = false
  let indiceInicio = 0

  if (estadoCursor) {
    const tabla = TABLAS_MIGRABLES[estadoCursor.tablaIndex]!
    const pagina = await ctx.db.query(tabla).paginate({ cursor: estadoCursor.cursor, numItems: limitePorTabla })
    yaPagino = true
    const r = await procesarFilasTabla(ctx, tabla, pagina.page, true)
    porTabla[tabla] = {
      revisadas: pagina.page.length,
      pendientes: r.plan.length,
      bytes: r.bytes,
      migrados: 0,
      sinBinario: r.sinBinario.length,
      terminado: pagina.isDone,
    }
    revisadas += pagina.page.length
    pendientes += r.plan.length
    bytes += r.bytes
    superaLimiteTamano += r.superaLimiteTamano
    for (const s of r.sinBinario) sinBinario.push(`${tabla}:${s}`)

    if (!pagina.isDone) {
      cursorSiguiente = JSON.stringify({ tablaIndex: estadoCursor.tablaIndex, cursor: pagina.continueCursor })
      tablasIncompletas = TABLAS_MIGRABLES.slice(estadoCursor.tablaIndex)
      indiceInicio = TABLAS_MIGRABLES.length
    } else {
      indiceInicio = estadoCursor.tablaIndex + 1
    }
  }

  for (let i = indiceInicio; i < TABLAS_MIGRABLES.length; i += 1) {
    const tabla = TABLAS_MIGRABLES[i]!
    const tomados = await ctx.db.query(tabla).take(limitePorTabla + 1)
    if (tomados.length <= limitePorTabla) {
      const r = await procesarFilasTabla(ctx, tabla, tomados, true)
      porTabla[tabla] = {
        revisadas: tomados.length,
        pendientes: r.plan.length,
        bytes: r.bytes,
        migrados: 0,
        sinBinario: r.sinBinario.length,
        terminado: true,
      }
      revisadas += tomados.length
      pendientes += r.plan.length
      bytes += r.bytes
      superaLimiteTamano += r.superaLimiteTamano
      for (const s of r.sinBinario) sinBinario.push(`${tabla}:${s}`)
      continue
    }

    if (!yaPagino) {
      const pagina = await ctx.db.query(tabla).paginate({ cursor: null, numItems: limitePorTabla })
      yaPagino = true
      const r = await procesarFilasTabla(ctx, tabla, pagina.page, true)
      porTabla[tabla] = {
        revisadas: pagina.page.length,
        pendientes: r.plan.length,
        bytes: r.bytes,
        migrados: 0,
        sinBinario: r.sinBinario.length,
        terminado: pagina.isDone,
      }
      revisadas += pagina.page.length
      pendientes += r.plan.length
      bytes += r.bytes
      superaLimiteTamano += r.superaLimiteTamano
      for (const s of r.sinBinario) sinBinario.push(`${tabla}:${s}`)

      if (!pagina.isDone) {
        cursorSiguiente = JSON.stringify({ tablaIndex: i, cursor: pagina.continueCursor })
        tablasIncompletas = TABLAS_MIGRABLES.slice(i)
        break
      }
      continue
    }

    // Ya se usó la única consulta `.paginate()` de esta ejecución: detener antes de esta tabla
    // y devolver un cursor que la inicie desde cero en la siguiente llamada.
    cursorSiguiente = JSON.stringify({ tablaIndex: i, cursor: null })
    tablasIncompletas = TABLAS_MIGRABLES.slice(i)
    break
  }

  const terminado = cursorSiguiente === null
  const parcial = !terminado

  return {
    tabla: 'todas' as const,
    dryRun: true as const,
    revisadas,
    pendientes,
    bytes,
    migrados: 0,
    sinBinario,
    plan: [] as PlanMigracion[],
    fueraDeAlcance: { superaLimiteTamano },
    parcial,
    tablasIncompletas,
    instruccionesContinuacion: parcial
      ? 'Inventario parcial: vuelva a invocar migrarStorageAArchivos({ tabla: "todas", cursor }) hasta terminado === true.'
      : null,
    resumen: {
      revisadas,
      pendientes,
      bytes,
      migrados: 0,
      sinBinario: sinBinario.length,
      superaLimiteTamano,
      porTabla,
    },
    cursor: cursorSiguiente,
    terminado,
  }
}

// ---------------------------------------------------------------------------
// Fase 3 (B3): comprobación indexada y fail-closed de referencias en tablas
// de dominio y en `archivos` antes de borrar un binario original de `_storage`.
// ---------------------------------------------------------------------------

/** Máximo de filas con el mismo `storageId` inspeccionadas por índice antes de fallar cerrado. */
export const LIMITE_REFS_POR_INDICE = 50

export function esCopiaDriveConResumen(archivo: Doc<'archivos'> | null): archivo is Doc<'archivos'> & { driveFileId: string } {
  return Boolean(archivo?.estado === 'activo' && archivo.proveedor === 'drive' && archivo.driveFileId && (archivo.md5 || archivo.sha256))
}

type VerificarFilas = <T extends { _id: Id<TableNames> }>(
  tabla: string,
  filas: readonly T[],
  obtenerArchivoId: (fila: T) => Id<'archivos'> | null | undefined,
  campo?: string,
) => string | null

/**
 * Una consulta indexada por cada campo de dominio que guarda un id de `_storage`. El borrado
 * depende de que la lista esté completa: `archivos-pt.test.ts` la coteja con el esquema.
 */
export function consultasDominioStorage(
  ctx: QueryCtx | MutationCtx,
  storageId: Id<'_storage'>,
  limite: number,
  verificar: VerificarFilas,
): Array<() => Promise<string | null>> {
  return [
    async () =>
      verificar(
        'sgcEvidenciaVersiones',
        await ctx.db.query('sgcEvidenciaVersiones').withIndex('by_storageId', (q) => q.eq('storageId', storageId)).take(limite),
        (r) => r.archivoId,
      ),
    async () =>
      verificar(
        'documentoSgcVersiones',
        await ctx.db.query('documentoSgcVersiones').withIndex('by_storageId', (q) => q.eq('storageId', storageId)).take(limite),
        (r) => r.archivoId,
      ),
    async () =>
      verificar(
        'documentoSgcAnexos',
        await ctx.db.query('documentoSgcAnexos').withIndex('by_storageId', (q) => q.eq('storageId', storageId)).take(limite),
        (r) => r.archivoId,
      ),
    async () =>
      verificar(
        'registrosSgc',
        await ctx.db.query('registrosSgc').withIndex('by_storageId', (q) => q.eq('storageId', storageId)).take(limite),
        (r) => r.archivoId,
      ),
    async () =>
      verificar(
        'sgcActasInicio',
        await ctx.db.query('sgcActasInicio').withIndex('by_docxStorageId', (q) => q.eq('docxStorageId', storageId)).take(limite),
        (r) => r.docxArchivoId,
        'docxStorageId',
      ),
    async () =>
      verificar(
        'sgcActasInicio',
        await ctx.db.query('sgcActasInicio').withIndex('by_pdfStorageId', (q) => q.eq('pdfStorageId', storageId)).take(limite),
        (r) => r.pdfArchivoId,
        'pdfStorageId',
      ),
    async () =>
      verificar(
        'sgcInstrumentosRonda',
        await ctx.db.query('sgcInstrumentosRonda').withIndex('by_pdfStorageId', (q) => q.eq('pdfStorageId', storageId)).take(limite),
        (r) => r.pdfArchivoId,
        'pdfStorageId',
      ),
    async () =>
      verificar(
        'sgcInstrumentosRonda',
        await ctx.db.query('sgcInstrumentosRonda').withIndex('by_xlsxStorageId', (q) => q.eq('xlsxStorageId', storageId)).take(limite),
        (r) => r.xlsxArchivoId,
        'xlsxStorageId',
      ),
    async () =>
      verificar(
        'sgcInstrumentosRondaItems',
        await ctx.db
          .query('sgcInstrumentosRondaItems')
          .withIndex('by_fotoGeneralStorageId', (q) => q.eq('fotoGeneralStorageId', storageId))
          .take(limite),
        (r) => r.fotoGeneralArchivoId,
        'fotoGeneralStorageId',
      ),
    async () =>
      verificar(
        'sgcInstrumentosRondaItems',
        await ctx.db
          .query('sgcInstrumentosRondaItems')
          .withIndex('by_fotoPlacaStorageId', (q) => q.eq('fotoPlacaStorageId', storageId))
          .take(limite),
        (r) => r.fotoPlacaArchivoId,
        'fotoPlacaStorageId',
      ),
    async () =>
      verificar(
        'ptEvaluaciones',
        await ctx.db
          .query('ptEvaluaciones')
          .withIndex('by_informeStorageId', (q) => q.eq('informeStorageId', storageId))
          .take(limite),
        (r) => r.informeArchivoId,
        'informeStorageId',
      ),
    async () =>
      verificar(
        'ptEvaluaciones',
        await ctx.db
          .query('ptEvaluaciones')
          .withIndex('by_csvStorageId', (q) => q.eq('csvStorageId', storageId))
          .take(limite),
        (r) => r.csvArchivoId,
        'csvStorageId',
      ),
    async () =>
      verificar(
        'ptInformes',
        await ctx.db.query('ptInformes').withIndex('by_storageId', (q) => q.eq('storageId', storageId)).take(limite),
        (r) => r.archivoId,
      ),
    async () =>
      verificar(
        'ptCertificados',
        await ctx.db.query('ptCertificados').withIndex('by_storageId', (q) => q.eq('storageId', storageId)).take(limite),
        (r) => r.archivoId,
      ),
    async () =>
      verificar(
        'casoDocumentoVersiones',
        await ctx.db
          .query('casoDocumentoVersiones')
          .withIndex('by_storageId', (q) => q.eq('storageId', storageId))
          .take(limite),
        (r) => r.archivoId,
      ),
    async () =>
      verificar(
        'fichasAcompanantes',
        await ctx.db
          .query('fichasAcompanantes')
          .withIndex('by_seguridadSocialArlStorageId', (q) => q.eq('seguridadSocialArlStorageId', storageId))
          .take(limite),
        (r) => r.seguridadSocialArlArchivoId,
        'seguridadSocialArlStorageId',
      ),
    async () =>
      verificar(
        'sgcDriveRecursos',
        await ctx.db
          .query('sgcDriveRecursos')
          .withIndex('by_definitivo_storageId', (q) => q.eq('definitivo.storageId', storageId))
          .take(limite),
        () => null,
      ),
  ]
}

/** Primer campo de dominio que todavía apunta a este binario, o `null`. */
export async function referenciaDominioStorage(ctx: QueryCtx | MutationCtx, storageId: Id<'_storage'>) {
  const consultas = consultasDominioStorage(ctx, storageId, 1, (tabla, filas, _archivoId, campo = 'storageId') =>
    filas.length ? `${tabla}.${campo}` : null)
  for (const consultar of consultas) {
    const referencia = await consultar()
    if (referencia) return referencia
  }
  return null
}

/** Reúne los archivos que deben tener comprobante de Drive antes de depurar este binario. */
export async function verificarReferenciasStorage(
  ctx: QueryCtx | MutationCtx,
  storageId: Id<'_storage'>,
  maximoArchivos: number,
  comprobados?: ReadonlyMap<Id<'archivos'>, string | null>,
): Promise<{ motivo: string } | {
  archivos: Array<Doc<'archivos'> & { driveFileId: string }>
  referenciasDominio: Array<{ id: Id<TableNames>; campo: string }>
  inactivos: Array<Doc<'archivos'>>
}> {
  const limite = LIMITE_REFS_POR_INDICE + 1
  const referencias = new Map<Id<'archivos'>, string>()
  const referenciasDominio: Array<{ id: Id<TableNames>; campo: string }> = []
  const verificar: VerificarFilas = (tabla, filas, obtenerArchivoId, campo = 'storageId') => {
    const clave = campo === 'storageId' ? tabla : `${tabla}.${campo}`
    if (filas.length > LIMITE_REFS_POR_INDICE) return `busqueda_incompleta:${clave}`
    const motivo = `dominio_sin_archivo_verificado:${clave}`
    for (const fila of filas) {
      const archivoId = obtenerArchivoId(fila)
      if (!archivoId) return motivo
      referencias.set(archivoId, motivo)
      referenciasDominio.push({ id: fila._id, campo })
    }
    return null
  }

  for (const chequear of consultasDominioStorage(ctx, storageId, limite, verificar)) {
    const motivo = await chequear()
    if (motivo) return { motivo }
    if (referencias.size > maximoArchivos) return { motivo: 'grupo_supera_limite' }
  }

  const compartidos = await ctx.db
    .query('archivos')
    .withIndex('by_storageId', (q) => q.eq('storageId', storageId))
    .take(limite)
  if (compartidos.length > LIMITE_REFS_POR_INDICE) {
    return { motivo: 'busqueda_incompleta:archivos' }
  }
  if (compartidos.some((a) => a.estado === 'pendiente')) {
    return { motivo: 'archivo_compartido_sin_copia_verificada' }
  }
  const activos = new Map(compartidos.filter((a) => a.estado === 'activo').map((a) => [a._id, a]))
  for (const archivoId of activos.keys()) {
    if (!referencias.has(archivoId)) referencias.set(archivoId, 'archivo_compartido_sin_copia_verificada')
  }
  if (referencias.size > maximoArchivos) return { motivo: 'grupo_supera_limite' }
  if (comprobados && [...referencias.keys()].some((id) => !comprobados.has(id))) {
    return { motivo: 'compartido_sin_comprobante' }
  }

  const archivos = []
  for (const [archivoId, motivo] of referencias) {
    const archivo = activos.get(archivoId) ?? await ctx.db.get(archivoId)
    if (!esCopiaDriveConResumen(archivo)) return { motivo }
    archivos.push(archivo)
  }
  const inactivos = compartidos.filter((a) => a.estado === 'retirado' || a.estado === 'fallido')
  return { archivos, referenciasDominio, inactivos }
}
