import { fetchQuery } from 'convex/nextjs'
import { api } from '@/convex/_generated/api'
import type { Id } from '@/convex/_generated/dataModel'
import { getConvexToken } from '@/server/convex'
import type { EquiposExport, EstadoAutomatico, HitosExport } from '../../../convex/sgc/autollenado'

export type { EquiposExport, EstadoAutomatico, HitosExport } from '../../../convex/sgc/autollenado'

/**
 * B2: exportaciones de documentos autollenados. Se generan como CSV compatible con Excel
 * (BOM UTF-8, separador `;`): no hay libreria XLSX en las dependencias.
 */

const csvCell = (value: unknown) => {
  const text = String(value ?? '')
  return /[;"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function buildCsv(headers: string[], rows: unknown[][]) {
  return '﻿' + [headers, ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n') + '\r\n'
}

/** F-PSEA-01 (calendario global) o F-PSEA-02 (cronograma detallado), desde los hitos. */
export function buildHitosCsv(data: HitosExport, formato: 'F-PSEA-01' | 'F-PSEA-02') {
  const rows = formato === 'F-PSEA-01' ? data.calendario : data.cronograma
  return buildCsv(
    ['Ronda', 'Fase', 'Codigo', 'Hito', 'Fecha objetivo', 'Fecha real', 'Estado', 'Responsable', 'Formato relacionado', 'Notas'],
    rows.map((h) => [data.rondaCodigo, h.fase, h.codigo, h.nombre, h.fechaObjetivo, h.fechaReal, h.estado, h.responsable, h.formatoRelacionado, h.notas])
  )
}

/** F-PSEA-04: equipos e instrumentos exportados de las fichas F-PSEA-03 enviadas. */
export function buildEquiposCsv(data: EquiposExport) {
  return buildCsv(
    ['Ronda', 'Codigo participante', 'Laboratorio', 'Tipo', 'Analito / equipo', 'Fabricante / modelo', 'Numero de serie', 'Metodo EPA', 'Ultima calibracion', 'Incertidumbre declarada', 'Unidad de salida', 'Cantidad'],
    data.equipos.map((e) => [data.rondaCodigo, e.participantCode, e.laboratorio, e.tipo, e.descripcion, e.fabricanteModelo, e.numeroSerie, e.metodoEpa, e.fechaUltimaCalibracion, e.incertidumbreDeclarada, e.unidadSalida, e.cantidad])
  )
}

/** Columnas de la tabla de instrumentación que lee pt_app («Generación de informes»). */
export const PT_APP_EQUIPOS_COLUMNAS = ['Codigo_Lab', 'Analizador_SO2', 'Analizador_CO', 'Analizador_O3', 'Analizador_NO_NO2'] as const
/** Código con el que pt_app muestra al laboratorio de referencia en el informe. */
export const PT_APP_CODIGO_REFERENCIA = 'REFERENCIA'

type ColumnaAnalizador = Exclude<(typeof PT_APP_EQUIPOS_COLUMNAS)[number], 'Codigo_Lab'>

/** Ubica el analito declarado en la ficha (p. ej. "O3", "NO/NO2", "NOx") en su columna de pt_app. */
export function columnaAnalizadorPtApp(analito: string): ColumnaAnalizador | null {
  const a = analito.toUpperCase().replace(/[\s₂₃]/g, (c) => (c === '₂' ? '2' : c === '₃' ? '3' : ''))
  if (a === 'O3' || a === 'OZONO') return 'Analizador_O3'
  if (a === 'SO2') return 'Analizador_SO2'
  if (a === 'CO') return 'Analizador_CO'
  if (/^(NO|NO2|NOX|NO\/NO2|NO-NO2|NO_NO2|NO\/NOX|NO\/NO2\/NOX)$/.test(a)) return 'Analizador_NO_NO2'
  return null
}

/**
 * Tabla de instrumentación para pt_app desde los analizadores de las fichas F-PSEA-03 enviadas:
 * una fila por laboratorio y una columna por analito con equipos declarados. Va separada por comas y SIN BOM porque
 * pt_app la lee con read.csv y, con BOM, no reconoce la columna Codigo_Lab.
 */
export function buildEquiposPtAppCsv(data: EquiposExport, codigosReferencia: ReadonlySet<string>) {
  const filas = new Map<string, Record<ColumnaAnalizador, string[]>>()
  for (const e of data.equipos) {
    const fila = filas.get(e.participantCode) ?? { Analizador_SO2: [], Analizador_CO: [], Analizador_O3: [], Analizador_NO_NO2: [] }
    filas.set(e.participantCode, fila)
    if (e.tipo !== 'analizador') continue
    const columna = columnaAnalizadorPtApp(e.descripcion)
    if (columna && e.fabricanteModelo && !fila[columna].includes(e.fabricanteModelo)) fila[columna].push(e.fabricanteModelo)
  }
  const celda = (value: string) => `"${value.replaceAll('"', '""')}"`
  const ordenadas = [...filas.entries()].sort(([a], [b]) =>
    Number(codigosReferencia.has(b)) - Number(codigosReferencia.has(a)) || a.localeCompare(b)
  )
  // Solo los analitos con algún equipo declarado: pt_app muestra «NA» en las columnas vacías
  // y su plantilla de informe acepta que falten (select(any_of(...))).
  const columnas = (PT_APP_EQUIPOS_COLUMNAS.slice(1) as ColumnaAnalizador[]).filter((c) => ordenadas.some(([, fila]) => fila[c].length > 0))
  const lineas = ordenadas.map(([codigo, fila]) =>
    [codigosReferencia.has(codigo) ? PT_APP_CODIGO_REFERENCIA : codigo, ...columnas.map((c) => fila[c].join(' / '))].map(celda).join(','))
  return [['Codigo_Lab', ...columnas].map(celda).join(','), ...lineas].join('\n') + '\n'
}

export async function getHitosExportSgc(rondaId: string): Promise<HitosExport | null> {
  const token = await getConvexToken('operar SGC')
  return fetchQuery(api.sgc.index.getHitosExport, { rondaId: rondaId as Id<'rondas'> }, { token })
}

export async function getEquiposExportSgc(rondaId: string): Promise<EquiposExport | null> {
  const token = await getConvexToken('operar SGC')
  return fetchQuery(api.sgc.index.getEquiposExport, { rondaId: rondaId as Id<'rondas'> }, { token })
}

/** `estadoAutomatico(rondaId, codigo)`: F-03/F-04 cumplido automatico; F-05 "datos listos". */
export async function estadoAutomaticoSgc(rondaId: string, codigo: string): Promise<EstadoAutomatico> {
  const token = await getConvexToken('operar SGC')
  return fetchQuery(api.sgc.index.getEstadoAutomatico, { rondaId: rondaId as Id<'rondas'>, codigo }, { token })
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
