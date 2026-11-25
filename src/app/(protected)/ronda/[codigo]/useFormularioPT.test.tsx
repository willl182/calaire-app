// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { EnvioPT, RondaPTItem, RondaPTSampleGroup } from '@/server/rondas'
import type { ReferenciaImportPreview } from '@/lib/rondas/referencia-csv'
import {
  adminEnviarInformeFinalAction,
  adminGuardarEnvioAction,
  adminReabrirInformeFinalAction,
} from '@/app/(protected)/dashboard/rondas/[id]/participantes/[pid]/datos/actions'
import { guardarEnvioAction, enviarInformeFinalAction, limpiarEnviosReferenciaAction } from './actions'
import { toCellKey } from './formulario-pt'
import FormularioReferencia from './FormularioReferencia'
import FormularioRonda from './FormularioRonda'
import { TablasCapturaPT } from './TablasCapturaPT'
import { useFormularioPT, type GuardarCsvResult } from './useFormularioPT'

vi.mock('./actions', () => ({
  guardarEnvioAction: vi.fn(),
  enviarInformeFinalAction: vi.fn(),
  limpiarEnviosReferenciaAction: vi.fn(),
}))
vi.mock('@/app/(protected)/dashboard/rondas/[id]/participantes/[pid]/datos/actions', () => ({
  adminEnviarInformeFinalAction: vi.fn(),
  adminGuardarEnvioAction: vi.fn(),
  adminReabrirInformeFinalAction: vi.fn(),
}))

const guardar = vi.mocked(guardarEnvioAction)
const enviar = vi.mocked(enviarInformeFinalAction)
const adminGuardar = vi.mocked(adminGuardarEnvioAction)
const adminEnviar = vi.mocked(adminEnviarInformeFinalAction)
const adminReabrir = vi.mocked(adminReabrirInformeFinalAction)

const date = '2026-11-25T12:00:00.000Z'
const sampleGroups: RondaPTSampleGroup[] = [
  { id: 'group', ronda_id: 'round', sample_group: 'A', sort_order: 0, created_at: date },
]
const ptItems: RondaPTItem[] = ['a', 'b'].map((id, index) => ({
  id, ronda_id: 'round', contaminante: 'CO', run_code: id, level_label: id,
  sort_order: index, created_at: date,
}))
const enviosIniciales: EnvioPT[] = ptItems.map(({ id }) => ({
  id, ronda_id: 'round', ronda_participante_id: 'participante', pt_item_id: id, sample_group_id: 'group',
  d1: 1, d2: null, d3: null, mean_value: 1, sd_value: 0, ux: 1, k: null, ux_exp: 2,
  draft_saved_at: date, final_submitted_at: null, updated_at: date,
}))
const props: Parameters<typeof useFormularioPT>[0] = {
  ronda: { id: 'round', codigo: 'R1', nombre: 'Prueba', estado: 'activa', created_at: date, contaminantes: [] },
  ptItems, sampleGroups, enviosIniciales, envioFinalizado: false, enviadoAt: null,
  participantCode: 'LAB', replicateCode: 2,
}
const adminTarget = { rondaParticipanteId: 'participante', backHref: '/dashboard' }
const forms = [
  { name: 'FormularioRonda', Form: FormularioRonda },
  { name: 'FormularioReferencia', Form: FormularioReferencia },
]
const keyA = toCellKey('a', 'group')
const keyB = toCellKey('b', 'group')
const keyC = toCellKey('c', 'group')
const rowB = { ptItemId: 'b', sampleGroupId: 'group', d1: 50, d2: null, d3: null, meanValue: 50, sdValue: 0, ux: 1, k: 2, uxExp: 2 }
const previewB: ReferenciaImportPreview = { cells: [rowB], rowsRead: 1, errors: [], warnings: [] }

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((fulfill) => { resolve = fulfill })
  return { promise, resolve }
}

