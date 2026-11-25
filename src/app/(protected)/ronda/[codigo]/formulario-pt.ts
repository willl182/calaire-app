// Lógica pura de la captura PT compartida por FormularioRonda y FormularioReferencia:
// celdas (corrida × grupo), validación decimal, completitud y estado inicial.
import { formatDecimal, isValidDecimal, toDecimal } from '@/lib/decimal'
import type { EnvioPT, RondaPTItem, RondaPTSampleGroup } from '@/server/rondas'

export type AdminPTTarget = {
  rondaParticipanteId: string
  backHref: string
}

export type CellKey = `${string}::${string}` // `${ptItemId}::${sampleGroupId}`
export type CellData = {
  d1: string
  d2: string
  d3: string
  meanValue: string
  sdValue: string
  ux: string
  k: string
  uxExp: string
}
export type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error'
export type ImportStatus = 'idle' | 'previewing' | 'ready' | 'saving' | 'saved' | 'error'
export type KMode = 'individual' | 'grupal'

export function toCellKey(ptItemId: string, sampleGroupId: string): CellKey {
  return `${ptItemId}::${sampleGroupId}`
}

export function fromCellKey(key: CellKey) {
  const [ptItemId, sampleGroupId] = key.split('::')
  return { ptItemId, sampleGroupId }
}

export function isValidNumberInput(value: string): boolean {
  return isValidDecimal(value)
}

/** Valor normalizado (coma o punto); NaN si vacío o inválido. */
export function num(value: string): number {
  return toDecimal(value) ?? NaN
}

const FIELD_RULES: Record<keyof CellData, { nombre: string; opcional?: boolean; noNegativo?: boolean }> = {
  d1: { nombre: 'Dato 1' },
  d2: { nombre: 'Dato 2', opcional: true },
  d3: { nombre: 'Dato 3', opcional: true },
  meanValue: { nombre: 'El promedio' },
  sdValue: { nombre: 'La desviación estándar', noNegativo: true },
  ux: { nombre: 'La incertidumbre estándar u(x)', noNegativo: true },
  k: { nombre: 'El factor de cobertura k', noNegativo: true },
  uxExp: { nombre: 'La incertidumbre expandida U(X)', noNegativo: true },
}

type CellIssue = { campo: keyof CellData; mensaje: string; faltante: boolean }

export function validarCelda(data: CellData): CellIssue[] {
  const issues: CellIssue[] = []
  for (const campo of Object.keys(FIELD_RULES) as (keyof CellData)[]) {
    const { nombre, opcional = false, noNegativo = false } = FIELD_RULES[campo]
    const value = data[campo]
    const faltante = value.trim() === ''
    if (faltante && opcional) continue
    const numero = num(value)
    if (!Number.isFinite(numero) || (noNegativo && numero < 0)) {
      issues.push({
        campo,
        faltante,
        mensaje: noNegativo ? `${nombre} debe ser un número mayor o igual a cero.` : `${nombre} debe ser un número válido.`,
      })
    }
  }
  return issues
}

/** Primer campo obligatorio vacío o inválido, en el orden de la tabla. */
export function firstPendingField(data: CellData): keyof CellData {
  return validarCelda(data)[0]?.campo ?? 'd1'
}

export function isCellComplete(data: CellData): boolean {
  return validarCelda(data).length === 0
}

export function initCells(
  ptItems: RondaPTItem[],
  sampleGroups: RondaPTSampleGroup[],
  envios: EnvioPT[]
): Record<CellKey, CellData> {
  const enviosMap = new Map(
    envios.map((envio) => [toCellKey(envio.pt_item_id, envio.sample_group_id), envio])
  )
  const cells = {} as Record<CellKey, CellData>

  for (const item of ptItems) {
    for (const group of sampleGroups) {
      const key = toCellKey(item.id, group.id)
      const envio = enviosMap.get(key)
      cells[key] = {
        d1: formatDecimal(envio?.d1),
        d2: formatDecimal(envio?.d2),
        d3: formatDecimal(envio?.d3),
        meanValue: envio != null ? formatDecimal(envio.mean_value) : '',
        sdValue: envio != null ? formatDecimal(envio.sd_value) : '',
        ux: formatDecimal(envio?.ux),
        k: envio?.k != null ? formatDecimal(envio.k) : '2',
        uxExp: formatDecimal(envio?.ux_exp),
      }
    }
  }

  return cells
}

export function initStatus(
  ptItems: RondaPTItem[],
  sampleGroups: RondaPTSampleGroup[],
  envios: EnvioPT[]
): Record<CellKey, SaveStatus> {
  const existing = new Set(envios.map((envio) => toCellKey(envio.pt_item_id, envio.sample_group_id)))
  const status = {} as Record<CellKey, SaveStatus>

  for (const item of ptItems) {
    for (const group of sampleGroups) {
      const key = toCellKey(item.id, group.id)
      status[key] = existing.has(key) ? 'saved' : 'idle'
    }
  }

  return status
}
