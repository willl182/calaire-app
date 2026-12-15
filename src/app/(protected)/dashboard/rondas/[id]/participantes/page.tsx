import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'

import { buildAbsoluteAppUrl } from '@/lib/app-url'
import { requireAuth, isAdmin } from '@/server/auth'
import {
  getRonda,
  listPTItems,
  listParticipantesRondaResumen,
  filtrarParticipantes,
  type ParticipanteRondaResumen,
  type FiltroParticipante,
} from '@/server/rondas'
import { RondaContextNav } from '../RondaContextNav'
import { Alert } from '@/components/ui/Alert'
import { ActionsMenu } from '@/components/ui/ActionsMenu'
import { ConfirmSubmitButton } from '@/components/ui/ConfirmSubmitButton'
import { CopyInvitationLinkButton } from '@/components/ui/CopyInvitationLinkButton'
import { RondaPageHeader } from '../RondaPageHeader'
import {
  addReferenceSlotAction,
  inviteParticipanteAction,
  lookupUserAction,
  removeParticipanteAction,
  regenerateSlotAction,
  createAndInviteAction,
  updateParticipanteEmailAction,
} from './actions'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { Icon } from '@/components/ui/Icon'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Participantes de la ronda' }

type PageProps = {
  params: Promise<{ id: string }>
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}

function getParam(v: string | string[] | undefined) {
  return Array.isArray(v) ? v[0] : v
}


function perfilBadge(p: ParticipanteRondaResumen) {
  if (p.participant_profile === 'member_special') {
    return (
      <span className="rounded-full bg-info-soft px-2 py-0.5 text-[10px] font-semibold text-info-strong">
        Referencia
      </span>
    )
  }
  return (
    <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[10px] font-semibold text-foreground">
      Participante
    </span>
  )
}

function fichaEstadoBadge(p: ParticipanteRondaResumen, rondaId: string) {
  const href = `/dashboard/rondas/${rondaId}/participantes/${p.ronda_participante_id}/ficha`

  if (p.ficha_estado === 'enviado') {
    return (
      <Link
        href={href}
        className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success-strong transition hover:opacity-80"
      >
        <Icon name="check" className="h-3.5 w-3.5" /> Enviada
      </Link>
    )
  }
  if (p.ficha_estado === 'borrador') {
    return (
      <Link
        href={href}
        className="rounded-full bg-warning-soft px-2.5 py-0.5 text-xs font-semibold text-warning-strong transition hover:opacity-80"
      >
        Borrador
      </Link>
    )
  }
  return (
    <Link
      href={href}
      className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-muted transition hover:bg-line-soft hover:text-foreground"
    >
      No iniciada
    </Link>
  )
}

/* ─── Filtro Bar ─────────────────────────────────────────────────────── */

type FiltroItem = {
  valor: FiltroParticipante
  label: string
  count: number
}

function FiltroBar({
  filtros,
  filtroActivo,
  rondaId,
}: {
  filtros: FiltroItem[]
  filtroActivo: FiltroParticipante
  rondaId: string
}) {
  return (
    <nav className="sgc-tabs" aria-label="Filtros de participantes">
      {filtros.map(({ valor, label, count }) => {
        const isActive = filtroActivo === valor
        const isDisabled = count === 0 && valor !== 'todos'
        const href =
          valor === 'todos'
            ? `/dashboard/rondas/${rondaId}/participantes`
            : `/dashboard/rondas/${rondaId}/participantes?filtro=${valor}`

        if (isDisabled) {
          return (
            <span
              key={valor}
              className="opacity-40"
            >
              {label} <span className="numeric">{count}</span>
            </span>
          )
        }

        return (
          <Link
            key={valor}
            href={href}
            className={isActive ? 'sgc-tabs-active' : ''}
          >
            {label} <span className="numeric">{count}</span>
          </Link>
        )
      })}
    </nav>
  )
}

/* ─── Resumen Strip ──────────────────────────────────────────────────── */

