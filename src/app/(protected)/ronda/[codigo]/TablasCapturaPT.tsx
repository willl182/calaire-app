'use client'

// Tablas de captura PT por contaminante y barra de envío final ("Faltan N"),
// compartidas por FormularioRonda y FormularioReferencia.
import { Fragment } from 'react'
import { DecimalInput } from '@/components/DecimalInput'
import { Icon, type IconName } from '@/components/ui/Icon'
import { statsWarnings } from '@/lib/decimal'
import type { RondaPTSampleGroup } from '@/server/rondas'
import { isCellComplete, toCellKey, validarCelda, type CellData, type SaveStatus } from './formulario-pt'
import type { FormularioPT } from './useFormularioPT'

const FIELDS = [
  { key: 'd1', label: 'dato 1', wide: true, optional: false },
  { key: 'd2', label: 'dato 2', wide: true, optional: true },
  { key: 'd3', label: 'dato 3', wide: true, optional: true },
  { key: 'meanValue', label: 'promedio', wide: true, optional: false },
  { key: 'sdValue', label: 'desviación estándar', wide: true, optional: false },
  { key: 'ux', label: 'incertidumbre estándar', wide: false, optional: false },
  { key: 'k', label: 'factor de cobertura k', wide: false, optional: false },
  { key: 'uxExp', label: 'incertidumbre expandida', wide: false, optional: false },
] as const satisfies ReadonlyArray<{ key: keyof CellData; label: string; wide?: boolean; optional?: boolean }>

function StatusIcon({ status, invalid }: { status: SaveStatus; invalid: boolean }) {
  if (status === 'error') return <CellStatus icon="alerta" tone="text-danger-strong" label="Error de guardado" />
  if (status === 'saving') return <span className="text-xs text-muted">Guardando…</span>
  if (invalid) return <CellStatus icon="alerta" tone="text-danger-strong" label="Error de validación" />
  if (status === 'saved') return <CellStatus icon="check" tone="text-success-strong" label="Guardada" />
  return <CellStatus icon="reloj" tone="text-warning-strong" label="Pendiente" />
}

function CellStatus({ icon, tone, label }: { icon: IconName; tone: string; label: string }) {
  return (
    <span className={tone}>
      <Icon name={icon} />
      <span className="sr-only">{label}</span>
    </span>
  )
}

