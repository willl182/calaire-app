import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const m = vi.hoisted(() => ({
  documento: vi.fn<(casoId: string, versionId: string) => Promise<{ url: string | null; nombreArchivo: string; contentType: string }>>(),
  respuesta: vi.fn<(url: string, heredado: { nombre: string; mimeType: string }, options?: { range?: string | null }) => Promise<Response>>(),
}))
vi.mock('@/server/rondas', () => ({ getPtCaseDocument: m.documento }))
vi.mock('@/server/files', () => ({ respuestaDesdeUrl: m.respuesta }))
vi.mock('@/server/files-http', () => ({
  respuestaError: (e: { status?: number; message: string }) => Response.json({ error: e.message }, { status: e.status ?? 500 }),
}))

const participante = await import('./route')
const admin = await import('../../../../../../dashboard/rondas/[id]/casos/[casoId]/documentos/[versionId]/route')
const params = Promise.resolve({ casoId: 'caso1', versionId: 'ver1' })
const peticion = (range?: string) => new Request('https://x.test/doc', { headers: range ? { range } : {} })

beforeEach(() => {
  m.documento.mockReset()
  m.respuesta.mockReset()
  m.respuesta.mockImplementation(async () => new Response('pdf', { status: 200 }))
})

// Ola F: la versión del caso puede apuntar a `/api/archivos/<id>` (Drive) o a una URL firmada heredada.
describe.each([
  ['participante', participante.GET],
  ['administración', admin.GET],
])('GET documento de caso (%s)', (_quien, GET) => {
  test('URL relativa de Drive: se sirve por la app con Range reenviado (no `fetch` de una URL relativa)', async () => {
    m.documento.mockResolvedValue({ url: '/api/archivos/arch123456789', nombreArchivo: 'plan.pdf', contentType: 'application/pdf' })
    const r = await GET(peticion('bytes=0-99'), { params })
    expect(r.status).toBe(200)
    expect(m.documento).toHaveBeenCalledWith('caso1', 'ver1')
    expect(m.respuesta).toHaveBeenCalledWith('/api/archivos/arch123456789', { nombre: 'plan.pdf', mimeType: 'application/pdf' }, { range: 'bytes=0-99' })
  })

  test('URL absoluta heredada de Storage también pasa por respuestaDesdeUrl', async () => {
    m.documento.mockResolvedValue({ url: 'https://storage.test/firmada', nombreArchivo: 'viejo.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    expect((await GET(peticion(), { params })).status).toBe(200)
    expect(m.respuesta).toHaveBeenCalledWith('https://storage.test/firmada', expect.objectContaining({ nombre: 'viejo.xlsx' }), { range: null })
  })

  test('sin permiso sobre el caso o versión ajena: 404 sin tocar el almacén', async () => {
    m.documento.mockRejectedValue(new Error('La versión no pertenece al caso.'))
    expect((await GET(peticion(), { params })).status).toBe(404)
    m.documento.mockResolvedValue({ url: null, nombreArchivo: 'x.pdf', contentType: 'application/pdf' })
    expect((await GET(peticion(), { params })).status).toBe(404)
    expect(m.respuesta).not.toHaveBeenCalled()
  })

  test('fallo del almacén: conserva el estado del ArchivoError (502), no lo disfraza de 404', async () => {
    m.documento.mockResolvedValue({ url: '/api/archivos/arch123456789', nombreArchivo: 'plan.pdf', contentType: 'application/pdf' })
    m.respuesta.mockRejectedValue(Object.assign(new Error('No fue posible leer el archivo.'), { status: 502 }))
    expect((await GET(peticion(), { params })).status).toBe(502)
  })
})
