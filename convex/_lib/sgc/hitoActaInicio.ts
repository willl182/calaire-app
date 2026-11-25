/** Prioriza el hito de inicio. Conserva los hitos históricos asociados al acta. */
export function seleccionarHitoActaInicio<T extends {
  codigo: string
  estado: string
  fechaObjetivo?: string | null
  formatoRelacionado?: string | null
}>(hitos: readonly T[]) {
  const vigentes = hitos.filter((hito) =>
    hito.fechaObjetivo?.trim() && !['cancelado', 'no_aplica'].includes(hito.estado))
  return vigentes.find((hito) => hito.codigo === 'INICIO_RONDA')
    ?? vigentes.find((hito) => hito.formatoRelacionado === 'F-PSEA-19')
}
