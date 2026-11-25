import 'server-only'
import { getRonda } from '@/server/rondas/rondas'

// F2: rutas legibles de carpetas en Drive para los archivos de la aplicación.
// `raíz / Archivos de la aplicación / Rondas / <código> / ...segmentos`.

export async function rutaDeRonda(rondaId: string, ...segmentos: string[]): Promise<string[]> {
  const ronda = await getRonda(rondaId).catch(() => null)
  return ['Rondas', ronda?.codigo ?? rondaId, ...segmentos]
}

export function rutaTransversal(...segmentos: string[]): string[] {
  return ['Transversal', ...segmentos]
}
