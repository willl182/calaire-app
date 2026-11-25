import type { Id, TableNames } from '../_generated/dataModel'
import type { MutationCtx } from '../_generated/server'

// F3 (DIAG 4.6): migración de archivos heredados de Convex Storage al objeto `archivos`.
//
// Fase 1 (esta, solo Convex): por cada `...StorageId` sin `...ArchivoId` crea un registro
// `archivos` con `proveedor: 'convex'` (mismo binario, mismos permisos de dominio) y lo
// enlaza al registro de dominio. No borra ni mueve el `storageId` (rollback trivial).
// Desde ese momento la descarga pasa por `/api/archivos/<id>` con el permiso común.
//
// Fase 2 (Next, `copiarHeredadoADrive` en `src/server/files.ts`): copia el binario a
// Drive y cambia `proveedor` a `drive`, conservando `storageId` hasta verificar.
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
    // Visible al publicar por el resolver de entidad `ptEvaluaciones`.
    campos: [{ storage: 'informeStorageId', archivo: 'informeArchivoId', nombre: texto('informeNombreArchivo') }],
    contexto: async (_ctx, fila) => interna(fila.rondaId),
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

export type PlanMigracion = { tabla: string; filaId: string; campo: string; storageId: string; nombre: string; visibilidad: Visibilidad }

async function crearArchivoHeredado(
  ctx: MutationCtx,
  args: { storageId: Id<'_storage'>; nombre: string; contexto: Contexto; entidadTipo: string; entidadId: string; fila: Fila; tipoDeclarado?: string | null },
) {
  const meta = await ctx.db.system.get(args.storageId)
  if (!meta) return null // binario ya no existe: no se migra (se informa en el plan)
  const mimeType = meta.contentType ?? args.tipoDeclarado ?? (typeof args.fila.contentType === 'string' ? args.fila.contentType : null) ?? 'application/octet-stream'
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

/** Procesa un lote de `tabla`. Con `dryRun` solo devuelve el plan, sin escribir. */
export async function migrarLote(
  ctx: MutationCtx,
  args: { tabla: TablaMigrable; dryRun: boolean; cursor: string | null; limite: number },
) {
  const pagina = await ctx.db.query(args.tabla).paginate({ cursor: args.cursor, numItems: args.limite })
  const plan: PlanMigracion[] = []
  const sinBinario: string[] = []
  let migrados = 0

  for (const doc of pagina.page) {
    const fila = doc as unknown as Fila
    if (args.tabla === 'sgcDriveRecursos') {
      const definitivo = fila.definitivo as { storageId?: Id<'_storage'>; fileName?: string | null; contentType?: string | null; size?: number | null; tipo?: string | null } | null | undefined
      if (!definitivo?.storageId) continue
      const nombre = definitivo.fileName || `${String(fila.codigo)}-definitivo`
      const contexto = interna(fila.rondaId)
      // F4 (#13): también en seco se comprueba el binario, para que `sinBinario` sea fiable.
      if (!(await ctx.db.system.get(definitivo.storageId))) { sinBinario.push(`${fila._id}.definitivo`); continue }
      plan.push({ tabla: args.tabla, filaId: fila._id, campo: 'definitivo', storageId: definitivo.storageId, nombre, visibilidad: contexto.visibilidad })
      if (args.dryRun) continue
      const archivoId = await crearArchivoHeredado(ctx, { storageId: definitivo.storageId, nombre, contexto, entidadTipo: 'sgcDriveRecursos', entidadId: fila._id, fila, tipoDeclarado: definitivo.contentType })
      if (!archivoId) { sinBinario.push(`${fila._id}.definitivo`); continue }
      const { storageId: _omitido, ...resto } = definitivo
      void _omitido
      await ctx.db.patch(fila._id as Id<'sgcDriveRecursos'>, { definitivo: { ...resto, archivoId } })
      migrados += 1
      continue
    }

    const descriptor: Descriptor = MIGRACION_ARCHIVOS[args.tabla]
    let contexto: Contexto | null = null
    for (const campo of descriptor.campos) {
      const storageId = fila[campo.storage] as Id<'_storage'> | null | undefined
      if (!storageId || fila[campo.archivo]) continue
      contexto ??= await descriptor.contexto(ctx, fila)
      const nombre = campo.nombre(fila)?.trim() || `${args.tabla}-${fila._id}`
      if (!(await ctx.db.system.get(storageId))) { sinBinario.push(`${fila._id}.${campo.storage}`); continue }
      plan.push({ tabla: args.tabla, filaId: fila._id, campo: campo.storage, storageId, nombre, visibilidad: contexto.visibilidad })
      if (args.dryRun) continue
      const entidadTipo = args.tabla === 'fichasAcompanantes' ? 'fichasRegistro' : args.tabla
      const entidadId = args.tabla === 'fichasAcompanantes' ? String(fila.fichaId) : fila._id
      const campoTipo = campo.storage === 'storageId' ? 'contentType' : campo.storage.replace(/StorageId$/, 'ContentType')
      const tipoDeclarado = fila[campoTipo] as string | null | undefined
      const archivoId = await crearArchivoHeredado(ctx, { storageId, nombre, contexto, entidadTipo, entidadId, fila, tipoDeclarado })
      if (!archivoId) { sinBinario.push(`${fila._id}.${campo.storage}`); continue }
      await ctx.db.patch(fila._id as Id<typeof args.tabla>, { [campo.archivo]: archivoId } as never)
      migrados += 1
    }
  }

  return {
    tabla: args.tabla,
    dryRun: args.dryRun,
    revisadas: pagina.page.length,
    pendientes: plan.length,
    migrados,
    sinBinario,
    plan: args.dryRun ? plan : [],
    cursor: pagina.isDone ? null : pagina.continueCursor,
    terminado: pagina.isDone,
  }
}