beforeEach(() => {
  vi.useFakeTimers()
  guardar.mockReset().mockResolvedValue({ ok: true })
  enviar.mockReset().mockResolvedValue({ ok: true })
  adminGuardar.mockReset().mockResolvedValue({ ok: true })
  adminEnviar.mockReset().mockResolvedValue({ ok: true, submittedAt: date })
  adminReabrir.mockReset().mockResolvedValue({ ok: true })
  vi.mocked(limpiarEnviosReferenciaAction).mockReset().mockResolvedValue({ deleted: 2 })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

test.each([{ ok: true }, { error: 'Escritura anterior fallida' }])('ignora una respuesta obsoleta (%j) y guarda la nueva edición', async (response) => {
  const first = deferred<{ ok?: boolean; error?: string }>()
  guardar.mockReturnValueOnce(first.promise)
  const { result } = renderHook(() => useFormularioPT(props))
  const edit = (d1: string) => result.current.updateCell(keyA, { ...result.current.cells[keyA], d1 })

  act(() => edit('3'))
  await act(() => vi.advanceTimersByTimeAsync(1200))
  expect(result.current.saveStatus[keyA]).toBe('saving')
  act(() => edit('4'))
  await act(async () => first.resolve(response))
  expect(result.current.cells[keyA].d1).toBe('4')
  expect(result.current.saveStatus[keyA]).toBe('dirty')
  expect(result.current.saveErrors[keyA]).toBeUndefined()
  expect(result.current.canSubmit).toBe(false)
  await act(() => result.current.handleSubmit())
  expect(enviar).not.toHaveBeenCalled()

  await act(() => vi.advanceTimersByTimeAsync(1200))
  expect(guardar.mock.calls.map((call) => call[3])).toEqual([3, 4])
  expect(result.current.saveStatus[keyA]).toBe('saved')
  expect(result.current.canSubmit).toBe(true)
})

test.each(['éxito', 'error parcial', 'rechazo'] as const)('conserva el autoguardado de una celda ajena al CSV con %s', async (scenario) => {
  const gate = deferred<GuardarCsvResult>()
  const importCsv = vi.fn(async () => {
    const response = await gate.promise
    if (scenario === 'rechazo') throw new Error('Sin conexión')
    return response
  })
  const partial = scenario === 'error parcial'
  const { result } = renderHook(() => useFormularioPT({
    ...props,
    ptItems: [...ptItems, { ...ptItems[0], id: 'c' }],
  }))
  const preview = partial ? { ...previewB, cells: [rowB, { ...rowB, ptItemId: 'c', d1: 51 }] } : previewB
  act(() => result.current.setImportPreview(preview))
  act(() => result.current.updateCell(keyA, { ...result.current.cells[keyA], d1: '8' }))
  act(() => result.current.updateCell(keyB, { ...result.current.cells[keyB], d1: '9' }))
  if (partial) act(() => result.current.updateCell(keyC, { ...result.current.cells[keyB], d1: '10' }))
  let importing!: Promise<void>
  act(() => { importing = result.current.handleImportSave(importCsv, () => 'Importado') })
  await act(() => vi.advanceTimersByTimeAsync(1200))
  expect(result.current.canSubmit).toBe(false)
  expect(guardar.mock.calls.map((call) => [call[1], call[3]])).toEqual([['a', 8]])

  await act(async () => {
    gate.resolve(scenario === 'error parcial' ? { saved: 1, error: 'Error de importación' } : { ok: true, saved: 1 })
    await importing
  })
  expect(result.current.cells[keyA].d1).toBe('8')
  expect(result.current.cells[keyB].d1).toBe(scenario === 'rechazo' ? '9' : '50')
  expect(result.current.importStatus).toBe(scenario === 'éxito' ? 'saved' : 'error')
  await act(() => vi.advanceTimersByTimeAsync(1200))
  expect(guardar.mock.calls.map((call) => [call[1], call[3]])).toEqual(
    scenario === 'rechazo' ? [['a', 8], ['b', 9]] : partial ? [['a', 8], ['c', 10]] : [['a', 8]],
  )
  if (partial) expect(result.current.cells[keyC].d1).toBe('10')
})

test('el CSV espera al guardado de su celda y una edición posterior al CSV se escribe al final', async () => {
  const first = deferred<{ ok: boolean }>()
  const csv = deferred<GuardarCsvResult>()
  guardar.mockReturnValueOnce(first.promise)
  const importCsv = vi.fn(() => csv.promise)
  const { result } = renderHook(() => useFormularioPT(props))
  act(() => result.current.setImportPreview(previewB))
  act(() => result.current.updateCell(keyB, { ...result.current.cells[keyB], d1: '3' }))
  await act(() => vi.advanceTimersByTimeAsync(1200))
  let importing!: Promise<void>
  act(() => { importing = result.current.handleImportSave(importCsv, () => 'Importado') })
  expect(importCsv).not.toHaveBeenCalled()
  await act(async () => first.resolve({ ok: true }))
  expect(importCsv).toHaveBeenCalledOnce()

  act(() => result.current.updateCell(keyB, { ...result.current.cells[keyB], d1: '7' }))
  await act(() => vi.advanceTimersByTimeAsync(1200))
  expect(guardar).toHaveBeenCalledOnce()
  await act(async () => {
    csv.resolve({ ok: true })
    await importing
  })
  expect(result.current.cells[keyB].d1).toBe('7')
  expect(result.current.canSubmit).toBe(false)
  await act(() => vi.advanceTimersByTimeAsync(1200))
  expect(guardar.mock.calls.map((call) => call[3])).toEqual([3, 7])
  expect(result.current.canSubmit).toBe(true)
})

test('desmontar despacha inmediatamente un guardado pendiente sin esperar el temporizador', async () => {
  const { result, unmount } = renderHook(() => useFormularioPT(props))
  act(() => result.current.updateCell(keyA, { ...result.current.cells[keyA], d1: '5' }))
  expect(guardar).not.toHaveBeenCalled()
  unmount()
  expect(guardar).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(1200)
  expect(guardar).toHaveBeenCalledOnce()
})

test('desmontar con un guardado en vuelo escribe la segunda edición al terminar el primero', async () => {
  const first = deferred<{ ok: boolean }>()
  guardar.mockReturnValueOnce(first.promise)
  const { result, unmount } = renderHook(() => useFormularioPT(props))
  act(() => result.current.updateCell(keyA, { d1: '5' }))
  await act(() => vi.advanceTimersByTimeAsync(1200))
  act(() => result.current.updateCell(keyA, { d1: '6' }))

  unmount()
  expect(guardar.mock.calls.map((call) => call[3])).toEqual([5])
  await act(async () => first.resolve({ ok: true }))
  expect(guardar.mock.calls.map((call) => call[3])).toEqual([5, 6])
  await vi.advanceTimersByTimeAsync(1200)
  expect(guardar).toHaveBeenCalledTimes(2)
})

test('ocultar la página guarda las ediciones; beforeunload avisa hasta que termina el guardado', async () => {
  const save = deferred<{ ok: boolean }>()
  guardar.mockReturnValueOnce(save.promise)
  const { result } = renderHook(() => useFormularioPT(props))
  const beforeUnload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  expect(beforeUnload()).toBe(true)
  act(() => result.current.updateCell(keyA, { ...result.current.cells[keyA], d1: '5' }))
  expect(beforeUnload()).toBe(false)
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  act(() => { document.dispatchEvent(new Event('visibilitychange')) })
  expect(guardar).toHaveBeenCalledOnce()
  expect(beforeUnload()).toBe(false)
  await act(async () => save.resolve({ ok: true }))
  expect(beforeUnload()).toBe(true)
})

test('dos llamadas al envío en el mismo evento ejecutan una sola acción', async () => {
  const submit = deferred<{ ok: boolean; submittedAt: string }>()
  enviar.mockReturnValueOnce(submit.promise)
  const { result } = renderHook(() => useFormularioPT(props))
  expect(result.current.canSubmit).toBe(true)
  let sending!: Promise<void>
  act(() => {
    sending = result.current.handleSubmit()
    void result.current.handleSubmit()
  })
  expect(enviar).toHaveBeenCalledOnce()
  expect(result.current.submitting).toBe(true)
  expect(result.current.canSubmit).toBe(false)
  await act(async () => {
    submit.resolve({ ok: true, submittedAt: date })
    await sending
  })
  expect(result.current.submitting).toBe(false)
  expect(result.current.submitDone).toBe(true)
  expect(result.current.submittedAt).toBe(date)
})

test('pasar a k grupal replica un valor válido y los cambios inválidos no se propagan', async () => {
  const { result } = renderHook(() => useFormularioPT(props))
  expect(result.current.cells[keyA].k).toBe('2')
  act(() => result.current.handleGlobalKChange('3'))
  expect(result.current.cells[keyA].k).toBe('2')
  act(() => result.current.handleKModeChange('grupal'))
  expect(result.current.cells[keyA].k).toBe('3')
  expect(result.current.cells[keyB].k).toBe('3')
  act(() => result.current.handleGlobalKChange('-1'))
  expect(result.current.cells[keyA].k).toBe('3')
  expect(result.current.cells[keyB].k).toBe('3')
  await act(() => vi.advanceTimersByTimeAsync(1200))
  expect(guardar.mock.calls.map((call) => call.at(-1))).toEqual([3, 3])
})

function Tabla() {
  const form = useFormularioPT(props)
  return <TablasCapturaPT form={form} sampleGroups={sampleGroups} />
}

test('la tabla solo marca el campo inválido y su acceso rápido lo enfoca', () => {
  render(<Tabla />)
  const deviation = screen.getByRole('textbox', { name: 'CO nivel a desviación estándar' })
  fireEvent.change(deviation, { target: { value: '-1' } })

  expect(deviation.getAttribute('aria-invalid')).toBe('true')
  expect(screen.getByRole('textbox', { name: 'CO nivel a dato 1' }).hasAttribute('aria-invalid')).toBe(false)
  expect(screen.getAllByRole('status')).toHaveLength(1)
  expect(screen.getByText('Error de validación')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'CO nivel a' }))
  expect(document.activeElement).toBe(deviation)
})

