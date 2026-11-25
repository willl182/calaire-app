import { expect, test } from 'vitest'
import type { EnvioPT, RondaPTItem, RondaPTSampleGroup } from '@/server/rondas'
import { firstPendingField, initCells, initStatus, isCellComplete, validarCelda, type CellData } from './formulario-pt'

const complete: CellData = {
  d1: '-1', d2: '', d3: ' ', meanValue: '-1,2', sdValue: '0', ux: '0', k: '2', uxExp: '0',
}

test('los datos y el promedio admiten negativos; Dato 2 y Dato 3 pueden quedar vacíos', () => {
  expect(isCellComplete(complete)).toBe(true)
  expect(validarCelda(complete)).toEqual([])
  expect(isCellComplete({ ...complete, k: '0' })).toBe(true)
})

test.each(['sdValue', 'ux', 'k', 'uxExp'] as const)('rechaza y enfoca el campo %s si es negativo', (campo) => {
  const data = { ...complete, [campo]: '-0,5' }
  expect(validarCelda(data)).toEqual([{ campo, faltante: false, mensaje: expect.stringContaining('mayor o igual a cero') }])
  expect(isCellComplete(data)).toBe(false)
  expect(firstPendingField(data)).toBe(campo)
})

test.each([
  ['d2', 'abc'],
  ['d3', '1.234,5'],
] as const)('%s invalida la celda cuando recibe %s', (campo, value) => {
  const data = { ...complete, [campo]: value }
  expect(validarCelda(data)[0]).toMatchObject({ campo, faltante: false })
  expect(isCellComplete(data)).toBe(false)
  expect(firstPendingField(data)).toBe(campo)
})

test('el foco sigue el orden de la tabla para campos faltantes o inválidos', () => {
  const data = { ...complete, d1: ' ', d3: 'mal', meanValue: '', sdValue: '-1' }
  expect(validarCelda(data).map(({ campo, faltante }) => [campo, faltante])).toEqual([
    ['d1', true], ['d3', false], ['meanValue', true], ['sdValue', false],
  ])
  expect(firstPendingField(data)).toBe('d1')
  expect(firstPendingField({ ...data, d1: '10' })).toBe('d3')
  expect(isCellComplete({ ...complete, k: '' })).toBe(false)
})

const date = '2026-11-25T12:00:00.000Z'
const items: RondaPTItem[] = ['co1', 'co2'].map((id, sort_order) => ({
  id, ronda_id: 'ronda', contaminante: 'CO', run_code: id, level_label: id, sort_order, created_at: date,
}))
const groups: RondaPTSampleGroup[] = ['a', 'b'].map((id, sort_order) => ({
  id, ronda_id: 'ronda', sample_group: id.toUpperCase(), sort_order, created_at: date,
}))
const saved: EnvioPT = {
  id: 'envio', ronda_id: 'ronda', ronda_participante_id: 'participante', pt_item_id: 'co2', sample_group_id: 'a',
  d1: -1.5, d2: 0, d3: null, mean_value: -0.75, sd_value: 1.06, ux: 0.5, ux_exp: 0, k: 0,
  draft_saved_at: date, final_submitted_at: null, updated_at: date,
}
const legacy = { ...saved, id: 'heredado', pt_item_id: 'co1', sample_group_id: 'b', k: null }
const outside = { ...saved, id: 'fuera', pt_item_id: 'fuera' }

test('initCells inicializa cada combinación y conserva los decimales y ceros guardados', () => {
  const empty = { d1: '', d2: '', d3: '', meanValue: '', sdValue: '', ux: '', k: '2', uxExp: '' }
  const populated = { d1: '-1,5', d2: '0', d3: '', meanValue: '-0,75', sdValue: '1,06', ux: '0,5', k: '0', uxExp: '0' }
  expect(initCells(items, groups, [saved, legacy, outside])).toEqual({
    'co1::a': empty, 'co1::b': { ...populated, k: '2' }, 'co2::a': populated, 'co2::b': empty,
  })
  expect(initCells(items, [], [saved])).toEqual({})
})

test('initStatus marca como guardadas solo las combinaciones con un envío inicial', () => {
  expect(initStatus(items, groups, [saved, legacy, outside])).toEqual({
    'co1::a': 'idle', 'co1::b': 'saved', 'co2::a': 'saved', 'co2::b': 'idle',
  })
  expect(initStatus([], groups, [saved])).toEqual({})
})
