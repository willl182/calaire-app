/** Fechas de la UI SGC: se muestran como dd/mm/aaaa y se guardan como aaaa-mm-dd. */

export function isoADdMmAaaa(value?: string | null) {
  if (!value) return ''
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim())
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value
}

/** Acepta dd/mm/aaaa (o d/m/aaaa, con / - .) y devuelve aaaa-mm-dd. Vacío → ''. Inválida → null. */
export function ddMmAaaaAIso(value: string) {
  const texto = value.trim()
  if (!texto) return ''
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto)
  const match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(texto)
  const partes = iso ? [iso[3], iso[2], iso[1]] : match?.slice(1)
  if (!partes) return null
  const [dia, mes, anio] = partes.map(Number)
  const fecha = new Date(0)
  fecha.setUTCFullYear(anio, mes - 1, dia)
  if (fecha.getUTCFullYear() !== anio || fecha.getUTCMonth() !== mes - 1 || fecha.getUTCDate() !== dia) return null
  return `${String(anio).padStart(4, '0')}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`
}