test('la columna OK da prioridad a guardando y al error de guardado sobre el visto bueno', async () => {
  const save = deferred<{ error: string }>()
  guardar.mockReturnValueOnce(save.promise)
  render(<Tabla />)
  const input = screen.getByRole('textbox', { name: 'CO nivel a dato 1' })
  const statusCell = within(within(input.closest('tr')!).getAllByRole('cell').at(-1)!)
  expect(statusCell.getByText('Guardada')).toBeTruthy()

  fireEvent.change(input, { target: { value: '5' } })
  await act(() => vi.advanceTimersByTimeAsync(1200))
  expect(statusCell.getByText('Guardando…')).toBeTruthy()
  expect(statusCell.queryByText('Guardada')).toBeNull()

  await act(async () => save.resolve({ error: 'No se guardó' }))
  expect(statusCell.getByText('Error de guardado')).toBeTruthy()
  expect(statusCell.queryByText('Guardada')).toBeNull()
})

test.each(forms)('el acceso rápido de $name enfoca el k global si falta k en modo grupal', ({ Form }) => {
  render(<Form {...props} participanteEmail="lab@x" />)
  const rowK = screen.getByRole<HTMLInputElement>('textbox', { name: 'CO nivel a factor de cobertura k' })
  const globalK = screen.getByRole('textbox', { name: 'Valor grupal del factor de cobertura k' })
  fireEvent.change(rowK, { target: { value: '' } })
  fireEvent.change(globalK, { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: 'Factor grupal' }))

  expect(rowK.disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'CO nivel a' }))
  expect(document.activeElement?.id).toBe('pt-global-k')
  expect(document.activeElement).toBe(globalK)
})

