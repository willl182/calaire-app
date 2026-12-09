import { describe, expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@workos-inc/authkit-nextjs', () => ({ withAuth: vi.fn(async () => ({ accessToken: 'tok' })) }))

const { ArchivoError } = await import('./files')
const { leerCuerpoAcotado, respuestaError } = await import('./files-http')

// F4 (#11): el cuerpo del trozo se corta aunque falte Content-Length.
function enStream(bytes: number, trozo = 1024) {
  let enviados = 0
  return new ReadableStream<Uint8Array>({
    pull(c) {
      if (enviados >= bytes) return c.close()
      const n = Math.min(trozo, bytes - enviados)
      enviados += n
      c.enqueue(new Uint8Array(n))
    },
  })
}

describe('respuestaError', () => {
  test('conserva Content-Range en respuestas 416 de ArchivoError', async () => {
    const r = respuestaError(new ArchivoError(416, 'Rango de bytes no válido.', {}, { 'Content-Range': 'bytes */9' }))
    expect(r.status).toBe(416)
    expect(r.headers.get('content-range')).toBe('bytes */9')
    expect(await r.json()).toEqual({ error: 'Rango de bytes no válido.' })
  })

  test('sin headers extra responde JSON con status y extra del ArchivoError', async () => {
    const r = respuestaError(new ArchivoError(409, 'La subida ya terminó.', { recibidos: 12 }))
    expect(r.status).toBe(409)
    expect(r.headers.get('content-range')).toBeNull()
    expect(await r.json()).toEqual({ error: 'La subida ya terminó.', recibidos: 12 })
  })
})

describe('leerCuerpoAcotado', () => {
  test('sin Content-Length (chunked): corta al exceder el máximo', async () => {
    const r = new Request('https://x.test', { method: 'PUT', body: enStream(5000), duplex: 'half' } as RequestInit)
    await expect(leerCuerpoAcotado(r, 4096)).rejects.toMatchObject({ status: 413 })
  })

  test('Content-Length no numérico o mayor que el máximo: 413', async () => {
    for (const valor of ['abc', '5000']) {
      const r = new Request('https://x.test', { method: 'PUT', body: new Uint8Array(10), headers: { 'content-length': valor } })
      await expect(leerCuerpoAcotado(r, 4096)).rejects.toMatchObject({ status: 413 })
    }
  })

  test('dentro del límite: devuelve los bytes', async () => {
    const r = new Request('https://x.test', { method: 'PUT', body: enStream(3000), duplex: 'half' } as RequestInit)
    expect((await leerCuerpoAcotado(r, 4096)).byteLength).toBe(3000)
  })
})
