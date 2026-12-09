import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { Alert } from '@/components/ui/Alert'
import { CampoArchivo } from '@/components/ui/CampoArchivo'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { isAdmin, requireAuth } from '@/server/auth'
import { getRonda } from '@/server/rondas'
import { getActaInicio, getDriveTreeSgc, getPanelSgc, inicializarPanelSgc, type SgcDriveRecurso, type SgcPanel } from '@/server/sgc'
import { RondaContextNav } from '../RondaContextNav'
import { RondaPageHeader } from '../RondaPageHeader'
import { agregarFechaAction, cambiarVisibilidadDriveAction, guardarFechaAction, inicializarDriveRondaAction, iniciarSubidaDefinitivoAction, subirDriveDefinitivoAction } from './actions'
import { CargarActa } from './CargarActa'
import { fmtFechaIso } from './HitosRonda'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Documentos de la ronda' }

type PageProps = {
  params: Promise<{ id: string }>
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}

function getParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

type Hito = SgcPanel['hitos'][number]

/** Campos del hito que el formulario conserva tal cual al cambiar la fecha o quitarla. */
function CamposHito({ hito, rondaId }: { hito: Hito; rondaId: string }) {
  return (
    <>
      <input type="hidden" name="ronda_id" value={rondaId} />
      <input type="hidden" name="hito_id" value={hito._id} />
      <input type="hidden" name="codigo" value={hito.codigo} />
      <input type="hidden" name="nombre_actual" value={hito.nombre} />
      <input type="hidden" name="fecha_actual" value={hito.fechaObjetivo ?? ''} />
      <input type="hidden" name="fase" value={hito.fase} />
      <input type="hidden" name="fecha_real" value={hito.fechaReal ?? ''} />
      <input type="hidden" name="estado" value={hito.estado} />
      <input type="hidden" name="responsable" value={hito.responsable} />
      <input type="hidden" name="formato_relacionado" value={hito.formatoRelacionado ?? ''} />
      <input type="hidden" name="notas" value={hito.notas ?? ''} />
      {hito.bloqueaCierre && <input type="hidden" name="bloquea_cierre" value="on" />}
    </>
  )
}