test.each(forms)('$name anuncia un error de envío una sola vez', async ({ Form }) => {
  enviar.mockResolvedValueOnce({ error: 'Error de envío' })
  render(<Form {...props} participanteEmail="lab@x" />)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Enviar informe final PT' })) })

  expect(screen.getAllByText('Error de envío')).toHaveLength(1)
  expect(screen.getByRole('alert').textContent).toBe('Error de envío')
  expect(screen.getByRole('status').textContent).not.toContain('Error de envío')
})

test('el botón final muestra Enviando… y queda deshabilitado hasta recibir respuesta', async () => {
  const submit = deferred<{ error: string }>()
  enviar.mockReturnValueOnce(submit.promise)
  render(<Tabla />)
  fireEvent.click(screen.getByRole('button', { name: 'Enviar informe final PT' }))
  const pending = screen.getByRole('button', { name: 'Enviando…' })
  expect(pending.hasAttribute('disabled')).toBe(true)
  fireEvent.click(pending)
  expect(enviar).toHaveBeenCalledOnce()
  await act(async () => submit.resolve({ error: 'Error de envío' }))
  expect(screen.getByRole('button', { name: 'Enviar informe final PT' }).hasAttribute('disabled')).toBe(false)
})

test('limpiar datos pide confirmación y espera los guardados en curso antes de borrar', async () => {
  const save = deferred<{ ok: boolean }>()
  guardar.mockReturnValueOnce(save.promise)
  const limpiar = vi.fn().mockResolvedValue({ deleted: 2 })

  function ClearForm() {
    const form = useFormularioPT(props)
    return (
      <>
        {form.confirmDialog}
        <button type="button" onClick={() => void form.handleClear(limpiar)}>Abrir limpieza</button>
        <TablasCapturaPT form={form} sampleGroups={sampleGroups} />
      </>
    )
  }

  render(<ClearForm />)
  const input = screen.getByRole('textbox', { name: 'CO nivel a dato 1' })
  fireEvent.change(input, { target: { value: '6' } })
  await act(() => vi.advanceTimersByTimeAsync(1200))
  const open = screen.getByRole('button', { name: 'Abrir limpieza' })
  fireEvent.click(open)
  expect(screen.getByRole('dialog', { name: 'Limpiar los datos de referencia' })).toBeTruthy()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancelar' })) })
  expect(limpiar).not.toHaveBeenCalled()

  fireEvent.click(open)
  fireEvent.click(screen.getByRole('button', { name: 'Limpiar datos' }))
  expect(limpiar).not.toHaveBeenCalled()
  await act(async () => save.resolve({ ok: true }))
  expect(limpiar).toHaveBeenCalledOnce()
  expect((input as HTMLInputElement).value).toBe('')
})

