import assert from 'node:assert/strict'
import { test } from 'vitest'

import { getCellIssue, isCellComplete, uncertaintyValue, type CellData } from './formulario-pt'

const base: CellData = {
  d1: '8,04', d2: '8,05', d3: '8,06', meanValue: '8,05', sdValue: '0,01', ux: 'NA', k: '2', uxExp: 'NA',
}

test('participante: NA en la incertidumbre completa la celda y se guarda como null', () => {
  assert.equal(getCellIssue(base, true), null)
  assert.equal(isCellComplete(base, true), true)
  assert.equal(isCellComplete({ ...base, ux: 'na', uxExp: ' NA ' }, true), true)
  assert.equal(uncertaintyValue('NA', true), null)
  assert.equal(uncertaintyValue('0,02', true), 0.02)
})

test('participante: incertidumbre vacia o NA en un solo campo no completa la celda', () => {
  assert.equal(isCellComplete({ ...base, ux: '', uxExp: '' }, true), false)
  assert.equal(isCellComplete({ ...base, ux: '0,02' }, true), false)
  assert.notEqual(getCellIssue({ ...base, ux: '0,02' }, true), null)
})

test('referencia: NA en la incertidumbre no se acepta', () => {
  assert.equal(isCellComplete(base), false)
  assert.notEqual(getCellIssue(base), null)
  assert.equal(isCellComplete({ ...base, ux: '0,006', uxExp: '0,012' }), true)
})
