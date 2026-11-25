import { expect, test } from 'vitest'
import { firstPendingField, isCellComplete, validarCelda, type CellData } from './formulario-pt'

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
