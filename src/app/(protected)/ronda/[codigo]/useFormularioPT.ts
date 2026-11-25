'use client'

// Estado y comportamiento comunes de la captura PT (FormularioRonda / FormularioReferencia):
// celdas, autoguardado con espera de 1,2 s, factor k grupal, previsualización y carga CSV,
// envío final, reapertura (admin) y la lista de celdas pendientes ("Faltan N").
import { useEffect, useEffectEvent, useRef, useState } from 'react'
// Solo tipos del barril: en el cliente no puede cargarse `@/server/rondas` (incluye módulos server-only).
import type { EnvioPT, Ronda, RondaPTItem, RondaPTSampleGroup } from '@/server/rondas'
import { CONTAMINANTES } from '@/lib/rondas/constants'
import {
  buildReferenciaImportPreview,
  parseReferenciaCsv,
  type ReferenciaImportPreview,
} from '@/lib/rondas/referencia-csv'
import {
  adminEnviarInformeFinalAction,
  adminGuardarEnvioAction,
  adminReabrirInformeFinalAction,
} from '@/app/(protected)/dashboard/rondas/[id]/participantes/[pid]/datos/actions'
import { enviarInformeFinalAction, guardarEnvioAction } from './actions'
import {
  firstPendingField,
  fromCellKey,
  initCells,
  initStatus,
  isCellComplete,
  isValidNumberInput,
  num,
  toCellKey,
  validarCelda,
  type AdminPTTarget,
  type CellData,
  type CellKey,
  type ImportStatus,
  type KMode,
  type SaveStatus,
} from './formulario-pt'
import { formatDecimal } from '@/lib/decimal'
import { useConfirm } from '@/components/ui/ConfirmDialog'

export type GuardarCsvResult = { ok?: boolean; saved?: number; errors?: string[]; error?: string }

type CellEdit = { version: number; data: CellData }
type Operation = 'importing' | 'clearing' | 'submitting' | 'reopening'

