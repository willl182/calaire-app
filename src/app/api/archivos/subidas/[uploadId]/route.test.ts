import { describe, expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const subirTrozo = vi.hoisted(() => vi.fn(async () => ({ completo: false, recibidos: 1 })))
vi.mock('@/server/files', async () => {
  class ArchivoError extends Error {
    constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) { super(message) }
  }
  return { ArchivoError, subirTrozo }
})

const { PUT } = await import('./route')
const params = { params: Promise.resolve({ uploadId: 'up1' }) }

// F4 (#11): `X-Inicio-Trozo` es obligatoria (Number(null) === 0 no vale).
describe('PUT /api/archivos/subidas/[uploadId]', () => {
  test('sin cabecera, vacía o no numérica: 400 sin llamar al servicio', async () => {
    for (const cabeceras of [{}, { 'x-inicio-trozo': '' }, { 'x-inicio-trozo': '-1' }, { 'x-inicio-trozo': '1e3' }] as Array<Record<string, string>>) {
      const r = await PUT(new Request('https://x.test', { method: 'PUT', body: new Uint8Array(1), headers: cabeceras }), params)
      expect(r.status).toBe(400)
    }
    expect(subirTrozo).not.toHaveBeenCalled()
  })

  test('con cabecera válida: delega', async () => {
    const r = await PUT(new Request('https://x.test', { method: 'PUT', body: new Uint8Array(1), headers: { 'x-inicio-trozo': '0' } }), params)
    expect(r.status).toBe(200)
    expect(subirTrozo).toHaveBeenCalledWith('up1', { inicio: 0, cuerpo: expect.any(Uint8Array) })
  })
})
