import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const m = vi.hoisted(() => ({
  requireAuth: vi.fn(async () => undefined),
  ronda: vi.fn<(codigo: string) => Promise<{ id: string } | null>>(),
  certificate: vi.fn<(rondaId: string) => Promise<{ url: string | null; nombreArchivo: string } | null>>(),
  respuesta: vi.fn<(url: string, heredado: { nombre: string; mimeType: string }, options?: { range?: string | null }) => Promise<Response>>(),
}))
vi.mock('@/server/auth', () => ({ requireAuth: m.requireAuth }))
vi.mock('@/server/rondas', () => ({ getRondaByCodigo: m.ronda, getMyPtCertificateDownload: m.certificate }))
vi.mock('@/server/files', () => ({ respuestaDesdeUrl: m.respuesta }))
vi.mock('@/server/files-http', () => ({
  respuestaError: (e: { status?: number; message: string; headers?: Record<string, string> }) =>
    Response.json({ error: e.message }, { status: e.status ?? 500, ...(e.headers ? { headers: e.headers } : {}) }),
}))

const { GET } = await import('./route')
const params = Promise.resolve({ codigo: 'R-2026-01' })
const peticion = (range?: string) => new Request('https://x.test/certificado', { headers: range ? { range } : {} })

beforeEach(() => {
  m.requireAuth.mockClear()
  m.ronda.mockReset()
  m.ronda.mockResolvedValue({ id: 'ronda-1' })
  m.certificate.mockReset()
  m.respuesta.mockReset()
  m.respuesta.mockImplementation(async () => new Response('pdf', { status: 206 }))
})

describe('GET certificado PT', () => {
  test('reenvía Range a respuestaDesdeUrl con nombre y mimeType PDF', async () => {
    m.certificate.mockResolvedValue({ url: '/api/archivos/arch123456789', nombreArchivo: 'certificado.pdf' })
    const r = await GET(peticion('bytes=0-99'), { params })
    expect(r.status).toBe(206)
    expect(m.ronda).toHaveBeenCalledWith('R-2026-01')
    expect(m.certificate).toHaveBeenCalledWith('ronda-1', true)
    expect(m.respuesta).toHaveBeenCalledWith('/api/archivos/arch123456789', { nombre: 'certificado.pdf', mimeType: 'application/pdf' }, { range: 'bytes=0-99' })
  })

  test('sin Range pasa null y si falta ronda o URL responde 404 sin tocar el almacén', async () => {
    m.certificate.mockResolvedValue({ url: 'https://storage.test/cert', nombreArchivo: 'certificado.pdf' })
    await GET(peticion(), { params })
    expect(m.respuesta).toHaveBeenCalledWith('https://storage.test/cert', { nombre: 'certificado.pdf', mimeType: 'application/pdf' }, { range: null })

    m.respuesta.mockClear()
    m.ronda.mockResolvedValueOnce(null)
    expect((await GET(peticion(), { params })).status).toBe(404)
    m.certificate.mockResolvedValueOnce(null)
    expect((await GET(peticion(), { params })).status).toBe(404)
    expect(m.respuesta).not.toHaveBeenCalled()
  })

  test('propaga errores del almacén vía respuestaError (p. ej. 416 con Content-Range)', async () => {
    m.certificate.mockResolvedValue({ url: '/api/archivos/arch123456789', nombreArchivo: 'certificado.pdf' })
    m.respuesta.mockRejectedValue(Object.assign(new Error('Rango de bytes no válido.'), { status: 416, headers: { 'Content-Range': 'bytes */50' } }))
    const r = await GET(peticion('bytes=99-100'), { params })
    expect(m.certificate).toHaveBeenCalledWith('ronda-1', false)
    expect(r.status).toBe(416)
    expect(r.headers.get('content-range')).toBe('bytes */50')
  })
})

test('maneja fallos en la búsqueda de la ronda y del certificado', async () => {
  m.ronda.mockRejectedValueOnce(new Error('falló la ronda'))
  expect(await (await GET(peticion(), { params })).json()).toEqual({ error: 'falló la ronda' })
  m.certificate.mockRejectedValueOnce(new Error('falló el certificado'))
  expect(await (await GET(peticion(), { params })).json()).toEqual({ error: 'falló el certificado' })
})
