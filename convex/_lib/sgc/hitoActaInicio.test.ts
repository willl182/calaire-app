import { expect, test } from 'vitest'
import { seleccionarHitoActaInicio } from './hitoActaInicio'

const hito = { codigo: 'INICIO_RONDA', estado: 'pendiente', fechaObjetivo: '2026-11-25' }
const historico = { ...hito, codigo: 'ACTA_HISTORICA', formatoRelacionado: 'F-PSEA-19' }

test('prefiere INICIO_RONDA y conserva el hito histórico como respaldo', () => {
  expect(seleccionarHitoActaInicio([historico, hito])).toBe(hito)
  expect(seleccionarHitoActaInicio([historico])).toBe(historico)
})

test('ignora hitos cancelados, no aplicables y sin fecha', () => {
  expect(seleccionarHitoActaInicio([
    { ...hito, estado: 'cancelado' },
    { ...historico, estado: 'no_aplica' },
    { ...hito, fechaObjetivo: ' ' },
  ])).toBeUndefined()
})