export function useFormularioPT({
  ronda,
  ptItems,
  sampleGroups,
  enviosIniciales,
  envioFinalizado,
  enviadoAt,
  participantCode,
  replicateCode,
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
  adminTarget?: AdminPTTarget
}) {
  const [submitDone, setSubmitDone] = useState(envioFinalizado)
  const finalized = useRef(envioFinalizado)
  const [operation, setOperation] = useState<Operation | null>(null)
  const activeOperation = useRef<Operation | null>(null)
  const [submittedAt, setSubmittedAt] = useState<string | null>(enviadoAt)
  const [cells, setCells] = useState(() => initCells(ptItems, sampleGroups, enviosIniciales))
  const [saveStatus, setSaveStatus] = useState<Record<CellKey, SaveStatus>>(() =>
    initStatus(ptItems, sampleGroups, enviosIniciales)
  )
  const [saveErrors, setSaveErrors] = useState<Record<CellKey, string>>({})
  const [formMessage, setFormMessage] = useState<string | null>(null)
  const [importFile, setImportFile] = useState<File | null>(null)
  const [importPreview, setImportPreview] = useState<ReferenciaImportPreview | null>(null)
  const [importStatus, setImportStatus] = useState<ImportStatus>('idle')
  const [importMessage, setImportMessage] = useState<string | null>(null)
  const [kMode, setKMode] = useState<KMode>('individual')
  const [globalK, setGlobalK] = useState('2')
  const currentCells = useRef(cells)
  const versions = useRef(new Map<CellKey, number>())
  const edits = useRef(new Map<CellKey, CellEdit>())
  const timers = useRef(new Map<CellKey, ReturnType<typeof setTimeout>>())
  const runningSaves = useRef(new Map<CellKey, Promise<void>>())
  const importKeys = useRef(new Set<CellKey>())
  const unconfirmedImportKeys = useRef(new Set<CellKey>())
  const mounted = useRef(false)
  const confirmingClear = useRef(false)
  const confirmingReopen = useRef(false)
  const { confirm, dialog: confirmDialog } = useConfirm()
  const importFileInputRef = useRef<HTMLInputElement | null>(null)

  const cerrada = ronda.estado === 'documentacion_pendiente' || ronda.estado === 'cerrada'
  // Solo una ronda activa admite cambios: en borrador la captura también queda en solo lectura.
  const enBorrador = ronda.estado === 'borrador'
  const soloLectura = ronda.estado !== 'activa' || submitDone
  const hasPTConfig = ptItems.length > 0 && sampleGroups.length > 0
  const hasParticipantCodes = Boolean(participantCode) && replicateCode != null

  const totalCells = ptItems.length * sampleGroups.length
  const cellEntries = ptItems.flatMap((item) => sampleGroups.map((group) => {
    const key = toCellKey(item.id, group.id)
    return { item, group, key, issues: validarCelda(cells[key]) }
  }))
  const completedCells = cellEntries.filter(({ issues }) => issues.length === 0).length
  const invalidCells = cellEntries.filter(({ issues }) => issues.some((issue) => !issue.faltante)).length
  const progressPct = totalCells > 0 ? Math.round((completedCells / totalCells) * 100) : 0
  const allComplete = totalCells > 0 && completedCells === totalCells
  const pendingCells = cellEntries.filter(({ key, issues }) => issues.length > 0 || saveStatus[key] !== 'saved')
  const allSaved = pendingCells.length === 0
  const hasUnsavedWork = operation !== null || Object.values(saveStatus).some((status) =>
    status === 'dirty' || status === 'saving' || status === 'error'
  )
  const canSubmit = hasPTConfig && hasParticipantCodes && allComplete && allSaved && !soloLectura && operation === null
  const submitting = operation === 'submitting'
  const clearing = operation === 'clearing'
  const reopening = operation === 'reopening'
  const edicionBloqueada = soloLectura || submitting || clearing

  const flushPendingSaves = useEffectEvent(() => {
    for (const key of edits.current.keys()) {
      cancelPendingSave(key)
      triggerSave(key)
    }
  })

  useEffect(() => {
    mounted.current = true
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushPendingSaves()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      mounted.current = false
      document.removeEventListener('visibilitychange', onVisibilityChange)
      flushPendingSaves()
    }
  }, [])

  useEffect(() => {
    if (!hasUnsavedWork) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (edits.current.size === 0 && runningSaves.current.size === 0 &&
        unconfirmedImportKeys.current.size === 0 && activeOperation.current === null) return
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [hasUnsavedWork])

  function beginOperation(next: Operation) {
    activeOperation.current = next
    setOperation(next)
  }

  function endOperation() {
    activeOperation.current = null
    setOperation(null)
  }

  function setCell(key: CellKey, data: CellData) {
    currentCells.current = { ...currentCells.current, [key]: data }
    setCells(currentCells.current)
  }

  function setCellStatus(key: CellKey, status: SaveStatus, error?: string) {
    setSaveStatus((prev) => ({ ...prev, [key]: status }))
    setSaveErrors((prev) => {
      if (error) return { ...prev, [key]: error }
      if (!(key in prev)) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  function cancelPendingSave(key: CellKey) {
    clearTimeout(timers.current.get(key))
    timers.current.delete(key)
  }

  function scheduleSave(key: CellKey) {
    cancelPendingSave(key)
    if (!mounted.current || document.visibilityState === 'hidden') {
      triggerSave(key)
      return
    }
    timers.current.set(key, setTimeout(() => {
      timers.current.delete(key)
      triggerSave(key)
    }, 1200))
  }

  function triggerSave(key: CellKey) {
    const edit = edits.current.get(key)
    if (!edit || !isCellComplete(edit.data) || ronda.estado !== 'activa' || finalized.current) return
    if (runningSaves.current.has(key) || importKeys.current.has(key) || activeOperation.current === 'clearing') return

    const write = saveCell(key, edit).finally(() => {
      runningSaves.current.delete(key)
      // Si venció el temporizador mientras había una escritura en vuelo, continúa con la última edición.
      const latest = edits.current.get(key)
      if (latest && latest.version !== edit.version && !timers.current.has(key)) triggerSave(key)
    })
    runningSaves.current.set(key, write)
  }

  async function saveCell(key: CellKey, { version, data }: CellEdit) {
    const { ptItemId, sampleGroupId } = fromCellKey(key)
    const d1 = num(data.d1)
    const d2 = data.d2.trim() === '' ? null : num(data.d2)
    const d3 = data.d3.trim() === '' ? null : num(data.d3)
    const meanValue = num(data.meanValue)
    const sdValue = num(data.sdValue)
    const ux = num(data.ux)
    const k = num(data.k)
    const uxExp = num(data.uxExp)
    setCellStatus(key, 'saving')

    let error: string | undefined
    try {
      const result = adminTarget
        ? await adminGuardarEnvioAction(ronda.id, adminTarget.rondaParticipanteId, ptItemId, sampleGroupId, d1, d2, d3, meanValue, sdValue, ux, uxExp, k)
        : await guardarEnvioAction(ronda.id, ptItemId, sampleGroupId, d1, d2, d3, meanValue, sdValue, ux, uxExp, k)
      error = result.error ?? (result.ok ? undefined : 'No fue posible guardar la celda.')
    } catch {
      error = 'No fue posible guardar la celda.'
    }

    if (edits.current.get(key)?.version !== version) return
    if (error) {
      setCellStatus(key, 'error', error)
    } else {
      edits.current.delete(key)
      unconfirmedImportKeys.current.delete(key)
      setCellStatus(key, 'saved')
    }
  }

  function updateCell(key: CellKey, changes: Partial<CellData>) {
    if (ronda.estado !== 'activa' || finalized.current || activeOperation.current === 'submitting' || activeOperation.current === 'clearing') return
    const nextData = { ...currentCells.current[key], ...changes }
    const version = (versions.current.get(key) ?? 0) + 1
    versions.current.set(key, version)
    edits.current.set(key, { version, data: nextData })
    setFormMessage(null)
    setCell(key, nextData)
    setCellStatus(key, 'dirty')
    scheduleSave(key)
  }

  function handleKModeChange(nextMode: KMode) {
    setKMode(nextMode)
    if (nextMode !== 'grupal' || !isValidNumberInput(globalK) || num(globalK) < 0) return
    for (const { key } of cellEntries) {
      updateCell(key, { k: globalK })
    }
  }

  function handleGlobalKChange(value: string) {
    setGlobalK(value)
    if (kMode !== 'grupal' || !isValidNumberInput(value) || num(value) < 0) return
    for (const { key } of cellEntries) {
      updateCell(key, { k: value })
    }
  }

  async function handlePreviewImport() {
    if (soloLectura || activeOperation.current) return
    if (!importFile) {
      setImportMessage('Selecciona un archivo CSV antes de previsualizar.')
      setImportStatus('error')
      return
    }

    setImportStatus('previewing')
    setImportMessage(null)
    try {
      const text = await importFile.text()
      const parsedRows = parseReferenciaCsv(text)
      const existingCells = new Set(
        Object.entries(currentCells.current)
          .filter(([, data]) => data.meanValue.trim() !== '' || data.d1.trim() !== '')
          .map(([key]) => key)
      )
      if (!isValidNumberInput(globalK) || num(globalK) < 0) {
        setImportPreview(null)
        setImportStatus('error')
        setImportMessage('El factor de cobertura grupal debe ser un número mayor o igual a cero.')
        return
      }
      const preview = buildReferenciaImportPreview(parsedRows, ptItems, sampleGroups, existingCells, num(globalK))
      setImportPreview(preview)
      setImportStatus(preview.errors.length > 0 ? 'error' : 'ready')
      setImportMessage(null)
    } catch (error) {
      setImportPreview(null)
      setImportStatus('error')
      setImportMessage(error instanceof Error ? error.message : 'No fue posible leer el CSV.')
    }
  }

  /**
   * Guarda las celdas de la previsualización CSV con `guardar` (null = sin carga CSV disponible)
   * y refleja en la tabla las filas guardadas.
   */
  async function handleImportSave(
    guardar: ((cells: ReferenciaImportPreview['cells']) => Promise<GuardarCsvResult>) | null,
    mensajeExito: (guardadas: number) => string,
  ) {
    if (!guardar || !importPreview || importPreview.errors.length > 0 || importPreview.cells.length === 0) return
    if (soloLectura || finalized.current || activeOperation.current) return
    const rows = importPreview.cells
    const versionsAtStart = new Map(rows.map((row) => {
      const key = toCellKey(row.ptItemId, row.sampleGroupId)
      return [key, versions.current.get(key)] as const
    }))
    beginOperation('importing')
    setImportStatus('saving')
    setImportMessage(null)
    for (const key of versionsAtStart.keys()) {
      importKeys.current.add(key)
      cancelPendingSave(key)
    }

    try {
      // Las escrituras de una misma celda deben llegar al servidor en el orden de edición.
      await Promise.all(Array.from(versionsAtStart.keys(), (key) => runningSaves.current.get(key)))
      const result = await guardar(rows)
      const savedRows = rows.slice(0, result.saved ?? (result.ok ? rows.length : 0))

      const importedCells = { ...currentCells.current }
      for (const row of savedRows) {
        const key = toCellKey(row.ptItemId, row.sampleGroupId)
        unconfirmedImportKeys.current.delete(key)
        if (versions.current.get(key) !== versionsAtStart.get(key)) continue
        edits.current.delete(key)
        importedCells[key] = {
          d1: formatDecimal(row.d1),
          d2: formatDecimal(row.d2),
          d3: formatDecimal(row.d3),
          meanValue: formatDecimal(row.meanValue),
          sdValue: formatDecimal(row.sdValue),
          ux: formatDecimal(row.ux),
          k: formatDecimal(row.k),
          uxExp: formatDecimal(row.uxExp),
        }
        setCellStatus(key, 'saved')
      }

      if (savedRows.length > 0) {
        currentCells.current = importedCells
        setCells(importedCells)
      }
      if (result.error || result.errors?.length || savedRows.length < rows.length) {
        setImportStatus('error')
        setImportMessage(result.error ?? (result.errors?.length ? result.errors.join(' ') : 'No fue posible guardar toda la importación.'))
      } else {
        setImportStatus('saved')
        setImportMessage(mensajeExito(savedRows.length))
      }
    } catch {
      // Un fallo de transporte puede ocurrir después de que el servidor haya escrito filas.
      for (const key of versionsAtStart.keys()) {
        unconfirmedImportKeys.current.add(key)
        if (!edits.current.has(key)) setCellStatus(key, 'error', 'No se pudo confirmar si el CSV reemplazó esta celda.')
      }
      setImportStatus('error')
      setImportMessage('No fue posible confirmar la importación. Vuelve a cargar el CSV o corrige las celdas afectadas.')
    } finally {
      importKeys.current.clear()
      endOperation()
      for (const key of versionsAtStart.keys()) {
        if (edits.current.has(key) && !timers.current.has(key)) scheduleSave(key)
      }
    }
  }

  async function handleClear(limpiar: () => Promise<{ deleted?: number; error?: string }>) {
    if (soloLectura || activeOperation.current || confirmingClear.current) return
    confirmingClear.current = true
    const confirmed = await confirm({
      title: 'Limpiar los datos de referencia',
      message: 'Se eliminarán los resultados guardados y los cambios pendientes del laboratorio de referencia para esta ronda. ¿Continuar?',
      confirmLabel: 'Limpiar datos',
      tone: 'danger',
    })
    confirmingClear.current = false
    if (!confirmed || activeOperation.current || finalized.current || !mounted.current) return
    beginOperation('clearing')
    setImportMessage(null)
    for (const key of timers.current.keys()) cancelPendingSave(key)

    try {
      await Promise.all(runningSaves.current.values())
      const result = await limpiar()
      if (result.error) {
        setImportStatus('error')
        setImportMessage(result.error)
        return
      }

      edits.current.clear()
      unconfirmedImportKeys.current.clear()
      currentCells.current = initCells(ptItems, sampleGroups, [])
      setCells(currentCells.current)
      setSaveStatus(initStatus(ptItems, sampleGroups, []))
      setSaveErrors({})
      setFormMessage(null)
      setImportFile(null)
      if (importFileInputRef.current) importFileInputRef.current.value = ''
      setImportPreview(null)
      setImportStatus('idle')
      setImportMessage(`Se eliminaron ${result.deleted ?? 0} registros cargados.`)
    } catch {
      setImportStatus('error')
      setImportMessage('No fue posible limpiar los datos de referencia.')
    } finally {
      endOperation()
      for (const key of edits.current.keys()) scheduleSave(key)
    }
  }

  async function handleSubmit() {
    if (activeOperation.current || finalized.current) return
    // Las referencias se actualizan en el mismo evento, antes del siguiente render.
    if (soloLectura || !hasPTConfig || !hasParticipantCodes || edits.current.size > 0 ||
      runningSaves.current.size > 0 || unconfirmedImportKeys.current.size > 0 || !cellEntries.every(({ key }) => isCellComplete(currentCells.current[key]))) {
      if (!hasPTConfig) {
        setFormMessage('La ronda aún no tiene configuración PT completa (corridas y grupos de muestra).')
      } else if (!hasParticipantCodes) {
        setFormMessage('Falta código PT o código de réplica. Contacta al coordinador de la ronda.')
      } else {
        setFormMessage('Revisa celdas pendientes o con error antes del envío final.')
      }
      return
    }

    beginOperation('submitting')
    setFormMessage(null)
    try {
      const result = adminTarget
        ? await adminEnviarInformeFinalAction(ronda.id, adminTarget.rondaParticipanteId)
        : await enviarInformeFinalAction(ronda.id)
      if (result.error || !result.ok) {
        setFormMessage(result.error ?? 'No fue posible enviar el informe final PT.')
        return
      }

      finalized.current = true
      setSubmitDone(true)
      setSubmittedAt(result.submittedAt ?? new Date().toISOString())
    } catch {
      setFormMessage('No fue posible enviar el informe final PT.')
    } finally {
      endOperation()
    }
  }

  async function handleReopen() {
    if (!adminTarget || ronda.estado !== 'activa' || !finalized.current || activeOperation.current || confirmingReopen.current) return
    confirmingReopen.current = true
    const confirmed = await confirm({
      title: 'Reabrir informe',
      message: 'Se conservarán los valores, pero el informe volverá a borrador y podrá editarse hasta enviarlo nuevamente. ¿Continuar?',
      confirmLabel: 'Reabrir informe',
      tone: 'primary',
    })
    confirmingReopen.current = false
    if (!confirmed || !mounted.current) return

    beginOperation('reopening')
    setFormMessage(null)
    try {
      const result = await adminReabrirInformeFinalAction(ronda.id, adminTarget.rondaParticipanteId)
      if (result.error || !result.ok) {
        setFormMessage(result.error ?? 'No fue posible reabrir el informe final PT.')
        return
      }

      finalized.current = false
      setSubmitDone(false)
      setSubmittedAt(null)
    } catch {
      setFormMessage('No fue posible reabrir el informe final PT.')
    } finally {
      endOperation()
    }
  }

  const itemsByContaminante = CONTAMINANTES.map((contaminante) => ({
    contaminante,
    items: ptItems.filter((item) => item.contaminante === contaminante),
  })).filter((entry) => entry.items.length > 0)

  function focusPendingCell(itemId: string, groupId: string, data: CellData) {
    const field = firstPendingField(data)
    const el = document.getElementById(field === 'k' && kMode === 'grupal' ? 'pt-global-k' : `msg-${itemId}-${groupId}-${field}`)
    el?.scrollIntoView({ block: 'center' })
    el?.focus()
  }

  return {
    submitDone,
    submittedAt,
    cells,
    saveStatus,
    saveErrors,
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
    edicionBloqueada,
    submitting,
    clearing,
    reopening,
    hasPTConfig,
    hasParticipantCodes,
    totalCells,
    completedCells,
    invalidCells,
    progressPct,
    allComplete,
    canSubmit,
    updateCell,
    handleKModeChange,
    handleGlobalKChange,
    handlePreviewImport,
    handleImportSave,
    handleClear,
    handleSubmit,
    handleReopen,
    confirmDialog,
    itemsByContaminante,
    pendingCells,
    focusPendingCell,
  }
}

export type FormularioPT = ReturnType<typeof useFormularioPT>