/** Fechas que el participante ve en su Calendario. */
function FechasRonda({ hitos, rondaId }: { hitos: Hito[]; rondaId: string }) {
  const visibles = hitos
    .filter((hito) => hito.visibleParticipante && hito.estado !== 'cancelado')
    .sort((a, b) => (a.fechaObjetivo ?? '9999').localeCompare(b.fechaObjetivo ?? '9999'))
  const inicio = hitos.find((hito) => hito.codigo === 'INICIO_RONDA')
  return (
    <section className="card">
      <div className="border-b border-[var(--border-soft)] p-5">
        <h2 className="font-semibold text-[var(--foreground)]">Calendario de la ronda</h2>
        <p className="text-sm text-[var(--foreground-muted)]">Estas fechas le aparecen al participante en su Calendario.</p>
      </div>
      <ul>
        {visibles.map((hito) => (
          <li key={hito._id} className="flex flex-wrap items-center gap-3 border-b border-[var(--border-soft)] px-5 py-3">
            <form action={guardarFechaAction} className="flex flex-1 flex-wrap items-center gap-3">
              <CamposHito hito={hito} rondaId={rondaId} />
              <input className="input min-w-0 flex-1" name="nombre" defaultValue={hito.nombre} aria-label="Nombre de la fecha" required />
              <input className="input w-auto" type="date" name="fecha_objetivo" defaultValue={hito.fechaObjetivo ?? ''} aria-label={`Fecha de ${hito.nombre}`} required />
              <SubmitButton className="btn-outline">Guardar</SubmitButton>
            </form>
            <form action={guardarFechaAction}>
              <CamposHito hito={hito} rondaId={rondaId} />
              <input type="hidden" name="accion" value="quitar" />
              <SubmitButton className="btn-outline">Quitar</SubmitButton>
            </form>
          </li>
        ))}
        {visibles.length === 0 && <li className="px-5 py-3 text-sm text-[var(--foreground-muted)]">Todavía no hay fechas.</li>}
      </ul>
      {inicio && !inicio.visibleParticipante && (
        <form action={guardarFechaAction} className="flex flex-wrap items-center gap-3 border-b border-[var(--border-soft)] px-5 py-3">
          <CamposHito hito={inicio} rondaId={rondaId} />
          <span className="flex-1 text-sm">{inicio.nombre} · {fmtFechaIso(inicio.fechaObjetivo)} <span className="text-[var(--foreground-muted)]">(no visible para el participante)</span></span>
          <input type="hidden" name="nombre" value={inicio.nombre} />
          <input className="input w-auto" type="date" name="fecha_objetivo" defaultValue={inicio.fechaObjetivo ?? ''} aria-label="Fecha de inicio de ronda" required />
          <SubmitButton className="btn-outline">Mostrar al participante</SubmitButton>
        </form>
      )}
      <form action={agregarFechaAction} className="flex flex-wrap items-center gap-3 p-5">
        <input type="hidden" name="ronda_id" value={rondaId} />
        {inicio ? (
          <input className="input min-w-0 flex-1" name="nombre" placeholder="Nombre (p. ej. Envío de resultados)" aria-label="Nombre de la nueva fecha" required />
        ) : (
          <>
            <input type="hidden" name="codigo" value="INICIO_RONDA" />
            <input type="hidden" name="fase" value="inicio" />
            <input className="input min-w-0 flex-1" name="nombre" defaultValue="Inicio de ronda" aria-label="Nombre de la nueva fecha" required />
          </>
        )}
        <input className="input w-auto" type="date" name="fecha_objetivo" aria-label="Fecha" required />
        <SubmitButton className="btn-primary">Agregar fecha</SubmitButton>
      </form>
    </section>
  )
}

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
 * Pestaña SGC simplificada: fechas del calendario, cronograma, acta e informe del participante. El expediente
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
  const [drive, acta, panel] = await Promise.all([getDriveTreeSgc(id), getActaInicio(id).catch(() => null), getPanelSgc(id)])
  const recursoPorCodigo = new Map(drive.recursos.filter((r) => r.tipo !== 'carpeta').map((r) => [r.codigo, r]))
  const expedienteInicializado = drive.recursos.length > 0
  const actaPublicada = Boolean(acta?.publicaParticipante)
  const actaArchivo = acta?.pdfFileName ?? null

  return (
    <div className="min-h-screen bg-[var(--background)] px-6 py-8">
      <div className="mx-auto flex max-w-7xl flex-col gap-6">
        <RondaContextNav rondaId={id} rondaCodigo={ronda.codigo} />

        <RondaPageHeader ronda={ronda} section="Documentos" description="Lo que ve el participante: calendario, cronograma, acta e informe." />

        <Alert tone="success" message={getParam(query.success)} />
        <Alert tone="error" message={getParam(query.error)} />

        <FechasRonda hitos={panel?.hitos ?? []} rondaId={id} />

        <section className="card">
          {!expedienteInicializado ? (
            <div className="flex flex-wrap items-center justify-between gap-3 p-5">
              <p className="text-sm text-[var(--foreground-muted)]">Prepare los documentos de la ronda para poder subir el cronograma detallado.</p>
              <form action={inicializarDriveRondaAction}>
                <input type="hidden" name="ronda_id" value={id} />
                <SubmitButton className="btn-primary">Preparar documentos</SubmitButton>
              </form>
            </div>
          ) : (
            <FilaDocumento rondaId={id} codigo="F-PSEA-02" nombre="Cronograma detallado de ronda" recurso={recursoPorCodigo.get('F-PSEA-02')} />
          )}

          <div className="grid gap-3 border-t border-[var(--border-soft)] p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-semibold text-[var(--foreground)]">F-PSEA-19 · Acta de inicio de ronda</h3>
              <EstadoPublicacion publicado={actaPublicada} />
            </div>
            <p className="text-sm">{actaArchivo ? <>Archivo: <span className="font-medium">{actaArchivo}</span></> : <span className="text-[var(--foreground-muted)]">Sin archivo cargado.</span>}</p>
            <CargarActa rondaId={id} hayActa={Boolean(actaArchivo)} />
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
