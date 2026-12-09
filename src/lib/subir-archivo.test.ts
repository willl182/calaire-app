import { describe, expect, test, vi } from 'vitest'
import { ESPERA_REINTENTO_BASE_MS, ESPERA_REINTENTO_MAX_MS, SubidaError, subirArchivoEnTrozos } from './subir-archivo'

const KiB = 1024
function archivo(tamano: number) {
  return Object.assign(new Blob([new Uint8Array(tamano)], { type: 'application/pdf' }), { name: 'informe.pdf' })
}

describe('subirArchivoEnTrozos', () => {
  test('trocea, informa progreso y devuelve la URL propia', async () => {
    const inicios: string[] = []
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe('/api/archivos/subidas/up1')
      const inicio = Number(new Headers(init?.headers).get('x-inicio-trozo'))
      inicios.push(String(inicio))
      const fin = inicio + (init?.body as Blob).size
      return fin >= 600 * KiB ? Response.json({ completo: true, archivoId: 'up1', url: '/api/archivos/up1' }) : Response.json({ completo: false, recibidos: fin })
    })
    const progreso: number[] = []
    const r = await subirArchivoEnTrozos(archivo(600 * KiB), {
      iniciar: async (meta) => {
        expect(meta).toEqual({ nombre: 'informe.pdf', mimeType: 'application/pdf', tamano: 600 * KiB })
        return { uploadId: 'up1', tamanoTrozo: 256 * KiB }
      },
      onProgreso: (e) => progreso.push(e),
      fetchImpl: fetchImpl as typeof fetch,
    })
    expect(r).toEqual({ archivoId: 'up1', url: '/api/archivos/up1' })
    expect(inicios).toEqual(['0', String(256 * KiB), String(512 * KiB)])
    expect(progreso).toEqual([0, 256 * KiB, 512 * KiB, 600 * KiB])
  })

  test('409 reanuda desde lo que confirmó el servidor', async () => {
    let llamadas = 0
    const fetchImpl = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => {
      llamadas++
      const inicio = Number(new Headers(init?.headers).get('x-inicio-trozo'))
      if (llamadas === 1) return Response.json({ completo: false, recibidos: 256 * KiB })
      if (llamadas === 2) return Response.json({ error: 'x', recibidos: 256 * KiB }, { status: 409 })
      expect(inicio).toBe(256 * KiB)
      return Response.json({ completo: true, archivoId: 'up', url: '/api/archivos/up' })
    })
    await subirArchivoEnTrozos(archivo(300 * KiB), { iniciar: async () => ({ uploadId: 'up', tamanoTrozo: 256 * KiB }), fetchImpl: fetchImpl as typeof fetch })
    expect(llamadas).toBe(3)
  })

  test('errores del servidor llegan en español; el inicio rechazado no sube nada', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ error: 'Este tipo de archivo no está permitido.' }, { status: 415 }))
    await expect(subirArchivoEnTrozos(archivo(10), { iniciar: async () => ({ uploadId: 'u', tamanoTrozo: 256 * KiB }), fetchImpl: fetchImpl as typeof fetch })).rejects.toThrow('no está permitido')
    const nada = vi.fn()
    await expect(subirArchivoEnTrozos(archivo(10), { iniciar: async () => ({ error: 'Sin permiso.' }), fetchImpl: nada as typeof fetch })).rejects.toThrow('Sin permiso.')
    expect(nada).not.toHaveBeenCalled()
  })

  test('F4 #9: sin avance (el servidor repite «recibidos») se detiene tras los reintentos', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ completo: false, recibidos: 0 }))
    await expect(
      subirArchivoEnTrozos(archivo(600 * KiB), { iniciar: async () => ({ uploadId: 'up1', tamanoTrozo: 256 * KiB }), fetchImpl: fetchImpl as unknown as typeof fetch, reintentos: 2 }),
    ).rejects.toThrow(/no avanza/)
    expect(fetchImpl.mock.calls.length).toBeLessThanOrEqual(4)
  })

  test('F4 #10: 410 (sesión caducada) no se reintenta ni espera', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ error: 'La sesión de subida caducó. Seleccione el archivo de nuevo.' }, { status: 410 }))
    const esperar = vi.fn(async () => undefined)
    await expect(
      subirArchivoEnTrozos(archivo(10), { iniciar: async () => ({ uploadId: 'up1', tamanoTrozo: 256 * KiB }), fetchImpl: fetchImpl as unknown as typeof fetch, esperar }),
    ).rejects.toThrow(/caducó/)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(esperar).not.toHaveBeenCalled()
  })

  test('F4: .md sin tipo del navegador se inicia como text/markdown', async () => {
    const md = Object.assign(new Blob(['# x'], { type: '' }), { name: 'P-PSEA-01.md' })
    const iniciar = vi.fn(async () => ({ error: 'parar' }))
    await expect(subirArchivoEnTrozos(md, { iniciar })).rejects.toThrow('parar')
    expect(iniciar).toHaveBeenCalledWith({ nombre: 'P-PSEA-01.md', mimeType: 'text/markdown', tamano: 3 })
  })

  test('5xx reintenta con espera exponencial acotada y se recupera si el siguiente intento responde 200', async () => {
    const esperas: number[] = []
    let intento = 0
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      intento++
      expect(new Headers(init?.headers).get('x-reintento-trozo')).toBe(intento === 1 ? null : '1')
      if (intento <= 5) return Response.json({ error: 'Temporal' }, { status: 502 })
      return Response.json({ completo: true, archivoId: 'arch123456789', url: '/api/archivos/arch123456789' })
    })
    const res = await subirArchivoEnTrozos(archivo(10), {
      iniciar: async () => ({ uploadId: 'arch123456789', tamanoTrozo: 256 * KiB }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      reintentos: 6,
      esperar: async (ms) => { esperas.push(ms) },
    })
    expect(res).toEqual({ archivoId: 'arch123456789', url: '/api/archivos/arch123456789' })
    expect(esperas).toEqual([
      ESPERA_REINTENTO_BASE_MS,
      ESPERA_REINTENTO_BASE_MS * 2,
      ESPERA_REINTENTO_BASE_MS * 4,
      ESPERA_REINTENTO_BASE_MS * 8,
      ESPERA_REINTENTO_MAX_MS,
    ])
  })

  test('cancelación durante la espera entre reintentos aborta de inmediato y descarta el pendiente', async () => {
    vi.useFakeTimers()
    try {
      const controlador = new AbortController()
      const descartados: string[] = []
      const fetchImpl = vi.fn(async () => Response.json({ error: '502' }, { status: 502 }))
      const promesa = subirArchivoEnTrozos(archivo(10), {
        iniciar: async () => ({ uploadId: 'archpendiente01', tamanoTrozo: 256 * KiB }),
        fetchImpl: fetchImpl as unknown as typeof fetch,
        signal: controlador.signal,
        onCancelarPendiente: (id) => descartados.push(id),
      })
      // Avanza microtasks hasta que la espera de backoff programe su temporizador.
      for (let i = 0; i < 20 && vi.getTimerCount() === 0; i++) {
        await Promise.resolve()
      }
      expect(vi.getTimerCount()).toBe(1)

      // Abortar debe resolver el rechazo de inmediato sin avanzar el reloj y limpiar el temporizador.
      controlador.abort()
      await expect(promesa).rejects.toThrow('Subida cancelada.')
      expect(vi.getTimerCount()).toBe(0)
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      expect(descartados).toEqual(['archpendiente01'])
    } finally {
      vi.useRealTimers()
    }
  })

  test('cancelar mientras se lee el cuerpo JSON (200 o error) traduce a Subida cancelada y descarta el pendiente', async () => {
    // Caso 1: aborto durante respuesta.json() en una respuesta 200 OK.
    const ctrlOk = new AbortController()
    const descartadosOk: string[] = []
    let iniciarLecturaOk!: () => void
    const lecturaOkLista = new Promise<void>((r) => { iniciarLecturaOk = r })
    const fetchOk = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => ({
      ok: true,
      status: 200,
      json: () => {
        iniciarLecturaOk()
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')))
        })
      },
    }))

    const pOk = subirArchivoEnTrozos(archivo(10), {
      iniciar: async () => ({ uploadId: 'archBODYOK0001', tamanoTrozo: 256 * KiB }),
      fetchImpl: fetchOk as unknown as typeof fetch,
      signal: ctrlOk.signal,
      onCancelarPendiente: (id) => descartadosOk.push(id),
    })

    await lecturaOkLista
    ctrlOk.abort()
    await expect(pOk).rejects.toSatisfy((err: unknown) => err instanceof SubidaError && err.message === 'Subida cancelada.')
    expect(descartadosOk).toEqual(['archBODYOK0001'])

    // Caso 2: aborto durante la lectura del cuerpo de una respuesta de error (p. ej. 409).
    const ctrlErr = new AbortController()
    const descartadosErr: string[] = []
    let iniciarLecturaErr!: () => void
    const lecturaErrLista = new Promise<void>((r) => { iniciarLecturaErr = r })
    const fetchErr = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => ({
      ok: false,
      status: 409,
      json: () => {
        iniciarLecturaErr()
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')))
        })
      },
    }))

    const pErr = subirArchivoEnTrozos(archivo(10), {
      iniciar: async () => ({ uploadId: 'archBODYERR002', tamanoTrozo: 256 * KiB }),
      fetchImpl: fetchErr as unknown as typeof fetch,
      signal: ctrlErr.signal,
      onCancelarPendiente: (id) => descartadosErr.push(id),
    })

    await lecturaErrLista
    ctrlErr.abort()
    await expect(pErr).rejects.toSatisfy((err: unknown) => err instanceof SubidaError && err.message === 'Subida cancelada.')
    expect(descartadosErr).toEqual(['archBODYERR002'])
  })

  test('cancelar mientras `iniciar` está pendiente aborta y descarta el uploadId cuando `iniciar` resuelve', async () => {
    const controlador = new AbortController()
    const descartados: string[] = []
    const fetchImpl = vi.fn()
    let resolverInicio!: (v: { uploadId: string; tamanoTrozo: number }) => void
    const iniciar = vi.fn(() => new Promise<{ uploadId: string; tamanoTrozo: number }>((resolve) => { resolverInicio = resolve }))

    const promesa = subirArchivoEnTrozos(archivo(10), {
      iniciar,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      signal: controlador.signal,
      onCancelarPendiente: (id) => descartados.push(id),
    })

    controlador.abort()
    await expect(promesa).rejects.toThrow('Subida cancelada.')
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(descartados).toEqual([])

    // La server action de inicio termina más tarde: debe disparar el descarte.
    resolverInicio({ uploadId: 'archtardio0001', tamanoTrozo: 256 * KiB })
    await Promise.resolve()
    expect(descartados).toEqual(['archtardio0001'])
  })
})