export function TablasCapturaPT({ form, sampleGroups }: { form: FormularioPT; sampleGroups: RondaPTSampleGroup[] }) {
  const {
    itemsByContaminante,
    cells,
    saveErrors,
    saveStatus,
    soloLectura,
    edicionBloqueada,
    submitting,
    clearing,
    importStatus,
    importMessage,
    formMessage,
    kMode,
    canSubmit,
    pendingCells,
    updateCell,
    focusPendingCell,
    handleSubmit,
  } = form

  const saveErrorCount = Object.keys(saveErrors).length
  let progressMessage = soloLectura ? '' : `Celdas pendientes: ${pendingCells.length}.`
  if (saveErrorCount > 0) progressMessage += ` Celdas con error de guardado: ${saveErrorCount}.`
  if (canSubmit) progressMessage = 'Todas las celdas están completas y guardadas.'
  if (submitting) progressMessage = 'Enviando el informe final PT.'
  if (clearing) progressMessage = 'Limpiando datos.'
  if (importStatus === 'saving') progressMessage = 'Cargando datos del CSV.'

  return (
    <>
      <div role="status" className="sr-only" aria-atomic={false}>
        <span>{progressMessage}</span>
        <span>{formMessage ?? importMessage}</span>
      </div>
      {itemsByContaminante.map(({ contaminante, items }) => {
        const contaminanteComplete =
          items.length > 0 &&
          sampleGroups.length > 0 &&
          items.every((item) =>
            sampleGroups.every((group) =>
              isCellComplete(cells[toCellKey(item.id, group.id)])
            )
          )

        return (
          <section key={contaminante} className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
              <div>
                <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-[var(--foreground)]">
                  {contaminante}
                </h2>
                <p className="mt-0.5 text-xs text-[var(--foreground-muted)]">
                  {items.length * sampleGroups.length} {items.length * sampleGroups.length === 1 ? 'combinación' : 'combinaciones'}
                </p>
              </div>
              {contaminanteComplete ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-3 py-1 text-xs font-semibold text-success-strong">
                  <Icon name="check" /> Completo
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-3 py-1 text-xs font-semibold text-warning-strong">
                  Pendiente
                </span>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[var(--border)] bg-[var(--surface-muted)] text-left text-xs text-[var(--foreground-muted)]">
                    <th className="px-4 py-2 font-semibold">Corrida</th>
                    {sampleGroups.length > 1 && <th className="px-4 py-2 font-semibold">Grupo</th>}
                    <th className="px-4 py-2 font-semibold">Dato 1</th>
                    <th className="px-4 py-2 font-semibold">Dato 2</th>
                    <th className="px-4 py-2 font-semibold">Dato 3</th>
                    <th className="px-4 py-2 font-semibold">Promedio</th>
                    <th className="px-4 py-2 font-semibold">Desv. Est.</th>
                    <th className="min-w-36 px-4 py-2 font-semibold">Incertidumbre estándar u(x)</th>
                    <th className="min-w-32 px-4 py-2 font-semibold">Factor de cobertura k</th>
                    <th className="min-w-28 px-4 py-2 font-semibold">Incertidumbre expandida U(X)</th>
                    <th className="px-4 py-2 font-semibold text-center">OK</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-soft)]">
                  {items.flatMap((item) =>
                    sampleGroups.map((group) => {
                      const key = toCellKey(item.id, group.id)
                      const data = cells[key]
                      const issues = validarCelda(data)
                      const fieldErrors = issues.filter((issue) => !issue.faltante)
                      const saveError = saveErrors[key]
                      const status = saveStatus[key] ?? 'idle'
                      const saved = issues.length === 0 && status === 'saved'
                      const warnings = fieldErrors.length > 0 ? [] : statsWarnings(data)
                      const msgId = `msg-${item.id}-${group.id}`
                      const colCount = sampleGroups.length > 1 ? 11 : 10
                      const cellLabel = `${contaminante} nivel ${item.level_label || item.run_code}${sampleGroups.length > 1 ? ` grupo ${group.sample_group}` : ''}`

                      return (
                        <Fragment key={key}>
                          <tr
                            className={`transition-colors hover:bg-[var(--surface-muted)]/40 ${
                              saved ? 'bg-success-soft/20' : ''
                            } ${saveError || fieldErrors.length > 0 ? 'bg-danger-soft/20' : ''}`}
                          >
                            <td className="px-4 py-2 font-mono text-xs text-[var(--foreground)]">{item.run_code}</td>
                            {sampleGroups.length > 1 && (
                              <td className="px-4 py-2 text-[var(--foreground-muted)]">{group.sample_group}</td>
                            )}
                            {FIELDS.map(({ key: field, label, wide = false, optional = false }) => {
                              const error = fieldErrors.some((issue) => issue.campo === field)
                              const describeStats = warnings.length > 0 && (field === 'meanValue' || field === 'sdValue')
                              return (
                                <td key={field} className="px-2 py-2">
                                  <DecimalInput
                                    id={`${msgId}-${field}`}
                                    aria-label={`${cellLabel} ${label}`}
                                    aria-describedby={error ? `${msgId}-error-${field}` : describeStats ? `${msgId}-stats` : undefined}
                                    aria-invalid={error || undefined}
                                    aria-required={!optional || undefined}
                                    placeholder={optional ? 'NA' : undefined}
                                    value={data[field]}
                                    disabled={edicionBloqueada || (field === 'k' && kMode === 'grupal')}
                                    onValueChange={(v) => updateCell(key, { [field]: v })}
                                    className={`${wide ? 'w-28' : 'w-20'} rounded border px-2 py-1 text-sm outline-none numeric disabled:bg-[var(--surface-muted)] disabled:text-[var(--foreground-muted)] ${error ? 'border-danger-border bg-danger-soft/40' : 'border-[var(--border)]'}`}
                                  />
                                </td>
                              )
                            })}
                            <td className="px-4 py-2 text-center" aria-describedby={saveError ? `${msgId}-save` : undefined}>
                              <StatusIcon status={status === 'saved' && !saved ? 'idle' : status} invalid={fieldErrors.length > 0} />
                            </td>
                          </tr>
                          {(saveError || fieldErrors.length > 0 || warnings.length > 0) && (
                            <tr>
                              <td colSpan={colCount} className="px-4 pb-2 pt-0 text-xs">
                                {saveError && <p id={`${msgId}-save`} className="text-danger-strong"><Icon name="alerta" /> {saveError}</p>}
                                {fieldErrors.map(({ campo, mensaje }) => (
                                  <p key={campo} id={`${msgId}-error-${campo}`} className="text-danger-strong"><Icon name="alerta" /> {mensaje}</p>
                                ))}
                                {warnings.length > 0 && (
                                  <div id={`${msgId}-stats`}>
                                    {warnings.map((w) => (
                                      <p key={w} className="text-warning-strong"><Icon name="alerta" /> {w} Revise el valor escrito.</p>
                                    ))}
                                  </div>
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )
      })}

      {!soloLectura && (
        <section className="card flex flex-wrap items-center justify-between gap-4 p-6">
          <div className="min-w-0 flex-1 text-sm text-[var(--foreground-muted)]">
            {(canSubmit || submitting) ? (
              <p>{submitting ? 'Todas las combinaciones PT están guardadas.' : 'Todas las combinaciones PT están completas y guardadas. Puedes enviar el informe final.'}</p>
            ) : (
              <>
                <p>Faltan {pendingCells.length} celdas por completar o guardar{pendingCells.length > 0 ? ':' : '.'}</p>
                {pendingCells.length > 0 && (
                  <ul className="mt-2 flex flex-wrap gap-2" aria-label="Celdas pendientes">
                    {pendingCells.map(({ item, group, key }) => (
                      <li key={key}>
                        <button
                          type="button"
                          onClick={() => focusPendingCell(item.id, group.id, cells[key])}
                          className="min-h-[44px] min-w-[44px] rounded border border-warning-border bg-warning-soft px-2 py-0.5 text-xs text-warning-strong hover:bg-warning-border/50"
                        >
                          {item.contaminante} nivel {item.level_label || item.run_code}
                          {sampleGroups.length > 1 ? ` · ${group.sample_group}` : ''}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
          <button type="button" onClick={() => void handleSubmit()} className="btn-primary" disabled={!canSubmit} aria-busy={submitting}>
            {submitting ? 'Enviando…' : 'Enviar informe final PT'}
          </button>
        </section>
      )}
    </>
  )
}
