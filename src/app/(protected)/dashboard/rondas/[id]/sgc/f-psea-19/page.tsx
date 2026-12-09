import Link from 'next/link'
import { revalidatePath } from 'next/cache'
import { redirect, unstable_rethrow } from 'next/navigation'
import { canEditSgcMaestro, isAdmin, requireAuth } from '@/server/auth'
import { actualizarActaInicio, cambiarPublicacionActaInicio, getActaInicio, getActaInicioDownloadUrl, getPanelSgc, inicializarActaInicio, seleccionarHitoActaInicio } from '@/server/sgc'
import { Alert } from '@/components/ui/Alert'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { redirectWith } from '../_acciones/comunes'
import { getParamValue } from '../../../../view-model'
import { tieneArchivoCampo } from '@/lib/archivo-ref'
import { ddMmAaaaAIso, isoADdMmAaaa } from '../fechas'
import ActaArchivos from './ActaArchivos'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'F-PSEA-19 Acta de inicio de ronda' }

const PASOS = [
  { key: 'borrador', label: 'Borrador' },
  { key: 'docx_generado', label: 'DOCX para firma' },
  { key: 'pdf_firmado_cargado', label: 'PDF firmado subido' },
  { key: 'publicado', label: 'Publicado' },
] as const

function PasosActa({ estado }: { estado: string }) {
  const actual = PASOS.findIndex((paso) => paso.key === estado)
  return (
    <ol className="grid gap-2 sm:grid-cols-4" aria-label="Pasos del acta">
      {PASOS.map((paso, index) => {
        const hecho = index <= actual
        return (
          <li
            key={paso.key}
            aria-current={index === actual ? 'step' : undefined}
            className={`rounded-lg border px-3 py-2 text-sm ${hecho ? 'border-[var(--pt-primary)] bg-info-soft font-semibold text-[var(--foreground)]' : 'border-[var(--border)] text-[var(--foreground-muted)]'}`}
          >
            <span className="numeric mr-1">{index + 1}.</span>{paso.label}
            {index === actual && <span className="sr-only"> (paso actual)</span>}
          </li>
        )
      })}
    </ol>
  )
}

