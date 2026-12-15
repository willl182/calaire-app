import { notFound, redirect } from 'next/navigation'

import { requireAuth, isAdmin } from '@/server/auth'
import {
  getRonda,
  listPTItems,
  listParticipantesPT,
  type RondaPTItem,
  type RondaParticipantePT,
} from '@/server/rondas'
import { RondaContextNav } from '../RondaContextNav'
import { Alert } from '@/components/ui/Alert'
import { RondaPageHeader } from '../RondaPageHeader'
import {
  updateParticipantePTAction,
  updatePTItemAction,
  deletePTItemAction,
} from './actions'
import { PTLevelsBulkForm } from './PTLevelsBulkForm'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { ConfirmSubmitButton } from '@/components/ui/ConfirmSubmitButton'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Configuración PT' }

type PageProps = {
  params: Promise<{ id: string }>
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}

function getParam(v: string | string[] | undefined) {
  return Array.isArray(v) ? v[0] : v
}


function PTItemRow({ item, canEdit }: { item: RondaPTItem; canEdit: boolean }) {
  if (canEdit) {
    return (
      <tr className="border-b border-[var(--border-soft)] last:border-0">
        <td className="py-3 pr-4 text-sm font-medium text-[var(--foreground)]">
          {item.contaminante}
        </td>
        <td className="py-3 pr-4">
          <form id={`pt-item-${item.id}`} action={updatePTItemAction} className="contents">
            <input type="hidden" name="ronda_id" value={item.ronda_id} />
            <input type="hidden" name="item_id" value={item.id} />
            <input
              type="text"
              name="run_code"
              defaultValue={item.run_code}
              required
              className="w-28 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--foreground)] outline-none transition focus:border-[var(--pt-primary)]"
            />
          </form>
        </td>
        <td className="py-3 pr-4">
          <input
            form={`pt-item-${item.id}`}
            type="text"
            name="level_label"
            defaultValue={item.level_label}
            required
            className="w-32 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--foreground)] outline-none transition focus:border-[var(--pt-primary)]"
          />
        </td>
        <td className="py-3 pr-4">
          <input
            form={`pt-item-${item.id}`}
            type="text"
            name="pt_app_level"
            defaultValue={item.pt_app_level ?? ''}
            placeholder="180-nmol/mol"
            aria-label={`Etiqueta pt_app de ${item.contaminante} nivel ${item.level_label}`}
            className="w-36 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--foreground)] outline-none transition focus:border-[var(--pt-primary)]"
          />
        </td>
        <td className="py-3 text-right">
          <div className="flex justify-end gap-2">
            <SubmitButton
              
              form={`pt-item-${item.id}`}
              className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] transition hover:border-[var(--pt-primary)] hover:bg-[var(--pt-primary-subtle)]">
              Guardar
            </SubmitButton>
            <form action={deletePTItemAction} className="inline">
              <input type="hidden" name="ronda_id" value={item.ronda_id} />
              <input type="hidden" name="item_id" value={item.id} />
              <ConfirmSubmitButton
                title="Eliminar nivel PT"
                message={`¿Eliminar el nivel ${item.level_label || item.run_code} de ${item.contaminante}? Se borran también los datos que los participantes hayan capturado para este nivel.`}
                confirmLabel="Eliminar"
                className="rounded-lg border border-danger-border px-2.5 py-1.5 text-xs font-medium text-danger-strong transition hover:border-danger hover:bg-danger-soft hover:text-danger-strong">
                Eliminar
              </ConfirmSubmitButton>
            </form>
          </div>
        </td>
      </tr>
    )
  }

  return (
    <tr className="border-b border-[var(--border-soft)] last:border-0">
      <td className="py-3 pr-4 text-sm text-[var(--foreground)]">{item.contaminante}</td>
      <td className="py-3 pr-4 text-sm text-[var(--foreground)]">{item.run_code}</td>
      <td className="py-3 pr-4 text-sm text-[var(--foreground)]">{item.level_label}</td>
      <td className="py-3 pr-4 text-sm text-[var(--foreground)]">{item.pt_app_level ?? '—'}</td>
      <td className="py-3 text-right text-xs text-[var(--foreground-muted)]">Solo lectura</td>
    </tr>
  )
}

