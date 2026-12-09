import Link from 'next/link'
import { revalidatePath } from 'next/cache'
import { redirect, unstable_rethrow } from 'next/navigation'
import { canEditSgcMaestro, isAdmin, requireAuth } from '@/server/auth'
import { getExportacionInstrumentosUrl, getRelacionInstrumentosRonda, inicializarRelacionInstrumentos } from '@/server/sgc'
import { Alert } from '@/components/ui/Alert'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { redirectWith } from '../_acciones/comunes'
import { getParamValue } from '../../../../view-model'
import { exportacionVigente } from '@/lib/archivos'
import InstrumentosEditor from './InstrumentosEditor'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'F-PSEA-21 Instrumentos' }

const ESTADOS_RELACION = {
  borrador: 'Borrador',
  pendiente_validacion: 'Pendiente de validación',
  validado: 'Validada',
  requiere_ajustes: 'Requiere ajustes',
} as const

export default async function InstrumentosRondaPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const { id } = await params
  const query = await searchParams
  const success = getParamValue(query?.success)
  const error = getParamValue(query?.error)
  const auth = await requireAuth()
  if (!auth.user) redirect('/login')
  if (!canEditSgcMaestro(auth)) redirect('/denied?reason=role')
  const relacion = await getRelacionInstrumentosRonda(id)
  const [pdfUrl, xlsxUrl] = relacion
    ? await Promise.all([getExportacionInstrumentosUrl(id, 'pdf'), getExportacionInstrumentosUrl(id, 'xlsx')])
    : [null, null]

  async function inicializar() {
    'use server'
    try {
      await inicializarRelacionInstrumentos(id)
      revalidatePath(`/dashboard/rondas/${id}/sgc/f-psea-21`)
    } catch (error) {
      unstable_rethrow(error)
      redirectWith(id, 'error', error instanceof Error ? error.message : 'No fue posible inicializar la relación.', undefined, 'f-psea-21')
    }
    redirectWith(id, 'success', 'Relación de instrumentos inicializada.', undefined, 'f-psea-21')
  }

  return (
    <main className="mx-auto grid max-w-7xl gap-6 px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div><p className="text-xs font-semibold uppercase tracking-wider text-[var(--foreground-muted)]">F-PSEA-21</p><h1 className="text-2xl font-bold">Instrumentos Calaire usados</h1></div>
        <Link className="btn-outline" href={`/dashboard/rondas/${id}/sgc`}>Volver al expediente</Link>
      </div>
      {success && <Alert tone="success" message={success} />}
      {error && <Alert tone="error" message={error} />}
      {!relacion ? (
        <section className="card p-6">
          <p className="mb-4 text-sm text-[var(--foreground-muted)]">
            Prepara siete registros para diligenciar: cuatro analizadores, un equipo de aire cero, un calibrador dinámico y un cilindro.
          </p>
          <form action={inicializar}>
            <SubmitButton pendingLabel="Inicializando relación…">Inicializar relación</SubmitButton>
          </form>
        </section>
      ) : (
        <>
          <section className="card grid gap-4 p-6">
            <div className="flex flex-wrap gap-2"><span className="rounded-full bg-surface-muted px-3 py-1 text-xs font-semibold">{ESTADOS_RELACION[relacion.estado]}</span><span className="rounded-full bg-warning-soft px-3 py-1 text-xs font-semibold">Crítico, no bloquea cierre</span><span className="rounded-full bg-surface-muted px-3 py-1 text-xs font-semibold">Revisión {relacion.revision}</span></div>
            <div className="grid gap-3 sm:grid-cols-4"><div>Total: {relacion.resumen.total}</div><div>Analizadores: {relacion.resumen.analizadores}/4</div><div>Fotos generales pendientes: {relacion.resumen.itemsSinFotoGeneral}</div><div>Fotos de placa pendientes: {relacion.resumen.itemsSinFotoPlaca}</div></div>
            {relacion.resumen.errores.length > 0 && <ul className="list-disc pl-5 text-sm text-warning-strong">{relacion.resumen.errores.map((error: string) => <li key={error}>{error}</li>)}</ul>}
          </section>
          <InstrumentosEditor
            rondaId={id}
            relacionId={relacion._id}
            estado={relacion.estado}
            items={relacion.items}
            completo={relacion.resumen.completo}
            tecnicoNombre={relacion.tecnicoNombre}
            coordinadorNombre={relacion.coordinadorNombre}
            observacionDevolucion={relacion.observacionDevolucion}
            canValidate={isAdmin(auth)}
            hasPdf={exportacionVigente({ archivoId: relacion.pdfArchivoId, storageId: relacion.pdfStorageId, revision: relacion.pdfRevision }, relacion.revision)}
            hasXlsx={exportacionVigente({ archivoId: relacion.xlsxArchivoId, storageId: relacion.xlsxStorageId, revision: relacion.xlsxRevision }, relacion.revision)}
            pdfUrl={pdfUrl}
            xlsxUrl={xlsxUrl}
          />
        </>
      )}
    </main>
  )
}
