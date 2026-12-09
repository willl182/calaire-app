import Link from 'next/link'
import { redirect } from 'next/navigation'

import { Alert } from '@/components/ui/Alert'
import { BackendOfflineBanner } from '@/components/ui/BackendOfflineBanner'
import { isAdmin, requireAuth } from '@/server/auth'
import {
  getEstadoEnvioPTParticipanteWithStatus,
  getFichaByRondaParticipante,
  getMyPtReport,
  listEnviosPTWithStatus,
  listPTItemsWithStatus,
  listRondasParticipanteWithStatus,
  type FichaCompleta,
  type RondaParticipanteAsignada,
} from '@/server/rondas'
import { listDriveRecursosParticipanteWithStatus } from '@/server/sgc'
import { EstadoBadge } from '@/components/ui/EstadoBadge'
import { Icon } from '@/components/ui/Icon'
import { etiquetaVisible } from '@/lib/sgc/etiquetas'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Mi panel' }

function FichaBadge({ estado }: { estado: RondaParticipanteAsignada['ficha_estado'] }) {
  if (estado === 'enviado') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success-strong">
        <Icon name="check" className="h-3.5 w-3.5" /> Ficha enviada
      </span>
    )
  }
  if (estado === 'borrador') {
    return (
      <span className="rounded-full bg-warning-soft px-2.5 py-0.5 text-xs font-semibold text-warning-strong">
        Ficha en borrador
      </span>
    )
  }
  return (
    <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-muted">
      Ficha no iniciada
    </span>
  )
}

/** Lo que el participante ve de cada ronda: sus datos, sus resultados y los documentos publicados. */
type DocumentosParticipante = {
  documentos: Awaited<ReturnType<typeof listDriveRecursosParticipanteWithStatus>>['data']
  informeDisponible: boolean
  ficha: FichaCompleta | null
  items: Awaited<ReturnType<typeof listPTItemsWithStatus>>['data']
  envios: Awaited<ReturnType<typeof listEnviosPTWithStatus>>['data']
  envio: Awaited<ReturnType<typeof getEstadoEnvioPTParticipanteWithStatus>>['data']
}

const fmtNumero = (valor: number | null | undefined) =>
  valor === null || valor === undefined || !Number.isFinite(valor) ? '—' : new Intl.NumberFormat('es-CO', { maximumFractionDigits: 3 }).format(valor)

function Dato({ etiqueta, valor }: { etiqueta: string; valor: string | null | undefined }) {
  return (
    <div>
      <dt className="text-xs text-[var(--foreground-muted)]">{etiqueta}</dt>
      <dd className="text-sm text-[var(--foreground)]">{valor?.trim() || '—'}</dd>
    </div>
  )
}

