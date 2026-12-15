'use client'

import { useState } from 'react'
import { LogoUnal } from '@/components/LogoUnal'
import { DecimalInput } from '@/components/DecimalInput'
import type { EnvioPT, Ronda, RondaPTItem, RondaPTSampleGroup } from '@/server/rondas'
import {
  adminGuardarResultadosCsvAction,
  adminLimpiarEnviosReferenciaAction,
} from '@/app/(protected)/dashboard/rondas/[id]/participantes/[pid]/datos/actions'
import type { AdminPTTarget } from './formulario-pt'
import { guardarReferenciaCsvAction, limpiarEnviosReferenciaAction } from './actions'
import { TablasCapturaPT } from './TablasCapturaPT'
import { useFormularioPT } from './useFormularioPT'
import { FileInput } from '@/components/ui/FileInput'
import { EstadoBadge } from '@/components/ui/EstadoBadge'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'

export default function FormularioReferencia({
  ronda,
  ptItems,
  sampleGroups,
  enviosIniciales,
  envioFinalizado,
  enviadoAt,
  participantCode,
  replicateCode,
  participanteEmail,
  adminTarget,
}: {
  ronda: Ronda
  ptItems: RondaPTItem[]
  sampleGroups: RondaPTSampleGroup[]
  enviosIniciales: EnvioPT[]
  envioFinalizado: boolean
  enviadoAt: string | null
  participantCode: string | null
  replicateCode: number | null
  participanteEmail: string
  adminTarget?: AdminPTTarget
}) {
  const form = useFormularioPT({
    ronda,
    ptItems,
    sampleGroups,
    enviosIniciales,
    envioFinalizado,
    enviadoAt,
    participantCode,
    replicateCode,
    adminTarget,
  })
  const {
    submitDone,
    submittedAt,
    formMessage,
    importFile,
    setImportFile,
    importPreview,
    setImportPreview,
    importStatus,
    setImportStatus,
    importMessage,
    setImportMessage,
    kMode,
    globalK,
    importFileInputRef,
    cerrada,
    enBorrador,
    soloLectura,
    hasPTConfig,
    hasParticipantCodes,
    totalCells,
    completedCells,
    invalidCells,
    progressPct,
    allComplete,
    cancelAllPendingSaves,
    handleKModeChange,
    handleGlobalKChange,
    handlePreviewImport,
    resetCaptura,
    handleReopen,
    confirmDialog,
  } = form

  function handleImportSave() {
    return form.handleImportSave(
      (cells) => adminTarget
        ? adminGuardarResultadosCsvAction(ronda.id, adminTarget.rondaParticipanteId, cells)
        : guardarReferenciaCsvAction(ronda.id, cells),
      (guardadas) => `Se cargaron ${guardadas} celdas desde el CSV.`,
    )
  }

  const [confirmarLimpiar, setConfirmarLimpiar] = useState(false)

  async function handleLimpiar() {
    if (soloLectura) return
    cancelAllPendingSaves()

    setImportStatus('saving')
    setImportMessage(null)

    const result = adminTarget
      ? await adminLimpiarEnviosReferenciaAction(ronda.id, adminTarget.rondaParticipanteId)
      : await limpiarEnviosReferenciaAction(ronda.id)
    if (result.error) {
      setImportStatus('error')
      setImportMessage(result.error)
      return
    }

    // Resetear celdas al estado vacío
    resetCaptura()
    setImportStatus('idle')
    setImportMessage(`Se eliminaron ${result.deleted ?? 0} registros cargados.`)
  }

  return (
    <div className={adminTarget ? '' : 'min-h-screen bg-[var(--background)] px-6 py-8'}>
      {confirmDialog}
      <div className="mx-auto flex max-w-7xl flex-col gap-6">
        {!adminTarget && <header className="header-bar px-8 py-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-6">
              <LogoUnal height={64} />
              <div className="space-y-0.5">
                <h1 className="text-xl font-bold text-[var(--foreground)]">
                  CALAIRE-APP <span className="font-medium text-[var(--foreground-muted)]">Ensayos de Aptitud</span>
                </h1>
                <p className="text-base font-medium text-[var(--pt-primary-dark)]">
                  Gases Contaminantes Criterio
                </p>
                <p className="text-sm text-[var(--foreground-muted)]">
                  Laboratorio CALAIRE · Universidad Nacional de Colombia — Sede Medellín
                </p>
                <p className="text-sm text-[var(--foreground-muted)]">
                  {participanteEmail} · Participante
                </p>
              </div>
            </div>
          </div>
        </header>}

        {adminTarget && (
          <section className="rounded-lg border border-info-border bg-info-soft px-4 py-3 text-sm text-info-strong">
            <span className="font-semibold">Modo administrativo.</span> Guardando resultados del laboratorio de referencia en nombre de {participanteEmail}.
          </section>
        )}

        {/* En modo admin, RondaPageHeader ya muestra nombre y estado de la ronda. */}
        {!adminTarget && (
        <section className="card p-6">
          <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 rounded-full bg-special-soft px-3 py-0.5 text-xs font-semibold uppercase tracking-[0.12em] text-special-strong">
                Laboratorio de Referencia
              </div>
              <h2 className="text-lg font-semibold text-[var(--foreground)]">
                {ronda.nombre}
              </h2>
              <p className="text-sm font-medium text-[var(--pt-primary-dark)]">
                Código de Ronda: {ronda.codigo}
              </p>
            </div>
            <span className="self-start"><EstadoBadge estado={ronda.estado} /></span>
          </div>
        </section>
        )}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="card-accent px-5 py-4">
            <div className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
              Código PT
            </div>
            <div className="numeric mt-2 text-2xl font-semibold text-[var(--foreground)]">
              {participantCode ?? '—'}
            </div>
          </div>
          <div className="card-accent px-5 py-4">
            <div className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
              Réplica
            </div>
            <div className="numeric mt-2 text-2xl font-semibold text-[var(--foreground)]">
              {replicateCode ?? '—'}
            </div>
          </div>
          <div className="card-accent px-5 py-4">
            <div className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
              Completitud
            </div>
            <div className="numeric mt-2 text-2xl font-semibold text-[var(--foreground)]">
              {completedCells}/{totalCells}
            </div>
          </div>
          <div className="card-accent px-5 py-4">
            <div className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
              Observaciones
            </div>
            <div className="numeric mt-2 text-2xl font-semibold text-[var(--foreground)]">{invalidCells}</div>
          </div>
        </div>

        <section className="card grid gap-4 p-6">
          <div>
            <div className="mb-1 flex justify-between text-xs text-[var(--foreground-muted)]">
              <span>Progreso PT</span>
              <span>{progressPct}%</span>
            </div>
            <div className="h-2 rounded-full bg-[var(--border)]">
              <div
                className="h-2 rounded-full transition-all"
                style={{ width: `${progressPct}%`, background: allComplete ? 'var(--success)' : 'var(--pt-primary)' }}
              />
            </div>
          </div>

          {enBorrador && !adminTarget && (
            <div role="alert" className="rounded-lg border border-warning-border bg-warning-soft px-4 py-3 text-sm text-warning-strong">
              La ronda está en borrador: la captura quedará habilitada cuando el coordinador la active.
            </div>
          )}

          {cerrada && (
            <div className="rounded-lg border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">
              Esta ronda está cerrada. Los datos son de solo lectura.
            </div>
          )}

          {!hasPTConfig && (
            <div className="rounded-lg border border-warning-border bg-warning-soft px-4 py-3 text-sm text-warning-strong">
              La configuración PT no está completa. Debe existir al menos una corrida PT y un grupo de muestra.
            </div>
          )}

          {!hasParticipantCodes && (
            <div className="rounded-lg border border-warning-border bg-warning-soft px-4 py-3 text-sm text-warning-strong">
              No tienes asignado `participant_id` o `replicate`. Solicita al coordinador completar esa configuración.
            </div>
          )}

          {submitDone && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-success-border bg-success-soft px-4 py-3 text-sm text-success-strong">
              <span>
                {adminTarget ? 'El informe final PT fue enviado correctamente.' : 'Tu informe final PT fue enviado correctamente.'}
                {submittedAt ? ` Fecha de envío: ${new Date(submittedAt).toLocaleString('es-CO', { timeZone: 'America/Bogota' })}.` : ''}
              </span>
              {adminTarget && ronda.estado === 'activa' && (
                <button type="button" onClick={() => void handleReopen()} className="btn-outline">
                  Reabrir envío para corrección
                </button>
              )}
            </div>
          )}

          {formMessage && (
            <div className="rounded-lg border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">
              {formMessage}
            </div>
          )}
        </section>

        <section className="card p-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-[var(--foreground)]">
                Carga CSV de referencia
              </h2>
              <p className="mt-1 text-sm text-[var(--foreground-muted)]">
                Método opcional para importar valores en bloque. También puedes cargarlos manualmente en las tablas.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center rounded border border-[var(--border)] p-1 text-sm">
                <button
                  type="button"
                  onClick={() => handleKModeChange('individual')}
                  className={`rounded px-3 py-1 ${kMode === 'individual' ? 'bg-[var(--pt-primary)] text-white' : 'text-[var(--foreground-muted)]'}`}
                  disabled={soloLectura}
                >
                  Factor individual
                </button>
                <button
                  type="button"
                  onClick={() => handleKModeChange('grupal')}
                  className={`rounded px-3 py-1 ${kMode === 'grupal' ? 'bg-[var(--pt-primary)] text-white' : 'text-[var(--foreground-muted)]'}`}
                  disabled={soloLectura}
                >
                  Factor grupal
                </button>
              </div>
              <DecimalInput
                value={globalK}
                disabled={soloLectura}
                onValueChange={handleGlobalKChange}
                className="w-24 rounded border border-[var(--border)] px-3 py-2 text-sm numeric disabled:bg-[var(--surface-muted)]"
                aria-label="Valor grupal del factor de cobertura k"
              />
              <FileInput
                ref={importFileInputRef}
                accept=".csv,text/csv"
                aria-label="Archivo CSV de resultados"
                buttonLabel="Elegir CSV"
                fileName={importFile?.name ?? null}
                disabled={soloLectura}
                onChange={(event) => {
                  setImportFile(event.target.files?.[0] ?? null)
                  setImportPreview(null)
                  setImportStatus('idle')
                  setImportMessage(null)
                }}
              />
              <button
                type="button"
                onClick={() => void handlePreviewImport()}
                className="btn-outline"
                disabled={soloLectura || importStatus === 'previewing' || !importFile}
              >
                Previsualizar
              </button>
              <button
                type="button"
                onClick={() => void handleImportSave()}
                className="btn-primary"
                disabled={
                  soloLectura ||
                  importStatus === 'saving' ||
                  !importPreview ||
                  importPreview.errors.length > 0 ||
                  importPreview.cells.length === 0
                }
              >
                Cargar datos
              </button>
              <button
                type="button"
                onClick={() => setConfirmarLimpiar(true)}
                className="btn-outline"
                disabled={soloLectura || importStatus === 'saving'}
              >
                {importStatus === 'saving' ? 'Limpiando…' : 'Limpiar datos'}
              </button>
              <ConfirmDialog
                open={confirmarLimpiar}
                title="Limpiar datos de la referencia"
                message="Se borran todos los resultados en borrador del laboratorio de referencia. ¿Continuar?"
                confirmLabel="Limpiar datos"
                onCancel={() => setConfirmarLimpiar(false)}
                onConfirm={() => {
                  setConfirmarLimpiar(false)
                  void handleLimpiar()
                }}
              />
            </div>
          </div>

          {importPreview && (
            <div className="mt-4 grid gap-3 md:grid-cols-3">
              <div className="card-accent px-4 py-3">
                <div className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                  Filas leídas
                </div>
                <div className="numeric mt-1 text-lg font-semibold text-[var(--foreground)]">
                  {importPreview.rowsRead}
                </div>
              </div>
              <div className="card-accent px-4 py-3">
                <div className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                  Celdas
                </div>
                <div className="numeric mt-1 text-lg font-semibold text-[var(--foreground)]">
                  {importPreview.cells.length}
                </div>
              </div>
              <div className="card-accent px-4 py-3">
                <div className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                  Alertas
                </div>
                <div className="numeric mt-1 text-lg font-semibold text-[var(--foreground)]">
                  {importPreview.warnings.length + importPreview.errors.length}
                </div>
              </div>
            </div>
          )}

          {importMessage && (
            <div
              className={`mt-4 rounded-lg border px-4 py-3 text-sm ${
                importStatus === 'saved'
                  ? 'border-success-border bg-success-soft text-success-strong'
                  : 'border-danger-border bg-danger-soft text-danger-strong'
              }`}
            >
              {importMessage}
            </div>
          )}

          {importPreview && importPreview.warnings.length > 0 && (
            <div className="mt-4 rounded-lg border border-warning-border bg-warning-soft px-4 py-3 text-sm text-warning-strong">
              {importPreview.warnings.slice(0, 4).map((warning) => (
                <div key={warning}>{warning}</div>
              ))}
              {importPreview.warnings.length > 4 && <div>Y {importPreview.warnings.length - 4} advertencias más.</div>}
            </div>
          )}

          {importPreview && importPreview.errors.length > 0 && (
            <div className="mt-4 rounded-lg border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">
              {importPreview.errors.map((error) => (
                <div key={error}>{error}</div>
              ))}
            </div>
          )}
        </section>

        {adminTarget && (
          <section className="card p-6">
            <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-[var(--foreground)]">
              Carga manual de resultados
            </h2>
            <p className="mt-1 text-sm text-[var(--foreground-muted)]">
              Ingresa réplicas, promedio, desviación e incertidumbre directamente para este participante.
            </p>
          </section>
        )}

        <TablasCapturaPT form={form} sampleGroups={sampleGroups} />
      </div>
    </div>
  )
}