function ParticipantePTRow({ participante, canEdit }: { participante: RondaParticipantePT; canEdit: boolean }) {
  return (
    <tr className="border-b border-[var(--border-soft)] last:border-0">
      <td className="py-3 pr-4 text-sm text-[var(--foreground)]">{participante.email}</td>
      <td className="py-3 pr-4">
        {canEdit ? (
          <form action={updateParticipantePTAction} className="flex flex-wrap gap-2">
            <input type="hidden" name="ronda_id" value={participante.ronda_id} />
            <input type="hidden" name="participante_id" value={participante.id} />
            <label className="grid gap-1">
              <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                Código
              </span>
              <input
                type="text"
                name="participant_code"
                defaultValue={participante.participant_code ?? ''}
                placeholder="Auto"
                className="w-28 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--foreground)]"
              />
            </label>
            <label className="grid gap-1">
              <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                Réplica
              </span>
              <input
                type="number"
                name="replicate_code"
                defaultValue={participante.replicate_code ?? ''}
                placeholder="Sin asignar"
                title="Asignado automáticamente al crear el cupo (referencia = 1, participantes 2, 3, …). Puede editarse."
                min="1"
                className="w-20 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--foreground)]"
              />
            </label>
            <SubmitButton className="btn-primary text-xs px-3 py-1">
              Guardar
            </SubmitButton>
          </form>
        ) : (
          <span className="text-sm text-[var(--foreground-muted)]">
            {participante.participant_code ?? '-'} / {participante.replicate_code ?? '-'}
          </span>
        )}
      </td>
      <td className="py-3 text-xs text-[var(--foreground-muted)]">
        {participante.claimed_at
          ? new Date(participante.claimed_at).toLocaleDateString('es-CO')
          : participante.workos_user_id.startsWith('pendiente:')
            ? 'No reclamado'
            : new Date(participante.invitado_at).toLocaleDateString('es-CO')}
      </td>
    </tr>
  )
}

