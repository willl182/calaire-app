import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { Alert } from '@/components/ui/Alert'
import { CampoArchivo } from '@/components/ui/CampoArchivo'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { isAdmin, requireAuth } from '@/server/auth'
import { getRonda } from '@/server/rondas'
import { getActaInicio, getDriveTreeSgc, inicializarPanelSgc, type SgcDriveRecurso } from '@/server/sgc'
import { RondaContextNav } from '../RondaContextNav'
import { RondaPageHeader } from '../RondaPageHeader'
import { cambiarVisibilidadDriveAction, inicializarDriveRondaAction, iniciarSubidaDefinitivoAction, subirDriveDefinitivoAction } from './actions'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Documentos de la ronda' }

type PageProps = {
  params: Promise<{ id: string }>
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}

function getParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

/** Documentos de la ronda que ve el participante: calendario y cronograma (aquí) y el acta. */
const DOCUMENTOS_PARTICIPANTE = [
  { codigo: 'F-PSEA-01', nombre: 'Calendario global de ronda' },
  { codigo: 'F-PSEA-02', nombre: 'Cronograma detallado de ronda' },
]

function nombreArchivo(recurso: SgcDriveRecurso | undefined) {
  const definitivo = recurso?.definitivo
  if (!definitivo || ('webUrl' in definitivo && definitivo.webUrl)) return null
  return 'fileName' in definitivo ? definitivo.fileName ?? 'Archivo cargado' : 'Archivo cargado'
}

function EstadoPublicacion({ publicado }: { publicado: boolean }) {
  return (
    <span className="text-sm text-[var(--foreground-muted)]">
      {publicado ? 'Visible para el participante' : 'No visible para el participante'}
    </span>
  )
}

function FilaDocumento({ rondaId, codigo, nombre, recurso }: { rondaId: string; codigo: string; nombre: string; recurso?: SgcDriveRecurso }) {
  const archivo = nombreArchivo(recurso)
  return (
    <div className="grid gap-3 border-b border-[var(--border-soft)] p-5 last:border-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold text-[var(--foreground)]">{codigo} · {nombre}</h3>
        <EstadoPublicacion publicado={Boolean(recurso?.publicaParticipante && archivo)} />
      </div>
      {!recurso ? (
        <p className="text-sm text-[var(--foreground-muted)]">Documento no disponible en esta ronda.</p>
      ) : (
        <>
          <p className="text-sm">{archivo ? <>Archivo: <span className="font-medium">{archivo}</span></> : <span className="text-[var(--foreground-muted)]">Sin archivo cargado.</span>}</p>
          <div className="flex flex-wrap items-end gap-3">
            <form action={subirDriveDefinitivoAction} className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="ronda_id" value={rondaId} />
              <input type="hidden" name="recurso_id" value={recurso._id} />
              <input type="hidden" name="parent_id" value={recurso.parentId ?? ''} />
              <input type="hidden" name="codigo" value={recurso.codigo} />
              <input type="hidden" name="nombre" value={recurso.nombre} />
              <input type="hidden" name="fase" value={recurso.fase ?? ''} />
              <input type="hidden" name="tipo" value={recurso.tipo} />
              <input type="hidden" name="formato_relacionado" value={recurso.formatoRelacionado ?? ''} />
              <input type="hidden" name="template_url" value={recurso.templateUrl ?? ''} />
              <input type="hidden" name="web_url" value={recurso.webUrl ?? ''} />
              <input type="hidden" name="notas" value={recurso.notas ?? ''} />
              <input type="hidden" name="definitivo_tipo" value="archivo" />
              <CampoArchivo
                descripcion="PDF, Word o Excel."
                etiqueta={archivo ? 'Reemplazar archivo' : 'Elegir archivo'}
                iniciar={iniciarSubidaDefinitivoAction.bind(null, rondaId, recurso.codigo)}
              />
              <SubmitButton className="btn-primary" pendingLabel="Subiendo…">Subir</SubmitButton>
            </form>
            {archivo && (
              <form action={cambiarVisibilidadDriveAction}>
                <input type="hidden" name="ronda_id" value={rondaId} />
                <input type="hidden" name="recurso_id" value={recurso._id} />
                <input type="hidden" name="publica_participante" value={recurso.publicaParticipante ? 'false' : 'true'} />
                <SubmitButton className="btn-outline">{recurso.publicaParticipante ? 'Ocultar al participante' : 'Publicar al participante'}</SubmitButton>
              </form>
            )}
          </div>
        </>
      )}
    </div>
  )
}

/**
 * Pestaña SGC simplificada: solo los documentos que ve el participante. El expediente
 * completo por etapas sigue disponible, sin botón, en `/dashboard/rondas/[id]/sgc/expediente`.
 */
export default async function SgcRondaPage({ params, searchParams }: PageProps) {
  const auth = await requireAuth()
  if (!auth.user) redirect('/login')
  if (!isAdmin(auth)) redirect('/denied?reason=role')

  const { id } = await params
  const query = searchParams ? await searchParams : {}
  const ronda = await getRonda(id)
  if (!ronda) notFound()

  await inicializarPanelSgc(id)
  const [drive, acta] = await Promise.all([getDriveTreeSgc(id), getActaInicio(id).catch(() => null)])
  const recursoPorCodigo = new Map(drive.recursos.filter((r) => r.tipo !== 'carpeta').map((r) => [r.codigo, r]))
  const expedienteInicializado = drive.recursos.length > 0
  const actaPublicada = Boolean(acta?.publicaParticipante)

  return (
    <div className="min-h-screen bg-[var(--background)] px-6 py-8">
      <div className="mx-auto flex max-w-7xl flex-col gap-6">
        <RondaContextNav rondaId={id} rondaCodigo={ronda.codigo} />

        <RondaPageHeader ronda={ronda} section="Documentos" description="Lo que ve y descarga el participante de esta ronda." />

        <Alert tone="success" message={getParam(query.success)} />
        <Alert tone="error" message={getParam(query.error)} />

        <section className="card">
          {!expedienteInicializado ? (
            <div className="flex flex-wrap items-center justify-between gap-3 p-5">
              <p className="text-sm text-[var(--foreground-muted)]">Prepare los documentos de la ronda para poder subir el calendario y el cronograma.</p>
              <form action={inicializarDriveRondaAction}>
                <input type="hidden" name="ronda_id" value={id} />
                <SubmitButton className="btn-primary">Preparar documentos</SubmitButton>
              </form>
            </div>
          ) : (
            DOCUMENTOS_PARTICIPANTE.map((doc) => (
              <FilaDocumento key={doc.codigo} rondaId={id} codigo={doc.codigo} nombre={doc.nombre} recurso={recursoPorCodigo.get(doc.codigo)} />
            ))
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-soft)] p-5">
            <div>
              <h3 className="font-semibold text-[var(--foreground)]">F-PSEA-19 · Acta de inicio de ronda</h3>
              <EstadoPublicacion publicado={actaPublicada} />
            </div>
            <Link className="btn-outline" href={`/dashboard/rondas/${id}/sgc/f-psea-19`}>Abrir acta</Link>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-soft)] p-5">
            <div>
              <h3 className="font-semibold text-[var(--foreground)]">Informe de resultados</h3>
              <span className="text-sm text-[var(--foreground-muted)]">Se publica desde la pestaña Resultados.</span>
            </div>
            <Link className="btn-outline" href={`/dashboard/rondas/${id}/resultados`}>Ir a Resultados</Link>
          </div>
        </section>
      </div>
    </div>
  )
}
