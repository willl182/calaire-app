import { api } from '@/convex/_generated/api'
import type { Id } from '@/convex/_generated/dataModel'
import { authedQuery } from '@/server/convex'
import type { EquiposExport, EstadoAutomatico, HitosExport } from '../../../convex/sgc/autollenado'

export type { EquiposExport, EstadoAutomatico, HitosExport } from '../../../convex/sgc/autollenado'

/**
 * B2: exportaciones de documentos autollenados. Se generan como CSV compatible con Excel
 * (BOM UTF-8, separador `;`): no hay libreria XLSX en las dependencias.
 */

const csvCell = (value: unknown) => {
  const raw = String(value ?? '')
  const text = /^[=+@\-\t\r]/.test(raw) ? `'${raw}` : raw
  return /[;"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function buildCsv(headers: string[], rows: unknown[][]) {
  return '﻿' + [headers, ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n') + '\r\n'
}

/** F-PSEA-01 (calendario global) o F-PSEA-02 (cronograma detallado), desde los hitos. */
export function buildHitosCsv(data: HitosExport, formato: 'F-PSEA-01' | 'F-PSEA-02') {
  const rows = formato === 'F-PSEA-01' ? data.calendario : data.cronograma
  return buildCsv(
    ['Ronda', 'Fase', 'Código', 'Hito', 'Fecha objetivo', 'Fecha real', 'Estado', 'Responsable', 'Formato relacionado', 'Notas'],
    rows.map((h) => [data.rondaCodigo, h.fase, h.codigo, h.nombre, h.fechaObjetivo, h.fechaReal, h.estado, h.responsable, h.formatoRelacionado, h.notas])
  )
}

/** F-PSEA-04: equipos e instrumentos exportados de las fichas F-PSEA-03 enviadas. */
export function buildEquiposCsv(data: EquiposExport) {
  return buildCsv(
    ['Ronda', 'Código participante', 'Laboratorio', 'Tipo', 'Analito / equipo', 'Fabricante / modelo', 'Número de serie', 'Método EPA', 'Última calibración', 'Incertidumbre declarada', 'Unidad de salida', 'Cantidad'],
    data.equipos.map((e) => [data.rondaCodigo, e.participantCode, e.laboratorio, e.tipo, e.descripcion, e.fabricanteModelo, e.numeroSerie, e.metodoEpa, e.fechaUltimaCalibracion, e.incertidumbreDeclarada, e.unidadSalida, e.cantidad])
  )
}

export async function getHitosExportSgc(rondaId: string): Promise<HitosExport | null> {
  return authedQuery(api.sgc.index.getHitosExport, { rondaId: rondaId as Id<'rondas'> })
}

export async function getEquiposExportSgc(rondaId: string): Promise<EquiposExport | null> {
  return authedQuery(api.sgc.index.getEquiposExport, { rondaId: rondaId as Id<'rondas'> })
}

/** `estadoAutomatico(rondaId, codigo)`: F-03/F-04 cumplido automatico; F-05 "datos listos". */
export async function estadoAutomaticoSgc(rondaId: string, codigo: string): Promise<EstadoAutomatico> {
  return authedQuery(api.sgc.index.getEstadoAutomatico, { rondaId: rondaId as Id<'rondas'>, codigo })
}

/** Exportacion lista para descargar (para una ruta/accion de C1). */
export async function exportarDocumentoAutollenadoSgc(rondaId: string, codigo: string) {
  const c = codigo.trim().toUpperCase()
  if (c === 'F-PSEA-01' || c === 'F-PSEA-02') {
    const data = await getHitosExportSgc(rondaId)
    return data ? { fileName: `${c}_${data.rondaCodigo}.csv`, contentType: 'text/csv; charset=utf-8', body: buildHitosCsv(data, c) } : null
  }
  if (c === 'F-PSEA-04') {
    const data = await getEquiposExportSgc(rondaId)
    return data ? { fileName: `${c}_${data.rondaCodigo}.csv`, contentType: 'text/csv; charset=utf-8', body: buildEquiposCsv(data) } : null
  }
  return null
}