function ResumenStrip({
  totalCupos,
  enlacesPendientes,
  cuposReclamados,
  fichasPendientes,
  fichasEnviadas,
  conEnvios,
  rondaId,
}: {
  totalCupos: number
  enlacesPendientes: number
  cuposReclamados: number
  fichasPendientes: number
  fichasEnviadas: number
  conEnvios: number
  rondaId: string
}) {
  const cards = [
    { label: 'Total cupos', value: totalCupos, filtro: 'todos' as const, color: '' },
    { label: 'Enlace pendiente', value: enlacesPendientes, filtro: 'enlace_pendiente' as const, color: enlacesPendientes > 0 ? 'bg-warning-soft/50' : '' },
    { label: 'Reclamados', value: cuposReclamados, filtro: 'todos' as const, color: cuposReclamados > 0 ? 'bg-success-soft/40' : '' },
    { label: 'Ficha pendiente', value: fichasPendientes, filtro: 'ficha_pendiente' as const, color: fichasPendientes > 0 ? 'bg-warning-soft/50' : '' },
    { label: 'Ficha enviada', value: fichasEnviadas, filtro: 'ficha_enviada' as const, color: fichasEnviadas > 0 ? 'bg-success-soft/40' : '' },
    { label: 'Con envíos PT', value: conEnvios, filtro: 'con_envios' as const, color: conEnvios > 0 ? 'bg-info-soft/40' : '' },
  ]

  return (
    <div className="sgc-kpis sgc-kpis-six">
      {cards.map(({ label, value, filtro, color }) => {
        const href =
          filtro === 'todos'
            ? `/dashboard/rondas/${rondaId}/participantes`
            : `/dashboard/rondas/${rondaId}/participantes?filtro=${filtro}`
        return (
          <Link
            key={label}
            href={href}
            className={`sgc-kpi hover:no-underline ${
              color || ''
            }`}
          >
            <div className="sgc-kpi-label">{label}</div>
            <div className="sgc-kpi-value numeric">
              {value}
            </div>
          </Link>
        )
      })}
    </div>
  )
}

/* ─── Participante Row ───────────────────────────────────────────────── */

