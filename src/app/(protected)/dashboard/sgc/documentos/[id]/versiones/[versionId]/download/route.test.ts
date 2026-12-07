import { beforeEach, expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/server/auth', () => ({
  canViewSgcMaestro: () => true,
}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw new Error(url) },
}))
vi.mock('convex/nextjs', () => ({ fetchQuery: vi.fn() }))

const { fetchQuery } = await import('convex/nextjs')
const { GET } = await import('./route')
const { withAuth } = await import('@workos-inc/authkit-nextjs')
vi.mock('@workos-inc/authkit-nextjs', () => ({
  withAuth: vi.fn(async () => ({ accessToken: 'token', user: { id: 'equipo' } })),
}))

const request = new Request('https://app.test/download')
const ctx = { params: Promise.resolve({ id: 'documento', versionId: 'version' }) }

beforeEach(() => {
  vi.mocked(fetchQuery).mockReset()
  vi.mocked(withAuth).mockClear()
})

test('redirige al documento con un mensaje si la versión carece de referencia', async () => {
  vi.mocked(fetchQuery).mockResolvedValueOnce(null)
  await expect(GET(request, ctx)).rejects.toThrow(
    '/dashboard/sgc/documentos/documento?error=La%20versi%C3%B3n%20no%20tiene%20archivo%20oficial%20disponible.',
  )
})

test('el proxy conserva el error HTTP si un archivo heredado referenciado ya no está disponible', async () => {
  vi.mocked(fetchQuery).mockResolvedValueOnce({ archivoId: null, storageUrl: null, nombre: 'manual.pdf', mimeType: 'application/pdf' })
  const respuesta = await GET(request, ctx)
  expect(respuesta.status).toBe(404)
  expect(await respuesta.json()).toEqual({ error: 'Archivo no encontrado.' })
})

test('sin sesión responde 401 sin consultar Convex', async () => {
  vi.mocked(withAuth).mockResolvedValueOnce({ user: null })
  expect((await GET(request, ctx)).status).toBe(401)
  expect(fetchQuery).not.toHaveBeenCalled()
})