export default async function ActaInicioPage({ params, searchParams }: {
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
  const [acta, panel] = await Promise.all([getActaInicio(id), getPanelSgc(id)])
  const hitoInicio = seleccionarHitoActaInicio(panel?.hitos ?? [])
  const inicioConFecha = Boolean(hitoInicio)
  const [docxUrl, pdfUrl] = acta
    ? await Promise.all([
        getActaInicioDownloadUrl(id, 'docx'),
        getActaInicioDownloadUrl(id, 'pdf_firmado_interno'),
      ])
    : [null, null]
  // PDF firmado nuevo (Drive) o heredado (Storage): mismo criterio que `cambiarPublicacion`.

  const subpagina = 'f-psea-19'
  const path = `/dashboard/rondas/${id}/sgc/${subpagina}`

  async function inicializar() {
    'use server'
    try {
      await inicializarActaInicio(id)
      revalidatePath(path)
    } catch (error) {
      unstable_rethrow(error)
      redirectWith(id, 'error', error instanceof Error ? error.message : 'No fue posible inicializar el acta.', undefined, subpagina)
    }
    redirectWith(id, 'success', 'Acta inicializada.', undefined, subpagina)
  }

  async function guardar(formData: FormData) {
    'use server'
    try {
      const actaId = String(formData.get('acta_id') ?? '')
      if (!actaId) throw new Error('Falta el acta que se quiere guardar.')
      const fecha = ddMmAaaaAIso(String(formData.get('fecha') ?? ''))
      if (!fecha) throw new Error('Escribe una fecha válida en formato dd/mm/aaaa.')
      await actualizarActaInicio({
        actaId,
        fecha,
        lugar: String(formData.get('lugar') ?? ''),
        textoInicio: String(formData.get('texto_inicio') ?? ''),
        organizadores: [0, 1].map((index) => ({
          nombre: String(formData.get(`organizador_${index}_nombre`) ?? ''),
          entidad: String(formData.get(`organizador_${index}_entidad`) ?? ''),
        })),
      })
      revalidatePath(path)
    } catch (error) {
      unstable_rethrow(error)
      redirectWith(id, 'error', error instanceof Error ? error.message : 'No fue posible guardar el acta.', undefined, subpagina)
    }
    redirectWith(id, 'success', 'Borrador guardado.', undefined, subpagina)
  }

  async function publicar(formData: FormData) {
    'use server'
    const publica = formData.get('publicar') === 'true'
    try {
      await cambiarPublicacionActaInicio(String(formData.get('acta_id') ?? ''), publica)
      revalidatePath(path)
    } catch (error) {
      unstable_rethrow(error)
      redirectWith(id, 'error', error instanceof Error ? error.message : 'No fue posible cambiar la publicación del acta.', undefined, subpagina)
    }
    redirectWith(id, 'success', publica ? 'Acta publicada.' : 'Acta despublicada.', undefined, subpagina)
  }

  // Desde la Ola F el PDF firmado nuevo se guarda en Drive (`pdfArchivoId`).
  const pdfFirmadoSubido = tieneArchivoCampo(acta, 'pdf')
  const organizadores = acta?.firmantes.filter((item: { tipo: string }) => item.tipo === 'organizador') ?? []
  return (
    <main className="mx-auto grid max-w-7xl gap-6 px-6 py-8">
      <div className="flex flex-wrap items-center justify-between">
        <div><p className="text-xs font-semibold uppercase tracking-wider text-[var(--foreground-muted)]">F-PSEA-19</p><h1 className="text-2xl font-bold">Acta de inicio de ronda</h1></div>
        <Link className="btn-outline" href={`/dashboard/rondas/${id}/sgc`}>Volver al expediente</Link>
      </div>
      {success && <Alert tone="success" message={success} />}
      {error && <Alert tone="error" message={error} />}
      {!acta ? (
        <section className="card p-6">
          <p className="mb-4 text-sm text-[var(--foreground-muted)]">
            El acta toma la fecha del hito de inicio y los asistentes de F-PSEA-03.
            {hitoInicio && <> Fecha de inicio: <strong>{isoADdMmAaaa(hitoInicio.fechaObjetivo)}</strong>.</>}
          </p>
          <form action={inicializar}>
            <SubmitButton pendingLabel="Inicializando acta…" disabled={!inicioConFecha} aria-describedby={inicioConFecha ? undefined : 'acta-sin-inicio'}>Inicializar acta</SubmitButton>
          </form>
          {!inicioConFecha && (
            <p id="acta-sin-inicio" className="mt-3 text-sm text-warning-strong">
              Falta el hito INICIO_RONDA con fecha.{' '}
              <Link className="font-semibold underline" href={`/dashboard/rondas/${id}/sgc#hitos`}>Registrar el hito de inicio</Link>
            </p>
          )}
        </section>
      ) : (
        <>
          <section className="card grid gap-3 p-6">
            <PasosActa estado={acta.estado} />
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-semibold">Estado para el avance:</span>
              {pdfFirmadoSubido
                ? <span className="rounded-full bg-success-soft px-3 py-1 text-xs font-semibold text-success-strong">Subida</span>
                : <span className="rounded-full bg-warning-soft px-3 py-1 text-xs font-semibold text-warning-strong">Diligenciada / por subir</span>}
              <span className="text-xs text-[var(--foreground-muted)]">Solo cuenta como completa con el PDF firmado subido. Publicar es aparte y no cambia el avance.</span>
            </div>
          </section>
          <form action={guardar} className="card grid gap-4 p-6">
            <input type="hidden" name="acta_id" value={acta._id} />
            <label className="grid gap-1 text-sm font-medium">Fecha (dd/mm/aaaa)<input className="input" name="fecha" defaultValue={isoADdMmAaaa(acta.fecha)} required /></label>
            <label className="grid gap-1 text-sm font-medium">Lugar<input className="input" name="lugar" defaultValue={acta.lugar} required /></label>
            <label className="grid gap-1 text-sm font-medium">Texto de inicio<textarea className="input min-h-28" name="texto_inicio" defaultValue={acta.textoInicio} required /></label>
            <h2 className="font-semibold">Organizadores</h2>
            {[0, 1].map((index) => (
              <fieldset className="min-w-0" key={index}>
                <legend className="mb-1 text-sm font-medium">Organizador {index + 1}</legend>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="grid gap-1 text-sm font-medium">
                    Nombre
                    <input className="input" name={`organizador_${index}_nombre`} defaultValue={organizadores[index]?.nombre ?? ''} required />
                  </label>
                  <label className="grid gap-1 text-sm font-medium">
                    Entidad
                    <input className="input" name={`organizador_${index}_entidad`} defaultValue={organizadores[index]?.entidad ?? 'Laboratorio Calaire'} required />
                  </label>
                </div>
              </fieldset>
            ))}
            <SubmitButton className="btn-primary justify-self-start" pendingLabel="Guardando borrador…">Guardar borrador</SubmitButton>
          </form>
          <section className="card p-6"><h2 className="font-semibold">Firmantes precargados</h2><ul className="mt-3 grid gap-2 text-sm">{acta.firmantes.map((item: { _id: string; nombre: string; entidad: string; tipo: string }) => <li key={item._id} className="rounded border border-[var(--border)] p-2">{item.nombre || 'Pendiente'} · {item.entidad} · {item.tipo}</li>)}</ul></section>
          <ActaArchivos rondaId={id} actaId={acta._id} docxUrl={docxUrl} pdfUrl={pdfUrl} />
          {isAdmin(auth) ? (
            <form action={publicar} className="card flex flex-wrap items-center gap-3 p-6">
              <h2 className="w-full font-semibold">
                Publicación a participantes <span className="text-xs font-normal text-[var(--foreground-muted)]">(acción aparte, no afecta el avance)</span>
              </h2>
              <input type="hidden" name="acta_id" value={acta._id} />
              <input type="hidden" name="publicar" value={!acta.publicaParticipante ? 'true' : 'false'} />
              <SubmitButton pendingLabel={acta.publicaParticipante ? 'Despublicando acta…' : 'Publicando acta…'} disabled={!pdfFirmadoSubido}>
                {acta.publicaParticipante ? 'Despublicar acta' : 'Publicar PDF firmado'}
              </SubmitButton>
              {!pdfFirmadoSubido && <span className="text-sm text-[var(--foreground-muted)]">Carga de PDF firmado pendiente.</span>}
            </form>
          ) : <section className="card p-6 text-sm text-[var(--foreground-muted)]">Publicación reservada para coordinación.</section>}
        </>
      )}
    </main>
  )
}