test.each([
  { result: { deleted: 2 }, message: 'Se eliminaron 2 registros cargados.', tone: 'text-success-strong' },
  { result: { error: 'Error de limpieza' }, message: 'Error de limpieza', tone: 'text-danger-strong' },
])('la limpieza muestra el tono correspondiente a «$message»', async ({ result, message, tone }) => {
  vi.mocked(limpiarEnviosReferenciaAction).mockResolvedValueOnce(result)
  render(<FormularioReferencia {...props} participanteEmail="ref@x" />)
  fireEvent.click(screen.getByRole('button', { name: 'Limpiar datos' }))
  await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Limpiar datos' })) })

  expect(screen.getByText(message, { selector: 'div' }).classList.contains(tone)).toBe(true)
})

test('si el CSV queda sin confirmación, exige guardar o reimportar la celda antes del envío final', async () => {
  const { result } = renderHook(() => useFormularioPT(props))
  const beforeUnload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  act(() => result.current.setImportPreview(previewB))

  await act(() => result.current.handleImportSave(() => Promise.reject(new Error('Conexión interrumpida')), () => 'Importado'))
  expect(result.current.saveStatus[keyA]).toBe('saved')
  expect(result.current.saveStatus[keyB]).toBe('error')
  expect(beforeUnload()).toBe(false)
  await act(() => result.current.handleSubmit())
  expect(enviar).not.toHaveBeenCalled()

  await act(() => result.current.handleImportSave(async () => ({ ok: true }), () => 'Importado'))
  expect(result.current.saveStatus[keyB]).toBe('saved')
  expect(result.current.canSubmit).toBe(true)
  expect(beforeUnload()).toBe(true)
})