/** Datos que el participante diligenció en su ficha de registro. */
function MisDatos({ ficha, codigo }: { ficha: FichaCompleta; codigo: string }) {
  return (
    <section className="rounded-lg border border-[var(--border)] p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-[var(--foreground)]">Mis datos</h3>
        <Link className="text-xs font-medium text-[var(--pt-primary-dark)]" href={`/ronda/${codigo}/registro`}>Ver ficha completa</Link>
      </div>
      <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Dato etiqueta="Laboratorio" valor={ficha.nombre_laboratorio} />
        <Dato etiqueta="NIT" valor={ficha.nit_laboratorio} />
        <Dato etiqueta="Responsable" valor={[ficha.nombre_responsable, ficha.cargo].filter(Boolean).join(' · ')} />
        <Dato etiqueta="Contacto" valor={[ficha.correo_laboratorio, ficha.telefono].filter(Boolean).join(' · ')} />
        <Dato etiqueta="Ciudad" valor={[ficha.ciudad, ficha.departamento].filter(Boolean).join(', ')} />
        <Dato etiqueta="Llegada" valor={[ficha.dia_llegada, ficha.hora_llegada].filter(Boolean).join(' ')} />
        <Dato etiqueta="Acompañantes" valor={String(ficha.acompanantes.length)} />
      </dl>
      {ficha.analizadores.length > 0 && (
        <div className="mt-3">
          <p className="text-xs text-[var(--foreground-muted)]">Analizadores</p>
          <ul className="mt-1 grid gap-1 text-sm">
            {ficha.analizadores.map((a) => (
              <li key={a.id}>{a.analito} · {a.fabricante} {a.modelo}{a.numero_serie ? ` · serie ${a.numero_serie}` : ''}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

/** Resultados que el participante ha cargado (borrador o envío final). */
function MisResultados({ docs }: { docs: DocumentosParticipante }) {
  const itemPorId = new Map(docs.items.map((item) => [item.id, item]))
  const filas = docs.envios
    .map((envio) => ({ envio, item: itemPorId.get(envio.pt_item_id) }))
    .sort((a, b) => (a.item?.contaminante ?? '').localeCompare(b.item?.contaminante ?? '') || (a.item?.sort_order ?? 0) - (b.item?.sort_order ?? 0))
  const { envio } = docs
  return (
    <section className="rounded-lg border border-[var(--border)] p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-[var(--foreground)]">Mis resultados</h3>
        <span className="text-xs text-[var(--foreground-muted)]">
          {envio.enviado
            ? `Envío final confirmado${envio.enviados_at ? ` el ${new Intl.DateTimeFormat('es-CO', { dateStyle: 'long' }).format(new Date(envio.enviados_at))}` : ''}`
            : `${envio.total_guardado} de ${envio.total_esperado} guardados · sin envío final`}
        </span>
      </div>
      {filas.length === 0 ? (
        <p className="mt-2 text-sm text-[var(--foreground-muted)]">Todavía no ha cargado resultados.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[32rem] text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-left text-xs text-[var(--foreground-muted)]">
                <th className="py-2 pr-3 font-medium">Contaminante</th>
                <th className="py-2 pr-3 font-medium">Nivel</th>
                <th className="py-2 pr-3 font-medium">Valores</th>
                <th className="py-2 pr-3 font-medium">Promedio</th>
              </tr>
            </thead>
            <tbody>
              {filas.map(({ envio: e, item }) => (
                <tr key={e.id} className="border-b border-[var(--border-soft)] last:border-0">
                  <td className="py-2 pr-3">{item?.contaminante ?? '—'}</td>
                  <td className="py-2 pr-3">{item ? `Nivel ${item.level_label || item.run_code}` : '—'}</td>
                  <td className="py-2 pr-3 numeric">{[e.d1, e.d2, e.d3].map(fmtNumero).join(' · ')}</td>
                  <td className="py-2 pr-3 numeric font-medium">{fmtNumero(e.mean_value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function RondaParticipanteCard({ ronda, docs }: { ronda: RondaParticipanteAsignada; docs?: DocumentosParticipante }) {
  const esActiva = ronda.estado === 'activa'
  const fichaEnviada = ronda.ficha_estado === 'enviado'
  const fichaLabel =
    ronda.ficha_estado === 'enviado'
      ? 'Ver ficha'
      : ronda.ficha_estado === 'borrador'
        ? 'Continuar ficha'
        : 'Diligenciar ficha'
  const puedeCargarDatos = esActiva && fichaEnviada

  return (
    <article id={`cierre-documental-${ronda.codigo}`} className="card grid gap-4 p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold text-[var(--foreground)]">{ronda.nombre}</h2>
            <EstadoBadge estado={ronda.estado} />
          </div>
          <p className="text-sm text-[var(--foreground-muted)]">
            Código <span className="font-medium text-[var(--foreground)]">{ronda.codigo}</span>
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <FichaBadge estado={ronda.ficha_estado} />
          </div>
        </div>

        <div className="flex flex-col items-start gap-2 sm:items-end">
          <div className="flex flex-wrap justify-start gap-2 sm:justify-end">
            {ronda.estado === 'borrador' ? (
              <span className="self-start rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-2 text-sm font-semibold text-[var(--foreground-muted)]">
                {fichaLabel}
              </span>
            ) : (
              <Link href={`/ronda/${ronda.codigo}/registro`} className="btn-primary self-start">
                {fichaLabel} →
              </Link>
            )}

            {puedeCargarDatos ? (
              <Link href={`/ronda/${ronda.codigo}`} className="btn-outline self-start">
                Cargar datos
              </Link>
            ) : (
              <span className="self-start rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-2 text-sm font-semibold text-[var(--foreground-muted)]">
                Cargar datos
              </span>
            )}
          </div>

          {!puedeCargarDatos && (
            <p className="max-w-64 text-left text-xs leading-5 text-[var(--foreground-muted)] sm:text-right">
              {ronda.estado === 'borrador'
                ? 'La ficha y la carga de datos se habilitan cuando el coordinador active la ronda.'
                : fichaEnviada
                  ? 'La carga de datos no está disponible para esta ronda.'
                  : 'Complete la ficha para habilitar el ingreso de resultados.'}
            </p>
          )}
        </div>
      </div>

      {ronda.contaminantes.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {ronda.contaminantes.map((c) => (
            <span
              key={c.id}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-1 text-xs text-[var(--foreground-muted)]"
            >
              {c.contaminante} · {c.niveles}N · {c.replicas}R
            </span>
          ))}
        </div>
      )}

      {docs?.ficha && <MisDatos ficha={docs.ficha} codigo={ronda.codigo} />}

      {docs && ronda.estado !== 'borrador' && <MisResultados docs={docs} />}

      {ronda.estado !== 'borrador' && (
        <div className="mt-2 space-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-4">
          <p className="text-sm font-medium text-[var(--foreground)]">Documentos de la ronda</p>
          <div className="grid gap-2">
            <Link href="/calendario" className="flex items-center justify-between rounded border border-[var(--border)] bg-[var(--card)] p-2 text-sm hover:border-[var(--pt-primary)] hover:no-underline">
              <span className="font-medium">Calendario y cronograma</span>
              <span className="text-xs text-[var(--pt-primary-dark)]">Ver</span>
            </Link>
            {docs?.documentos.map((documento) => (
              <a
                key={documento._id}
                href={documento.definitivo?.webUrl ?? '#'}
                className="flex items-center justify-between rounded border border-[var(--border)] bg-[var(--card)] p-2 text-sm hover:border-[var(--pt-primary)] hover:no-underline"
                target="_blank"
                rel="noreferrer"
              >
                <span className="font-medium">{documento.codigo} · {etiquetaVisible(documento.nombre)}</span>
                <span className="text-xs text-[var(--pt-primary-dark)]">Descargar</span>
              </a>
            ))}
            {docs?.informeDisponible && (
              <a
                href={`/ronda/${ronda.codigo}/resultados/informe`}
                className="flex items-center justify-between rounded border border-[var(--border)] bg-[var(--card)] p-2 text-sm hover:border-[var(--pt-primary)] hover:no-underline"
              >
                <span className="font-medium">Informe de resultados</span>
                <span className="text-xs text-[var(--pt-primary-dark)]">Descargar</span>
              </a>
            )}
          </div>
        </div>
      )}
    </article>
  )
}

type PageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}

function getParamValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

function EmptyParticipantState({ email }: { email: string }) {
  return (
    <section className="card overflow-hidden">
      <div className="border-b border-[var(--border-soft)] bg-[linear-gradient(135deg,rgba(245,246,247,.95)_0%,rgba(245,245,240,.95)_100%)] px-8 py-7">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--pt-primary-dark)]">
          Acceso participante
        </p>
        <h2 className="mt-2 text-2xl font-bold text-[var(--foreground)]">
          Aún no tiene rondas asignadas
        </h2>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--foreground-muted)]">
          La cuenta <span className="font-medium text-[var(--foreground)]">{email}</span> está
          registrada, pero todavía no fue vinculada a una ronda activa.
        </p>
      </div>

      <div className="px-8 py-8">
        <p className="text-sm font-semibold uppercase tracking-[0.16em] text-[var(--foreground-muted)]">
          Qué hacer ahora
        </p>
        <ol className="mt-4 space-y-3 text-sm leading-6 text-[var(--foreground)]">
          <li className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
            1. Verifique que haya iniciado sesión con el correo correcto.
          </li>
          <li className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
            2. Si esperaba tener una ronda, contacte al coordinador para que le asigne una.
          </li>
          <li className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
            3. Cuando exista una asignación, aquí aparecerán las rondas disponibles para diligenciar la ficha y cargar resultados.
          </li>
        </ol>
      </div>
    </section>
  )
}

function OfflineParticipantState() {
  return (
    <section className="card p-8 text-center">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--pt-primary-dark)]">
        Backend no disponible
      </p>
      <h2 className="mt-2 text-2xl font-bold text-[var(--foreground)]">
        No se pudieron cargar sus rondas
      </h2>
      <p className="mx-auto mt-2 max-w-2xl text-sm leading-6 text-[var(--foreground-muted)]">
        Convex no responde en este momento. No se interpreta como ausencia de asignaciones; vuelva a intentar cuando el backend este disponible.
      </p>
    </section>
  )
}

export default async function MiDashboardPage({ searchParams }: PageProps) {
  const auth = await requireAuth()
  if (!auth.user) redirect('/login')
  if (isAdmin(auth)) redirect('/dashboard')

  const params = searchParams ? await searchParams : {}
  const success = getParamValue(params.success)
  const error = getParamValue(params.error)
  const rondasResult = await listRondasParticipanteWithStatus(auth.user.id)
  const rondas = rondasResult.data
  const rondasDocs = new Map<string, DocumentosParticipante>()
  const docsOffline = await Promise.all(
    rondas.map(async (r) => {
      if (r.estado === 'borrador') return false
      const conInforme = r.estado === 'documentacion_pendiente' || r.estado === 'cerrada'
      const [documentos, informe, ficha, items, envios, envio] = await Promise.all([
        listDriveRecursosParticipanteWithStatus(r.id),
        conInforme ? getMyPtReport(r.id).catch(() => null) : Promise.resolve(null),
        r.ronda_participante_id ? getFichaByRondaParticipante(r.ronda_participante_id) : Promise.resolve(null),
        listPTItemsWithStatus(r.id),
        listEnviosPTWithStatus(r.id),
        getEstadoEnvioPTParticipanteWithStatus(r.id),
      ])
      rondasDocs.set(r.id, {
        documentos: documentos.data,
        informeDisponible: Boolean(informe?.url),
        ficha,
        items: items.data,
        envios: envios.data,
        envio: envio.data,
      })
      return documentos.offline || items.offline || envios.offline || envio.offline
    })
  )
  const backendOffline = rondasResult.offline || docsOffline.some(Boolean)
  return (
    <div className="min-h-screen px-4 py-8 sm:px-6">
      <div className="mx-auto flex max-w-7xl flex-col gap-6">
        <header className="space-y-1">
          <h1 className="text-xl font-bold text-[var(--foreground)]">Mi panel de participante</h1>
          <p className="text-sm text-[var(--foreground-muted)]">{auth.user.email} · Participante</p>
        </header>

        <Alert tone="success" message={success} />
        <Alert tone="error" message={error} />
        {backendOffline && (
          <BackendOfflineBanner detail="Las rondas asignadas y sus documentos se muestran vacíos temporalmente." />
        )}

        <section className="grid gap-6">
          {backendOffline && rondas.length === 0 ? (
            <OfflineParticipantState />
          ) : rondas.length === 0 ? (
            <EmptyParticipantState email={auth.user.email} />
          ) : (
            <>
              <div className="card flex flex-col gap-3 p-6 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-lg font-semibold text-[var(--foreground)]">Mis rondas asignadas</h2>
                  <p className="mt-1 text-sm text-[var(--foreground-muted)]">
                    Rondas en las que está habilitado para diligenciar ficha y cargar resultados.
                  </p>
                </div>
                <a
                  href="/guia.html"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-outline inline-flex items-center gap-2 self-start"
                  title="Abrir guía del participante en nueva pestaña"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>
                  Guía del participante
                  <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a3 3 0 0 1 3-3h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
                </a>
              </div>

              {rondas.map((r) => (
                <RondaParticipanteCard key={r.id} ronda={r} docs={rondasDocs.get(r.id)} />
              ))}
            </>
          )}
        </section>
      </div>
    </div>
  )
}
