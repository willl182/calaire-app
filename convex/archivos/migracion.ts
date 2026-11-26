import type { Doc, Id, TableNames } from '../_generated/dataModel'
import type { MutationCtx } from '../_generated/server'
import { inferirMimeType } from '../../src/lib/archivos'

// F3 (DIAG 4.6): migración de archivos heredados de Convex Storage al objeto `archivos`.
//
// Fase 1 (esta, solo Convex): por cada `...StorageId` sin `...ArchivoId` crea un registro
// `archivos` con `proveedor: 'convex'` (mismo binario, mismos permisos de dominio) y lo
// enlaza al registro de dominio. No borra ni mueve el `storageId` (rollback trivial).
// Desde ese momento la descarga pasa por `/api/archivos/<id>` con el permiso común.
//
// Fase 2 (Next, `copiarHeredadosADrive` en `src/server/files.ts`): copia el binario a
// Drive verificando resumen criptográfico y cambia `proveedor` a `drive`, conservando
// `storageId` hasta la fase 3.
//
// Fase 3 (`depurarStorageMigrado` en `convex/archivos/index.ts`): borra de `_storage`
// los originales ya copiados a Drive, verificados y con antigüedad mínima cumplida.
//
// Idempotente: un campo con `...ArchivoId` ya lleno se omite. Por lotes con cursor.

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

  return { plan, sinBinario, migrados, bytes }
}

/** Procesa un lote de `tabla`. Con `dryRun` solo devuelve el plan, sin escribir. */
export async function migrarLote(
  ctx: MutationCtx,
  args: { tabla: TablaMigrable; dryRun: boolean; cursor: string | null; limite: number },
) {
  const pagina = await ctx.db.query(args.tabla).paginate({ cursor: args.cursor, numItems: args.limite })
  const { plan, sinBinario, migrados, bytes } = await procesarFilasTabla(ctx, args.tabla, pagina.page, args.dryRun)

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
    resumen: {
      ...resumenTabla,
      porTabla: { [args.tabla]: resumenTabla },
    },
    cursor: pagina.isDone ? null : pagina.continueCursor,
    terminado: pagina.isDone,
  }
}

/**
 * Ensayo en seco consolidado sobre todas las tablas migrables, agregado por tabla.
 * Usa `.take(limite + 1)` en lugar de `.paginate()` para respetar el límite de una sola
 * consulta paginada por ejecución de Convex.
 */
export async function resumenMigracionTodasLasTablas(ctx: MutationCtx, limitePorTabla: number) {
  const porTabla: Record<string, ResumenTablaMigracion & { terminado: boolean }> = {}
  const sinBinario: string[] = []
  let revisadas = 0
  let pendientes = 0
  let bytes = 0
  let terminado = true

  for (const tabla of TABLAS_MIGRABLES) {
    const tomados = await ctx.db.query(tabla).take(limitePorTabla + 1)
    const tablaTerminada = tomados.length <= limitePorTabla
    const docs = tablaTerminada ? tomados : tomados.slice(0, limitePorTabla)
    const r = await procesarFilasTabla(ctx, tabla, docs, true)
    porTabla[tabla] = {
      revisadas: docs.length,
      pendientes: r.plan.length,
      bytes: r.bytes,
      migrados: 0,
      sinBinario: r.sinBinario.length,
      terminado: tablaTerminada,
    }
    revisadas += docs.length
    pendientes += r.plan.length
    bytes += r.bytes
    if (!tablaTerminada) terminado = false
    for (const s of r.sinBinario) sinBinario.push(`${tabla}:${s}`)
  }

  return {
    tabla: 'todas' as const,
    dryRun: true as const,
    revisadas,
    pendientes,
    bytes,
    migrados: 0,
    sinBinario,
    plan: [] as PlanMigracion[],
    resumen: {
      revisadas,
      pendientes,
      bytes,
      migrados: 0,
      sinBinario: sinBinario.length,
      porTabla,
    },
    cursor: null,
    terminado,
  }
}

// ---------------------------------------------------------------------------
// Fase 3: comprobación de referencias y coherencia de tablas de dominio antes
// de borrar un binario original de `_storage`.
// ---------------------------------------------------------------------------

const LIMITE_BARRIDO_DOMINIO = 2000

/**
 * Recolecta una sola vez por lote qué `storageId` candidatos siguen apareciendo en
 * cualquier tabla de dominio sin su campo hermano `...ArchivoId` (único origen).
 */
