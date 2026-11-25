import { describe, expect, test, vi } from 'vitest'
import { subirArchivoEnTrozos } from './subir-archivo'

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
})