export default async function ConfiguracionPTPage({ params, searchParams }: PageProps) {
  const auth = await requireAuth()
  if (!auth.user) redirect('/login')
  if (!isAdmin(auth)) redirect('/denied?reason=role')

  const { id: rondaId } = await params
  const ronda = await getRonda(rondaId)
  if (!ronda) notFound()

  const ptItems = await listPTItems(rondaId)
  const participantesPT = await listParticipantesPT(rondaId)

  const sp = searchParams ? await searchParams : {}
  const success = getParam(sp.success)
  const error = getParam(sp.error)

  const canEdit = ronda.estado !== 'cerrada'
  const contaminantesConfigurados = new Set(ptItems.map((item) => item.contaminante)).size
  const participantesConfigurados = participantesPT.filter((participante) => participante.participant_code || participante.replicate_code).length
  const nivelesPTPorContaminante = new Map<string, number>()
  for (const item of ptItems) nivelesPTPorContaminante.set(item.contaminante, (nivelesPTPorContaminante.get(item.contaminante) ?? 0) + 1)
  const descuadresNiveles = (ronda.contaminantes ?? [])
    .map((c) => ({ contaminante: c.contaminante, niveles: c.niveles, nivelesPT: nivelesPTPorContaminante.get(c.contaminante) ?? 0 }))
    .filter((c) => c.nivelesPT !== c.niveles)
  const avisoNiveles = descuadresNiveles.length > 0
    ? `Niveles PT incompletos: ${descuadresNiveles.map((c) => `${c.contaminante} ${c.nivelesPT} de ${c.niveles}`).join(', ')}. La ronda no podrá activarse hasta que coincidan.`
    : undefined

  return (
    <div className="min-h-screen bg-[var(--background)] px-6 py-8">
      <div className="mx-auto flex max-w-7xl flex-col gap-6">
        {/* Context Navigation */}
        <RondaContextNav rondaId={rondaId} rondaCodigo={ronda.codigo} ptConfigurado={ptItems.length > 0} />

        <RondaPageHeader
          ronda={ronda}
          section="Configuración PT"
          description="Configure los parámetros PT para generar el CSV compatible con pt_app."
        />

        <Alert tone="success" message={success} />
        <Alert tone="error" message={error} />
        {ronda.estado === 'borrador' && <Alert tone="error" message={avisoNiveles} />}

        <section className="sgc-kpis">
          <div className="sgc-kpi">
            <div className="sgc-kpi-label">Contaminantes</div>
            <div className="sgc-kpi-value numeric">{contaminantesConfigurados}</div>
          </div>
          <div className="sgc-kpi">
            <div className="sgc-kpi-label">Niveles PT</div>
            <div className="sgc-kpi-value numeric">{ptItems.length}</div>
          </div>
          <div className="sgc-kpi">
            <div className="sgc-kpi-label">Participantes</div>
            <div className="sgc-kpi-value numeric">{participantesPT.length}</div>
          </div>
          <div className="sgc-kpi">
            <div className="sgc-kpi-label">Códigos PT</div>
            <div className="sgc-kpi-value numeric">
              {participantesConfigurados}
              <span className="text-xl font-normal text-[var(--foreground-muted)]"> / {participantesPT.length}</span>
            </div>
          </div>
        </section>

        <div className="grid gap-6">
          <section className="card p-6">
            <div className="mb-4">
              <h2 className="text-lg font-semibold text-[var(--foreground)]">Configurar niveles PT</h2>
              <p className="text-sm text-[var(--foreground-muted)]">
                Cargue varios niveles para un contaminante. El grupo de muestra se usa internamente como A.
              </p>
            </div>

            {canEdit && (
              <PTLevelsBulkForm
                rondaId={rondaId}
                contaminantes={(ronda.contaminantes ?? []).map((c) => c.contaminante)}
              />
            )}

            {ptItems.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface-muted)] p-6 text-center text-sm text-[var(--foreground-muted)]">
                No hay niveles PT definidos.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[24rem]">
                  <thead>
                    <tr className="border-b-2 border-[var(--pt-primary)]">
                      <th className="pb-3 pr-4 text-left text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                        Contaminante
                      </th>
                      <th className="pb-3 pr-4 text-left text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                        Run
                      </th>
                      <th className="pb-3 pr-4 text-left text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                        Level
                      </th>
                      <th
                        title="Solo administrador. Etiqueta del nivel en pt_app (p. ej. 180-nmol/mol); se usa en el CSV para pt_app. El participante solo ve Level."
                        className="pb-3 pr-4 text-left text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]"
                      >
                        Etiqueta pt_app
                      </th>
                      <th className="pb-3 text-right text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                        Acción
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {ptItems.map((item) => (
                      <PTItemRow key={item.id} item={item} canEdit={canEdit} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

        </div>

        <section className="card p-6">
          <div className="mb-4">
            <h2 className="text-lg font-semibold text-[var(--foreground)]">Códigos de participantes PT</h2>
            <p className="text-sm text-[var(--foreground-muted)]">
              El código analítico (participant_id) se genera automáticamente. Use esta edición solo como respaldo administrativo; la réplica completa la exportación CSV.
            </p>
          </div>

          {participantesPT.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface-muted)] p-6 text-center text-sm text-[var(--foreground-muted)]">
              No hay participantes asignados a esta ronda.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[32rem]">
                <thead>
                  <tr className="border-b-2 border-[var(--pt-primary)]">
                    <th className="pb-3 pr-4 text-left text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                      Participante / correo
                    </th>
                    <th className="pb-3 pr-4 text-left text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                      Código / Réplica
                    </th>
                    <th className="pb-3 text-left text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                      Reclamado
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {participantesPT.map((participante) => (
                    <ParticipantePTRow key={participante.id} participante={participante} canEdit={canEdit} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {!canEdit && (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3 text-sm text-[var(--foreground-muted)]">
            La ronda está cerrada. La configuración PT es de solo lectura.
          </div>
        )}
      </div>
    </div>
  )
}
