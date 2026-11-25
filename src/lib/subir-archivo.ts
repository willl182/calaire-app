import { inferirMimeType, urlSubidaArchivo } from '@/lib/archivos'

// F1: cliente de subida por trozos. Envía cada trozo a nuestro route handler
// (nunca a Drive) y reanuda desde lo que el servidor confirma.

export type InicioSubida = { uploadId: string; tamanoTrozo: number }
export type ResultadoInicio = InicioSubida | { error: string }
export type SubidaCompleta = { archivoId: string; url: string }

export class SubidaError extends Error {}

type Opciones = {
  /** Debe llamar a `iniciarSubida` en el servidor (server action) con el destino ya decidido. */
  iniciar: (meta: { nombre: string; mimeType: string; tamano: number }) => Promise<ResultadoInicio>
  onProgreso?: (enviados: number, total: number) => void
  signal?: AbortSignal
  fetchImpl?: typeof fetch
  reintentos?: number
}

async function leerError(respuesta: Response) {
  const cuerpo = (await respuesta.json().catch(() => null)) as { error?: string; recibidos?: number } | null
  return cuerpo ?? {}
}

export async function subirArchivoEnTrozos(archivo: Blob & { name?: string; type: string }, opciones: Opciones): Promise<SubidaCompleta> {
  const fetchImpl = opciones.fetchImpl ?? fetch
  const total = archivo.size
  const nombre = archivo.name ?? 'archivo'
  const inicio = await opciones.iniciar({ nombre, mimeType: inferirMimeType(nombre, archivo.type), tamano: total })
  if ('error' in inicio) throw new SubidaError(inicio.error)

  let enviados = 0
  let fallos = 0
  const maxReintentos = opciones.reintentos ?? 3
  // F4 (#9): tope absoluto de peticiones; `fallos` solo se reinicia cuando hay avance real.
  const maxPeticiones = Math.ceil(total / inicio.tamanoTrozo) * (maxReintentos + 2) + 4
  let peticiones = 0
  opciones.onProgreso?.(0, total)
  while (enviados < total) {
    if (++peticiones > maxPeticiones) throw new SubidaError('La subida no avanza. Intente de nuevo.')
    if (opciones.signal?.aborted) throw new SubidaError('Subida cancelada.')
    const trozo = archivo.slice(enviados, Math.min(enviados + inicio.tamanoTrozo, total))
    let respuesta: Response
    try {
      respuesta = await fetchImpl(urlSubidaArchivo(inicio.uploadId), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Inicio-Trozo': String(enviados) },
        body: trozo,
        signal: opciones.signal,
      })
    } catch {
      if (opciones.signal?.aborted) throw new SubidaError('Subida cancelada.')
      if (++fallos > maxReintentos) throw new SubidaError('Se perdió la conexión durante la subida. Intente de nuevo.')
      continue
    }
    if (respuesta.status === 409) {
      // El servidor conoce el progreso real: reanudar desde ahí.
      const { recibidos } = await leerError(respuesta)
      if (typeof recibidos !== 'number' || recibidos < 0 || recibidos > total || ++fallos > maxReintentos) throw new SubidaError('No fue posible continuar la subida.')
      enviados = recibidos
      continue
    }
    if (respuesta.status === 410) {
      // Sesión caducada: no tiene sentido reintentar.
      const { error } = await leerError(respuesta)
      throw new SubidaError(error ?? 'La sesión de subida caducó. Seleccione el archivo de nuevo.')
    }
    if (!respuesta.ok) {
      const { error } = await leerError(respuesta)
      if (respuesta.status >= 500 && ++fallos <= maxReintentos) continue
      throw new SubidaError(error ?? 'No fue posible subir el archivo.')
    }
    const cuerpo = (await respuesta.json()) as { completo: boolean; recibidos?: number; archivoId?: string; url?: string }
    if (cuerpo.completo && cuerpo.archivoId && cuerpo.url) {
      opciones.onProgreso?.(total, total)
      return { archivoId: cuerpo.archivoId, url: cuerpo.url }
    }
    const nuevo = cuerpo.recibidos ?? enviados + trozo.size
    if (nuevo > enviados) fallos = 0
    else if (++fallos > maxReintentos) throw new SubidaError('La subida no avanza. Intente de nuevo.')
    enviados = nuevo
    opciones.onProgreso?.(enviados, total)
  }
  throw new SubidaError('La subida terminó sin confirmación del servidor.')
}
