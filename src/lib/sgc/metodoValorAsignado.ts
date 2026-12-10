// Métodos de determinación del valor asignado disponibles en pt_app (P-PSEA-07, P-PSEA-01).
// El acta de inicio F-PSEA-19 declara el método elegido para la ronda.

export const METODOS_VALOR_ASIGNADO = ['referencia', 'consenso_made', 'consenso_niqr', 'algoritmo_a', 'expertos'] as const

export type MetodoValorAsignado = (typeof METODOS_VALOR_ASIGNADO)[number]

/** Las actas creadas antes de existir el campo usan el método de referencia. */
export const METODO_VALOR_ASIGNADO_POR_DEFECTO: MetodoValorAsignado = 'referencia'

export const ETIQUETA_METODO_VALOR_ASIGNADO: Record<MetodoValorAsignado, string> = {
  referencia: 'Método 1 · Referencia',
  consenso_made: 'Método 2a · Consenso MADe',
  consenso_niqr: 'Método 2b · Consenso nIQR',
  algoritmo_a: 'Método 3 · Algoritmo A',
  expertos: 'Método 4 · Expertos',
}

/** Texto que se imprime en la sección «Metodo de determinacion del valor asignado» del acta. */
export const TEXTO_METODO_VALOR_ASIGNADO: Record<MetodoValorAsignado, string> = {
  referencia:
    'Metodo 1, referencia. El valor asignado (xpt) de cada nivel de concentracion es la media de las mediciones del analizador de referencia de Calaire durante el periodo de medicion establecido, calculada a partir de 3 promedios de una hora. Su incertidumbre expandida (k = 2) combina la incertidumbre del instrumento de referencia y la debida a la falta de homogeneidad del item.',
  consenso_made:
    'Metodo 2a, consenso. El valor asignado (xpt) de cada nivel de concentracion es la mediana de los resultados de los participantes, y la desviacion estandar para la evaluacion de la aptitud (sigma_pt) se estima con la MADe (desviacion absoluta mediana escalada), segun la ISO 13528:2022. La incertidumbre de xpt se estima a partir de la dispersion de los resultados y del numero de participantes.',
  consenso_niqr:
    'Metodo 2b, consenso. El valor asignado (xpt) de cada nivel de concentracion es la mediana de los resultados de los participantes, y la desviacion estandar para la evaluacion de la aptitud (sigma_pt) se estima con el nIQR (rango intercuartilico normalizado), segun la ISO 13528:2022. La incertidumbre de xpt se estima a partir de la dispersion de los resultados y del numero de participantes.',
  algoritmo_a:
    'Metodo 3, algoritmo A. El valor asignado (xpt) de cada nivel de concentracion es la media robusta de los resultados de los participantes calculada con el algoritmo A de la ISO 13528:2022, y sigma_pt es la desviacion estandar robusta del mismo algoritmo. La incertidumbre de xpt se estima a partir de esa desviacion y del numero de participantes.',
  expertos:
    'Metodo 4, expertos. El valor asignado (xpt) de cada nivel de concentracion es el valor de referencia medido por el analizador de Calaire; su incertidumbre u(xpt) y sigma_pt se calculan con las ecuaciones operativas de expertos definidas en P-PSEA-07.',
}

export function metodoValorAsignadoValido(value: unknown): value is MetodoValorAsignado {
  return typeof value === 'string' && (METODOS_VALOR_ASIGNADO as readonly string[]).includes(value)
}
