import { inferirMimeType, urlSubidaArchivo } from '@/lib/archivos'

// F1: cliente de subida por trozos. Envía cada trozo a nuestro route handler
// (nunca a Drive) y reanuda desde lo que el servidor confirma.

export type InicioSubida = { uploadId: string; tamanoTrozo: number }
export type ResultadoInicio = InicioSubida | { error: string }
export type SubidaCompleta = { archivoId: string; url: string }

export class SubidaError extends Error {}

export const ESPERA_REINTENTO_BASE_MS = 300
export const ESPERA_REINTENTO_MAX_MS = 4_000

type Opciones = {
  /** Debe llamar a `iniciarSubida` en el servidor (server action) con el destino ya decidido. */
  iniciar: (meta: { nombre: string; mimeType: string; tamano: number }) => Promise<ResultadoInicio>
  onProgreso?: (enviados: number, total: number) => void
  /** Se llama si la subida se cancela tras crearse el pendiente (incluso si `iniciar` resuelve después). */
  onCancelarPendiente?: (uploadId: string) => void
  signal?: AbortSignal
  fetchImpl?: typeof fetch
  reintentos?: number
  /** Espera entre reintentos (inyectable para pruebas). Debe respetar `signal`. */
  esperar?: (ms: number, signal?: AbortSignal) => Promise<void>
}

function esperarConAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new SubidaError('Subida cancelada.'))
  return new Promise<void>((resolve, reject) => {
    const alAbortar = () => {
      clearTimeout(timer)
      reject(new SubidaError('Subida cancelada.'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', alAbortar)
      resolve()
    }, ms)
    signal?.addEventListener('abort', alAbortar, { once: true })
  })
}

function esperarInicioConCancelacion(
  promesa: Promise<ResultadoInicio>,
  signal: AbortSignal | undefined,
  descartar: (uploadId: string) => void,
): Promise<ResultadoInicio> {
  if (!signal) return promesa
  const descartarSiResuelve = () => {
    void promesa.then(
      (res) => {
        if (res && !('error' in res)) descartar(res.uploadId)
      },
      () => undefined,
    )
  }
  if (signal.aborted) {
    descartarSiResuelve()
    return Promise.reject(new SubidaError('Subida cancelada.'))
  }
  return new Promise<ResultadoInicio>((resolve, reject) => {
    let terminado = false
    const alAbortar = () => {
      if (terminado) return
      terminado = true
      descartarSiResuelve()
      reject(new SubidaError('Subida cancelada.'))
    }
    signal.addEventListener('abort', alAbortar, { once: true })
    promesa.then(
      (valor) => {
        signal.removeEventListener('abort', alAbortar)
        if (terminado) return
        terminado = true
        resolve(valor)
      },
      (error) => {
        signal.removeEventListener('abort', alAbortar)
        if (terminado) return
        terminado = true
        reject(error)
      },
    )
  })
}

export async function subirArchivoEnTrozos(archivo: Blob & { name?: string; type: string }, opciones: Opciones): Promise<SubidaCompleta> {
  const fetchImpl = opciones.fetchImpl ?? fetch
  const esperar = opciones.esperar ?? esperarConAbort
  const total = archivo.size
  const nombre = archivo.name ?? 'archivo'

  if (opciones.signal?.aborted) throw new SubidaError('Subida cancelada.')

  let descartado = false
  const descartarPendiente = (uploadId: string) => {
    if (descartado) return
    descartado = true
    opciones.onCancelarPendiente?.(uploadId)
  }

  const inicioPromesa = opciones.iniciar({ nombre, mimeType: inferirMimeType(nombre, archivo.type), tamano: total })
  const inicio = await esperarInicioConCancelacion(inicioPromesa, opciones.signal, descartarPendiente)
  if ('error' in inicio) throw new SubidaError(inicio.error)
  const { uploadId, tamanoTrozo } = inicio

  const lanzarSiCancelada = () => {
    if (opciones.signal?.aborted) {
      descartarPendiente(uploadId)
      throw new SubidaError('Subida cancelada.')
    }
  }
  lanzarSiCancelada()

  async function leerCuerpoError(respuesta: Response) {
    try {
      const cuerpo = (await respuesta.json()) as { error?: string; recibidos?: number } | null
      lanzarSiCancelada()
      return cuerpo ?? {}
    } catch (error) {
      if (error instanceof SubidaError) throw error
      lanzarSiCancelada()
      return {}
    }
  }

  async function esperarReintento(intento: number) {
    const ms = Math.min(ESPERA_REINTENTO_BASE_MS * 2 ** (intento - 1), ESPERA_REINTENTO_MAX_MS)
    try {
      await esperar(ms, opciones.signal)
    } catch (error) {
      lanzarSiCancelada()
      throw error
    }
    lanzarSiCancelada()
  }

  let enviados = 0
  let fallos = 0
  const maxReintentos = opciones.reintentos ?? 3
  // F4 (#9): tope absoluto de peticiones; `fallos` solo se reinicia cuando hay avance real.
  const maxPeticiones = Math.ceil(total / tamanoTrozo) * (maxReintentos + 2) + 4
  let peticiones = 0
  opciones.onProgreso?.(0, total)
  while (enviados < total) {
    if (++peticiones > maxPeticiones) throw new SubidaError('La subida no avanza. Intente de nuevo.')
    lanzarSiCancelada()
    const trozo = archivo.slice(enviados, Math.min(enviados + tamanoTrozo, total))
    let respuesta: Response
    try {
      respuesta = await fetchImpl(urlSubidaArchivo(uploadId), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Inicio-Trozo': String(enviados),
          ...(fallos > 0 ? { 'X-Reintento-Trozo': '1' } : {}),
        },
        body: trozo,
        signal: opciones.signal,
      })
    } catch {
      lanzarSiCancelada()
      if (++fallos > maxReintentos) throw new SubidaError('Se perdió la conexión durante la subida. Intente de nuevo.')
      await esperarReintento(fallos)
      continue
    }
    if (respuesta.status === 409) {
      // El servidor conoce el progreso real: reanudar desde ahí.
      const { recibidos } = await leerCuerpoError(respuesta)
      if (typeof recibidos !== 'number' || recibidos < 0 || recibidos > total || ++fallos > maxReintentos) throw new SubidaError('No fue posible continuar la subida.')
      enviados = recibidos
      continue
    }
    if (respuesta.status === 410) {
      // Sesión caducada: no tiene sentido reintentar.
      const { error } = await leerCuerpoError(respuesta)
      throw new SubidaError(error ?? 'La sesión de subida caducó. Seleccione el archivo de nuevo.')
    }
    if (!respuesta.ok) {
      const { error } = await leerCuerpoError(respuesta)
      if (respuesta.status >= 500 && ++fallos <= maxReintentos) {
        await esperarReintento(fallos)
        continue
      }
      throw new SubidaError(error ?? 'No fue posible subir el archivo.')
    }
    let cuerpo: { completo: boolean; recibidos?: number; archivoId?: string; url?: string }
    try {
      cuerpo = (await respuesta.json()) as { completo: boolean; recibidos?: number; archivoId?: string; url?: string }
      lanzarSiCancelada()
    } catch (error) {
      if (error instanceof SubidaError) throw error
      lanzarSiCancelada()
      if (++fallos > maxReintentos) throw new SubidaError('Se perdió la conexión durante la subida. Intente de nuevo.')
      await esperarReintento(fallos)
      continue
    }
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