export async function storageIdsUnicoOrigenEnDominio(
  ctx: MutationCtx,
  candidatos: ReadonlySet<Id<'_storage'>>,
): Promise<Map<Id<'_storage'>, string>> {
  const encontrados = new Map<Id<'_storage'>, string>()
  if (candidatos.size === 0) return encontrados
  for (const tabla of TABLAS_MIGRABLES) {
    const filas = await ctx.db.query(tabla).take(LIMITE_BARRIDO_DOMINIO)
    for (const doc of filas) {
      const fila = doc as unknown as Fila
      if (tabla === 'sgcDriveRecursos') {
        const definitivo = fila.definitivo as { storageId?: Id<'_storage'>; archivoId?: Id<'archivos'> } | null | undefined
        if (definitivo?.storageId && !definitivo.archivoId && candidatos.has(definitivo.storageId)) {
          encontrados.set(definitivo.storageId, `dominio_sin_archivo_id:${tabla}`)
        }
        continue
      }
      const descriptor: Descriptor = MIGRACION_ARCHIVOS[tabla]
      for (const campo of descriptor.campos) {
        const sid = fila[campo.storage] as Id<'_storage'> | null | undefined
        if (sid && !fila[campo.archivo] && candidatos.has(sid)) {
          encontrados.set(sid, `dominio_sin_archivo_id:${tabla}`)
        }
      }
    }
  }
  return encontrados
}

/**
 * Comprueba si otro registro en `archivos` comparte el mismo `storageId` y aún no tiene
 * copia verificada en Drive (o sigue como `convex` activo).
 */
export async function storageCompartidoSinCopiaVerificada(
  ctx: MutationCtx,
  storageId: Id<'_storage'>,
  archivoActualId: Id<'archivos'>,
): Promise<boolean> {
  const otrosArchivos = await ctx.db
    .query('archivos')
    .withIndex('by_storageId', (q) => q.eq('storageId', storageId))
    .take(50)
  for (const otro of otrosArchivos) {
    if (otro._id === archivoActualId) continue
    if (otro.estado === 'retirado' || otro.estado === 'fallido') continue
    const copiaVerificada =
      otro.estado === 'activo' &&
      otro.proveedor === 'drive' &&
      Boolean(otro.driveFileId) &&
      Boolean(otro.md5 || otro.sha256)
    if (!copiaVerificada) return true
  }
  return false
}

/**
 * Tras borrar el binario original en `_storage`, limpia el `...StorageId` heredado
 * en el registro propietario SOLO si su campo hermano `...ArchivoId` ya apunta al
 * `archivo` activo en Drive (evita punteros colgantes manteniendo la lectura intacta).
 */
export async function limpiarStorageIdDeEntidad(ctx: MutationCtx, archivo: Doc<'archivos'>) {
  if (!archivo.storageId || !archivo.entidadTipo || !archivo.entidadId) return
  if (archivo.entidadTipo === 'fichasRegistro') {
    try {
      const acompanantes = await ctx.db
        .query('fichasAcompanantes')
        .withIndex('by_ficha', (q) => q.eq('fichaId', archivo.entidadId as Id<'fichasRegistro'>))
        .take(200)
      for (const a of acompanantes) {
        if (a.seguridadSocialArlArchivoId === archivo._id && a.seguridadSocialArlStorageId === archivo.storageId) {
          await ctx.db.patch(a._id, { seguridadSocialArlStorageId: null })
        }
      }
    } catch {
      // id de entidad no válido para esta tabla
    }
    return
  }

  if (!(archivo.entidadTipo in MIGRACION_ARCHIVOS)) return
  const tabla = archivo.entidadTipo as keyof typeof MIGRACION_ARCHIVOS
  const descriptor: Descriptor = MIGRACION_ARCHIVOS[tabla]
  try {
    const doc = await ctx.db.get(archivo.entidadId as Id<typeof tabla>)
    if (!doc) return
    const fila = doc as unknown as Fila
    const patch: Record<string, null> = {}
    for (const campo of descriptor.campos) {
      if (fila[campo.archivo] === archivo._id && fila[campo.storage] === archivo.storageId) {
        patch[campo.storage] = null
      }
    }
    if (Object.keys(patch).length > 0) {
      await ctx.db.patch(doc._id, patch as never)
    }
  } catch {
    // id de entidad no válido
  }
}
