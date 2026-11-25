import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const m = vi.hoisted(() => ({
  usuario: { id: 'u1' } as { id: string } | null,
  role: 'admin',
  copiar: vi.fn<(o: { dryRun?: boolean; limite?: number; cursor?: string | null }) => Promise<unknown>>(async () => ({ dryRun: true, resumen: {} })),
}))
vi.mock('@/server/auth', () => ({ getAuthUser: vi.fn(async () => m.usuario) }))
vi.mock('@workos-inc/authkit-nextjs', () => ({ withAuth: vi.fn(async () => ({ role: m.role })) }))
vi.mock('@/server/files', async () => {
  class ArchivoError extends Error {
    constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) { super(message) }
  }
  return { ArchivoError, copiarHeredadosADrive: m.copiar }
})
vi.mock('@/server/files-http', async () => ({
  respuestaError: (e: { status?: number; message: string }) => Response.json({ error: e.message }, { status: e.status ?? 500 }),
}))

const { POST } = await import('./route')
const peticion = (cuerpo: unknown, tipo = 'application/json') => new Request('https://x.test', { method: 'POST', body: JSON.stringify(cuerpo), headers: { 'content-type': tipo } })

beforeEach(() => {
  m.usuario = { id: 'u1' }
  m.role = 'admin'
  m.copiar.mockClear()
})

// F4 (punto 4): punto de entrada de copiarHeredadosADrive.
describe('POST /api/admin/archivos/migrar-heredados', () => {
  test('en seco por defecto, por lotes con cursor', async () => {
    expect((await POST(peticion({ limite: 5, cursor: 'c1' }))).status).toBe(200)
    expect(m.copiar).toHaveBeenCalledWith({ dryRun: true, limite: 5, cursor: 'c1' })
    await POST(peticion({ ejecutar: true, limite: 999 }))
    expect(m.copiar).toHaveBeenLastCalledWith({ dryRun: false, limite: 50, cursor: null })
  })

  test('sin JSON (CSRF), sin sesión o sin rol admin: rechazado sin migrar', async () => {
    expect((await POST(peticion({}, 'application/x-www-form-urlencoded'))).status).toBe(415)
    m.usuario = null
    expect((await POST(peticion({}))).status).toBe(401)
    m.usuario = { id: 'u1' }
    m.role = 'participante'
    expect((await POST(peticion({ ejecutar: true }))).status).toBe(403)
    expect(m.copiar).not.toHaveBeenCalled()
  })
})
