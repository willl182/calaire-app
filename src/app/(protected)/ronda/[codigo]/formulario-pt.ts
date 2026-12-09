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

/** El participante puede escribir NA en la incertidumbre; se guarda como dato faltante. */
export function isNA(value: string): boolean {
  return value.trim().toUpperCase() === 'NA'
}

/** Incertidumbre a guardar: null si es NA (solo cuando el formulario lo permite). */
export function uncertaintyValue(value: string, permiteNA: boolean): number | null {
  return permiteNA && isNA(value) ? null : num(value)
}

function isValidUncertainty(value: string, permiteNA: boolean): boolean {
  if (permiteNA && isNA(value)) return true
  return isValidNumberInput(value) && num(value) >= 0
}

export function getCellIssue(data: CellData, permiteNA = false): string | null {
  const fields = [['Dato 1', data.d1], ['Dato 2', data.d2], ['Dato 3', data.d3]] as const

  for (const [label, field] of fields) {
    if (field.trim() !== '' && !isValidNumberInput(field)) {
      return `${label} debe ser un número válido.`
    }
  }
  if (data.meanValue.trim() !== '' && !isValidNumberInput(data.meanValue)) {
    return 'El promedio debe ser un número válido.'
  }
  if (data.sdValue.trim() !== '' && (!isValidNumberInput(data.sdValue) || num(data.sdValue) < 0)) {
    return 'La desviación estándar debe ser ≥ 0.'
  }
  if (data.ux.trim() !== '' && !isValidUncertainty(data.ux, permiteNA)) {
    return permiteNA
      ? 'La incertidumbre estándar u(x) debe ser ≥ 0, o NA si no se reporta.'
      : 'La incertidumbre estándar u(x) debe ser ≥ 0.'
  }
  if (data.k.trim() !== '' && (!isValidNumberInput(data.k) || num(data.k) < 0)) {
    return 'El factor de cobertura k debe ser ≥ 0.'
  }
  if (data.uxExp.trim() !== '' && !isValidUncertainty(data.uxExp, permiteNA)) {
    return permiteNA
      ? 'La incertidumbre expandida U(X) debe ser ≥ 0, o NA si no se reporta.'
      : 'La incertidumbre expandida U(X) debe ser ≥ 0.'
  }
  if (permiteNA && data.ux.trim() !== '' && data.uxExp.trim() !== '' && isNA(data.ux) !== isNA(data.uxExp)) {
    return 'Si no reporta incertidumbre, escriba NA tanto en u(x) como en U(X).'
  }
  return null
}

export const FIELD_ORDER = ['d1', 'd2', 'd3', 'meanValue', 'sdValue', 'ux', 'k', 'uxExp'] as const
export const REQUIRED_FIELDS = new Set<string>(['d1', 'meanValue', 'sdValue', 'ux', 'k', 'uxExp'])

/** Primer campo vacío obligatorio o inválido, para llevar el foco desde "Faltan N celdas". */
export function firstPendingField(data: CellData, permiteNA = false): (typeof FIELD_ORDER)[number] {
  for (const field of FIELD_ORDER) {
    const value = data[field]
    if (value.trim() === '') {
      if (REQUIRED_FIELDS.has(field)) return field
      continue
    }
    if (permiteNA && (field === 'ux' || field === 'uxExp') && isNA(value)) continue
    if (!isValidNumberInput(value)) return field
  }
  return 'd1'
}

export function isCellComplete(data: CellData, permiteNA = false): boolean {
  // Solo d1 es obligatorio. d2 y d3 pueden quedar vacios (NA) y se guardan como
  // null; no participan en ningun calculo.
  return (
    isValidNumberInput(data.d1) &&
    isValidNumberInput(data.meanValue) &&
    isValidNumberInput(data.sdValue) &&
    num(data.sdValue) >= 0 &&
    isValidUncertainty(data.ux, permiteNA) &&
    isValidNumberInput(data.k) &&
    num(data.k) >= 0 &&
    isValidUncertainty(data.uxExp, permiteNA) &&
    (!permiteNA || isNA(data.ux) === isNA(data.uxExp))
  )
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
        ux: envio != null && envio.ux == null ? 'NA' : formatDecimal(envio?.ux),
        k: envio?.k != null ? formatDecimal(envio.k) : '2',
        uxExp: envio != null && envio.ux_exp == null ? 'NA' : formatDecimal(envio?.ux_exp),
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