function ParticipanteRow({
  p,
  canEdit,
  rondaCodigo,
  rondaId,
}: {
  p: ParticipanteRondaResumen
  canEdit: boolean
  rondaCodigo: string
  rondaId: string
}) {
  const correoMarcador = !p.email.includes('@')
  const nombreVisible = correoMarcador ? (p.participant_code ?? 'este cupo') : p.email
  const enlace =
    p.slot_token != null
      ? buildAbsoluteAppUrl(`/ronda/${rondaCodigo}?token=${p.slot_token}`)
      : null

  return (
    <tr className="border-b border-[var(--border-soft)] last:border-0">
      {/* Col 1: Participante */}
      <td className="px-5 py-4 align-top">
        <div className="numeric text-sm font-semibold text-[var(--foreground)]">
          {p.participant_code ?? 'Código pendiente'}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {perfilBadge(p)}
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
            p.estado === 'reclamado'
              ? 'bg-success-soft text-success-strong'
              : 'bg-warning-soft text-warning-strong'
          }`}>
            {p.estado === 'reclamado' ? 'Reclamado' : 'Pendiente'}
          </span>
        </div>
      </td>

      {/* Col 2: Correo */}
      <td className="py-3 pr-4 text-sm align-top">
        {canEdit && p.estado === 'pendiente' ? (
          <form action={updateParticipanteEmailAction} className="flex flex-col gap-1.5">
            <input type="hidden" name="ronda_id" value={rondaId} />
            <input type="hidden" name="participante_id" value={p.ronda_participante_id} />
            <label
              htmlFor={`correo-${p.ronda_participante_id}`}
              className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]"
            >
              Correo {correoMarcador && '(sin asignar)'}
            </label>
            <input
              id={`correo-${p.ronda_participante_id}`}
              type="email"
              name="email"
              required
              defaultValue={correoMarcador ? '' : p.email}
              placeholder="correo@laboratorio.com"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-0"
            />
            <SubmitButton
              pendingLabel="Guardando…"
              className="inline-flex min-h-[44px] w-fit items-center gap-1 rounded-lg border border-[var(--pt-primary)] bg-[var(--pt-primary-subtle)] px-3 py-1 text-xs font-semibold text-[var(--foreground)] transition hover:bg-[var(--pt-primary)] hover:text-black">
              Guardar correo
            </SubmitButton>
          </form>
        ) : (
          <div className="text-sm text-[var(--foreground)]">
            {correoMarcador ? <span className="text-[var(--foreground-muted)]">Sin correo asignado</span> : p.email}
          </div>
        )}
      </td>

      {/* Col 3: Enlace */}
      <td className="py-3 pr-4 text-sm align-top">
        <div className="flex flex-col gap-2">
          {p.estado === 'pendiente' && enlace ? (
            <div className="w-fit max-w-full overflow-hidden">
              <CopyInvitationLinkButton url={enlace} />
            </div>
          ) : p.estado === 'reclamado' ? (
            <span className="rounded-full bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success-strong">
              Reclamado
            </span>
          ) : (
            <span className="text-xs text-[var(--foreground-muted)]">—</span>
          )}
        </div>
      </td>

      {/* Col 4: Ficha */}
      <td className="py-3 pr-4 text-sm">
        {fichaEstadoBadge(p, rondaId)}
      </td>

      {/* Col 5: Envíos PT */}
      <td className="py-3 pr-4 text-sm">
        {p.envios_pt_count > 0 ? (
          <span className="rounded-full bg-info-soft px-2.5 py-0.5 text-xs font-semibold text-info-strong">
            {p.envios_pt_count} envío{p.envios_pt_count !== 1 ? 's' : ''}
          </span>
        ) : (
          <span className="rounded-full bg-[var(--surface-muted)] px-2.5 py-0.5 text-xs font-medium text-[var(--foreground-muted)]">
            Sin envíos
          </span>
        )}
      </td>

      {/* Col 6: Acciones */}
      <td className="py-4 pr-4 align-top">
        <div className="flex items-center justify-end gap-2">
          <ActionsMenu>
            <Link
              href={`/dashboard/rondas/${rondaId}/participantes/${p.ronda_participante_id}/ficha#datos-participante`}
              className="menu-item"
            >
              Editar datos del participante
            </Link>
            <Link href={`/dashboard/rondas/${rondaId}/participantes/${p.ronda_participante_id}/ficha`} className="menu-item">
              Editar ficha completa
            </Link>
            <Link href={`/dashboard/rondas/${rondaId}/participantes/${p.ronda_participante_id}/datos`} className="menu-item">
              Editar resultados PT
            </Link>
            {canEdit && (
              <form action={regenerateSlotAction}>
                <input type="hidden" name="ronda_id" value={rondaId} />
                <input type="hidden" name="participante_id" value={p.ronda_participante_id} />
                <ConfirmSubmitButton
                  className="menu-item"
                  title="Regenerar enlace de invitación"
                  message={`El enlace actual de ${nombreVisible} dejará de funcionar. Si el cupo ya estaba reclamado, el laboratorio pierde el acceso hasta que use el enlace nuevo. ¿Continuar?`}
                  confirmLabel="Regenerar"
                >
                  Regenerar enlace de invitación
                </ConfirmSubmitButton>
              </form>
            )}
          </ActionsMenu>
          {canEdit && (
            <form action={removeParticipanteAction}>
              <input type="hidden" name="ronda_id" value={rondaId} />
              <input type="hidden" name="participante_id" value={p.ronda_participante_id} />
              <ConfirmSubmitButton
                title="Eliminar de la ronda"
                message={`¿Eliminar a ${nombreVisible} de esta ronda? Se pierden su ficha y sus resultados en la ronda.`}
                confirmLabel="Eliminar"
                aria-label={`Eliminar a ${nombreVisible} de la ronda`}
                className="inline-flex min-h-[44px] items-center rounded-lg px-3 text-xs font-semibold text-danger-strong transition hover:bg-danger-soft hover:text-danger-strong"
              >
                Eliminar
              </ConfirmSubmitButton>
            </form>
          )}
        </div>
      </td>
    </tr>
  )
}

/* ─── Search Form ────────────────────────────────────────────────────── */

function SearchForm({
  rondaId,
  currentEmail,
}: {
  rondaId: string
  currentEmail?: string
}) {
  return (
    <form action={lookupUserAction} className="flex gap-2">
      <input type="hidden" name="ronda_id" value={rondaId} />
      <input
        type="email"
        name="email"
        required
        defaultValue={currentEmail ?? ''}
        placeholder="correo@laboratorio.com"
        className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--foreground)] outline-none ring-0"
      />
      <SubmitButton className="btn-outline">
        Buscar
      </SubmitButton>
    </form>
  )
}

function FoundUserCard({
  rondaId,
  foundId,
  foundEmail,
  foundName,
  canInvite,
}: {
  rondaId: string
  foundId: string
  foundEmail: string
  foundName: string
  canInvite: boolean
}) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-success-border bg-success-soft p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
      <div>
        <div className="font-semibold text-[var(--foreground)]">{foundName}</div>
        <div className="text-[var(--foreground-muted)]">{foundEmail}</div>
        <div className="numeric mt-0.5 text-xs text-[var(--foreground-muted)]">{foundId}</div>
      </div>
      {canInvite ? (
        <form action={inviteParticipanteAction}>
          <input type="hidden" name="ronda_id" value={rondaId} />
          <input type="hidden" name="workos_user_id" value={foundId} />
          <input type="hidden" name="email" value={foundEmail} />
          <SubmitButton className="btn-primary">
            Agregar a la ronda
          </SubmitButton>
        </form>
      ) : (
        <span className="text-xs text-[var(--foreground-muted)]">Ronda cerrada — no se admiten cambios.</span>
      )}
    </div>
  )
}