test('adminTarget guarda, envía y reabre para el participante indicado', async () => {
  const reopening = deferred<{ ok: boolean }>()
  adminReabrir.mockReturnValueOnce(reopening.promise)
  render(<FormularioRonda {...props} adminTarget={adminTarget} participanteEmail="lab@x" />)
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'CO nivel a dato 1' })
  fireEvent.change(input, { target: { value: '5' } })
  await act(() => vi.advanceTimersByTimeAsync(1200))
  expect(adminGuardar).toHaveBeenCalledExactlyOnceWith('round', 'participante', 'a', 'group', 5, null, null, 1, 0, 1, 2, 2)
  expect(guardar).not.toHaveBeenCalled()

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Enviar informe final PT' })) })
  expect(adminEnviar).toHaveBeenCalledExactlyOnceWith('round', 'participante')
  expect(enviar).not.toHaveBeenCalled()
  expect(input.disabled).toBe(true)

  fireEvent.click(screen.getByRole('button', { name: 'Reabrir envío para corrección' }))
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Reabrir informe' })) })
  expect(adminReabrir).toHaveBeenCalledExactlyOnceWith('round', 'participante')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Reabriendo…' }).disabled).toBe(true)
  expect(input.disabled).toBe(true)

  await act(async () => reopening.resolve({ ok: true }))
  expect(input.disabled).toBe(false)
  expect(input.value).toBe('5')
})

test('reabrir ignora llamadas simultáneas y permite reintentar tras un rechazo de transporte', async () => {
  const request = deferred<void>()
  adminReabrir.mockImplementationOnce(async () => {
    await request.promise
    throw new Error('Sin conexión')
  })
  const { result } = renderHook(() => useFormularioPT({ ...props, adminTarget, envioFinalizado: true, enviadoAt: date }))
  const { rerender } = render(result.current.confirmDialog)

  const rejected = vi.fn()
  const duplicateFinished = vi.fn()
  let firstReopen!: Promise<void>
  await act(async () => {
    firstReopen = result.current.handleReopen().catch(rejected)
    void result.current.handleReopen().then(duplicateFinished, rejected)
  })
  expect(duplicateFinished).toHaveBeenCalledOnce()
  rerender(result.current.confirmDialog)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Reabrir informe' })) })
  act(() => { void result.current.handleReopen().catch(rejected) })
  rerender(result.current.confirmDialog)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(adminReabrir).toHaveBeenCalledOnce()

  await act(async () => {
    request.resolve()
    await firstReopen
  })
  expect(rejected).not.toHaveBeenCalled()
  expect(result.current.formMessage).toBe('No fue posible reabrir el informe final PT.')
  expect(result.current.submitDone).toBe(true)
  expect(result.current.submittedAt).toBe(date)

  let reopening!: Promise<void>
  act(() => { reopening = result.current.handleReopen() })
  rerender(result.current.confirmDialog)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Reabrir informe' }))
    await reopening
  })
  expect(adminReabrir).toHaveBeenCalledTimes(2)
  expect(result.current.submitDone).toBe(false)
  expect(result.current.submittedAt).toBeNull()
})