/* ─── Page ────────────────────────────────────────────────────────────── */

export default async function ParticipantesPage({ params, searchParams }: PageProps) {
  const auth = await requireAuth()
  if (!auth.user) redirect('/login')
  if (!isAdmin(auth)) redirect('/denied?reason=role')

  const { id: rondaId } = await params
  const ronda = await getRonda(rondaId)
  if (!ronda) notFound()

  const ptItems = await listPTItems(rondaId)

  // Single consolidated query — no more dual listParticipantes + listFichaResumenesByRonda
  const participantes = await listParticipantesRondaResumen(rondaId)

  const sp = searchParams ? await searchParams : {}
  const success = getParam(sp.success)
  const error = getParam(sp.error)
  const busquedaEmail = getParam(sp.busqueda_email)
  const notFound_ = getParam(sp.not_found) === '1'
  const foundId = getParam(sp.found_id)
  const foundEmail = getParam(sp.found_email)
  const foundName = getParam(sp.found_name)

  const validFiltros: FiltroParticipante[] = [
    'todos',
    'enlace_pendiente',
    'ficha_pendiente',
    'ficha_enviada',
    'con_envios',
    'sin_envios',
  ]
  const rawFiltro = getParam(sp.filtro) ?? 'todos'
  const filtroActivo: FiltroParticipante = validFiltros.includes(rawFiltro as FiltroParticipante)
    ? (rawFiltro as FiltroParticipante)
    : 'todos'
  const participantesFiltrados = filtrarParticipantes(participantes, filtroActivo)

  const canEdit = ronda.estado !== 'cerrada'

  // Metrics (computed from full list, not filtered)
  const totalCupos = participantes.length
  const enlacesPendientes = participantes.filter((p) => p.estado === 'pendiente').length
  const cuposReclamados = participantes.filter((p) => p.estado === 'reclamado').length
  const fichasPendientes = participantes.filter(
    (p) => p.estado === 'reclamado' && p.ficha_estado !== 'enviado'
  ).length
  const fichasEnviadas = participantes.filter((p) => p.ficha_estado === 'enviado').length
  const conEnvios = participantes.filter((p) => p.envios_pt_count > 0).length

  const referencias = participantes.filter((p) => p.participant_profile === 'member_special')

  // Filter bar items
  const filtros: FiltroItem[] = [
    { valor: 'todos', label: 'Todos', count: totalCupos },
    { valor: 'enlace_pendiente', label: 'Enlace pendiente', count: enlacesPendientes },
    { valor: 'ficha_pendiente', label: 'Ficha pendiente', count: fichasPendientes },
    { valor: 'ficha_enviada', label: 'Ficha enviada', count: fichasEnviadas },
    { valor: 'con_envios', label: 'Con envíos PT', count: conEnvios },
  ]

  return (
    <div className="min-h-screen bg-[var(--background)] px-6 py-8">
      <div className="mx-auto flex max-w-7xl flex-col gap-6">
        {/* Context Navigation */}
        <RondaContextNav rondaId={rondaId} rondaCodigo={ronda.codigo} ptConfigurado={ptItems.length > 0} />

        <RondaPageHeader
          ronda={ronda}
          section="Participantes"
          description={`${participantes.length} cupo${participantes.length !== 1 ? 's' : ''} asignado${participantes.length !== 1 ? 's' : ''} en la ronda.`}
        />

        <Alert tone="success" message={success} />
        <Alert tone="error" message={error} />

        {/* Resumen metrics strip */}
        <ResumenStrip
          totalCupos={totalCupos}
          enlacesPendientes={enlacesPendientes}
          cuposReclamados={cuposReclamados}
          fichasPendientes={fichasPendientes}
          fichasEnviadas={fichasEnviadas}
          conEnvios={conEnvios}
          rondaId={rondaId}
        />

        {/* Filter bar */}
        <FiltroBar filtros={filtros} filtroActivo={filtroActivo} rondaId={rondaId} />

        {/* Participants table */}
        <section className="card overflow-hidden">
          <div className="sgc-panel-head">
            <div>
              <h2>Cupos asignados</h2>
              <p>
                {filtroActivo !== 'todos'
                  ? `Mostrando ${participantesFiltrados.length} de ${totalCupos} (filtro: ${filtros.find((f) => f.valor === filtroActivo)?.label ?? filtroActivo})`
                  : `Estado de cupos, fichas y envíos PT por laboratorio.`}
              </p>
            </div>
            <div className="sgc-badge">
              {participantesFiltrados.length}
            </div>
          </div>

          {participantesFiltrados.length === 0 ? (
            <div className="m-6 rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface-muted)] p-8 text-center text-sm text-[var(--foreground-muted)]">
              {filtroActivo !== 'todos'
                ? 'No hay participantes que coincidan con este filtro.'
                : 'No hay participantes asignados. Use la sección de abajo para agregar laboratorios.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[65rem] table-fixed">
                <colgroup>
                  <col className="w-[10rem]" />
                  <col className="w-[15rem]" />
                  <col className="w-[10rem]" />
                  <col className="w-[8rem]" />
                  <col className="w-[7rem]" />
                  <col className="w-[15rem]" />
                </colgroup>
                <thead>
                  <tr className="border-b-2 border-[var(--pt-primary)]">
                    <th className="pb-3 pr-4 text-left text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                      Participante
                    </th>
                    <th className="pb-3 pr-4 text-left text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                      Correo
                    </th>
                    <th className="pb-3 pr-4 text-left text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                      Enlace
                    </th>
                    <th className="pb-3 pr-4 text-left text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                      Ficha
                    </th>
                    <th className="pb-3 pr-4 text-left text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                      Envíos PT
                    </th>
                    <th className="pb-3 text-right text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                      Acciones
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {participantesFiltrados.map((p) => (
                    <ParticipanteRow
                      key={p.ronda_participante_id}
                      p={p}
                      canEdit={canEdit}
                      rondaCodigo={ronda.codigo}
                      rondaId={rondaId}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Collapsible add participant section */}
        {canEdit && (
          <details open={participantes.length === 0} className="card overflow-hidden p-0">
            <summary className="cursor-pointer select-none px-6 py-4 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--surface-muted)]">
              ＋ Agregar participante
            </summary>
            <div className="grid gap-4 border-t border-[var(--border-soft)] p-6">
              {referencias.length === 0 && (
                <form action={addReferenceSlotAction}>
                  <input type="hidden" name="ronda_id" value={rondaId} />
                  <SubmitButton className="btn-outline">
                    Agregar cupo de referencia
                  </SubmitButton>
                </form>
              )}

              {referencias.length > 0 && (
                <div className="rounded-xl border border-info-border bg-info-soft px-4 py-3 text-sm text-info-strong">
                  Esta ronda ya tiene referencia configurada.
                </div>
              )}

              <SearchForm rondaId={rondaId} currentEmail={busquedaEmail} />

              {busquedaEmail && notFound_ && (
                <div className="flex flex-col gap-3 rounded-xl border border-warning-border bg-warning-soft p-4">
                  <p className="text-sm text-warning-strong">
                    No se encontró ningún usuario con el correo <strong>{busquedaEmail}</strong> en
                    WorkOS. Puede crearlo e invitarlo directamente:
                  </p>
                  <form action={createAndInviteAction} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
                    <input type="hidden" name="ronda_id" value={rondaId} />
                    <input type="hidden" name="email" value={busquedaEmail} />
                    <input
                      type="text"
                      name="first_name"
                      placeholder="Nombre (opcional)"
                      className="rounded-lg border border-warning-border bg-[var(--surface)] px-3 py-2 text-sm text-[var(--foreground)] outline-none ring-0"
                    />
                    <input
                      type="text"
                      name="last_name"
                      placeholder="Apellido (opcional)"
                      className="rounded-lg border border-warning-border bg-[var(--surface)] px-3 py-2 text-sm text-[var(--foreground)] outline-none ring-0"
                    />
                    <SubmitButton className="btn-primary">
                      Crear e invitar
                    </SubmitButton>
                  </form>
                </div>
              )}

              {foundId && foundEmail && (
                <FoundUserCard
                  rondaId={rondaId}
                  foundId={foundId}
                  foundEmail={foundEmail}
                  foundName={foundName ?? foundEmail}
                  canInvite={canEdit}
                />
              )}
            </div>
          </details>
        )}

        {!canEdit && (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3 text-sm text-[var(--foreground-muted)]">
            La ronda está cerrada. La lista de participantes es de solo lectura.
          </div>
        )}
      </div>
    </div>
  )
}
