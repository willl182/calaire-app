import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const mocks = vi.hoisted(() => ({
  withAuth: vi.fn<() => Promise<{ accessToken?: string | null }>>(),
  fetchQuery: vi.fn(),
}))

vi.mock('@workos-inc/authkit-nextjs', () => ({ withAuth: mocks.withAuth }))
vi.mock('convex/nextjs', () => ({ fetchQuery: mocks.fetchQuery, fetchMutation: vi.fn() }))

const files = await import('@/server/files')
const drive = await import('@/server/google-drive')
const { GET } = await import('./route')

type AccesoMock = {
  proveedor: 'drive' | 'convex'
  driveFileId: string | null
  storageUrl: string | null
  nombre: string
  mimeType: string
  tamano: number
}

let driveResponse: (range: string | null) => Response

beforeEach(() => {
  mocks.withAuth.mockReset()
  mocks.withAuth.mockResolvedValue({ accessToken: 'tok-usuario' })
  mocks.fetchQuery.mockReset()
  files.limpiarCachesDescarga()
  drive.limpiarCacheTokenGoogleDrive()
  vi.stubEnv('GOOGLE_DRIVE_AUTH_MODE', 'oauth')
  vi.stubEnv('GOOGLE_DRIVE_OAUTH_CLIENT_ID', 'cid')
  vi.stubEnv('GOOGLE_DRIVE_OAUTH_CLIENT_SECRET', 'sec')
  vi.stubEnv('GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN', 'ref')
  vi.stubEnv('GOOGLE_DRIVE_ROOT_FOLDER_ID', 'raiz')

  driveResponse = (range) =>
    range
      ? new Response('0123', { status: 206, headers: { 'content-length': '4', 'content-range': 'bytes 0-3/9' } })
      : new Response('012345678', { status: 200, headers: { 'content-length': '9' } })

  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.startsWith('https://oauth2.googleapis.com/token')) {
        return Response.json({ access_token: 'at', expires_in: 3600 })
      }
      if (u.includes('fields=appProperties')) {
        return Response.json({ appProperties: { calaireArchivoId: 'arch123456789' } })
      }
      if (u.includes('alt=media')) {
        const range = new Headers(init?.headers).get('range')
        return driveResponse(range)
      }
      return new Response('no', { status: 404 })
    }),
  )
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const params = (id = 'arch123456789') => ({ params: Promise.resolve({ id }) })
const accesoPdf: AccesoMock = {
  proveedor: 'drive',
  driveFileId: 'drive-file-1',
  storageUrl: null,
  nombre: 'informe técnico.pdf',
  mimeType: 'application/pdf',
  tamano: 9,
}

describe('GET /api/archivos/[id]', () => {
  test('401 JSON sin sesión', async () => {
    mocks.withAuth.mockResolvedValue({ accessToken: null })
    const r = await GET(new Request('https://x.test/api/archivos/arch123456789'), params())
    expect(r.status).toBe(401)
    expect(r.headers.get('content-type')).toContain('application/json')
    expect(await r.json()).toEqual({ error: 'Inicie sesión para continuar.' })
    expect(mocks.fetchQuery).not.toHaveBeenCalled()
  })

  test('404 cuando no existe o no está autorizado y 403 si Convex rechaza por permisos', async () => {
    mocks.fetchQuery.mockResolvedValueOnce(null)
    const r404 = await GET(new Request('https://x.test/api/archivos/arch123456789'), params())
    expect(r404.status).toBe(404)
    expect(await r404.json()).toEqual({ error: 'Archivo no encontrado.' })

    mocks.fetchQuery.mockRejectedValueOnce(new Error('Permisos insuficientes'))
    const r403 = await GET(new Request('https://x.test/api/archivos/arch123456789'), params())
    expect(r403.status).toBe(403)
    expect(await r403.json()).toEqual({ error: 'No tiene permiso para esta operación.' })
  })

  test('200 con cabeceras de descarga (Content-Disposition, nosniff, Cache-Control: private, no-store)', async () => {
    mocks.fetchQuery.mockResolvedValue(accesoPdf)
    const r = await GET(new Request('https://x.test/api/archivos/arch123456789'), params())
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('application/pdf')
    expect(r.headers.get('content-disposition')).toContain('attachment;')
    expect(r.headers.get('content-disposition')).toContain('informe')
    expect(r.headers.get('x-content-type-options')).toBe('nosniff')
    expect(r.headers.get('cache-control')).toBe('private, no-store')
    expect(r.headers.get('accept-ranges')).toBe('bytes')
    expect(r.headers.get('content-security-policy')).toBeNull()
    expect(await r.text()).toBe('012345678')
  })

  test('Range responde 206 con Content-Range y Content-Length', async () => {
    mocks.fetchQuery.mockResolvedValue(accesoPdf)
    const r = await GET(
      new Request('https://x.test/api/archivos/arch123456789', { headers: { range: 'bytes=0-3' } }),
      params(),
    )
    expect(r.status).toBe(206)
    expect(r.headers.get('content-range')).toBe('bytes 0-3/9')
    expect(r.headers.get('content-length')).toBe('4')
    expect(await r.text()).toBe('0123')
  })

  test('?ver=1 sirve en línea con CSP sandbox solo para tipos permitidos', async () => {
    mocks.fetchQuery.mockResolvedValueOnce(accesoPdf)
    const pdf = await GET(new Request('https://x.test/api/archivos/arch123456789?ver=1'), params())
    expect(pdf.status).toBe(200)
    expect(pdf.headers.get('content-disposition')).toMatch(/^inline;/)
    expect(pdf.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")

    // Un tipo no permitido en línea (CSV) se fuerza como attachment y sin modo inline.
    files.limpiarCachesDescarga()
    mocks.fetchQuery.mockResolvedValueOnce({ ...accesoPdf, nombre: 'puntajes.csv', mimeType: 'text/csv' })
    const csv = await GET(new Request('https://x.test/api/archivos/arch123456789?ver=1'), params())
    expect(csv.status).toBe(200)
    expect(csv.headers.get('content-disposition')).toMatch(/^attachment;/)
    expect(csv.headers.get('content-security-policy')).toBeNull()
  })

  test('rango inválido responde 416 con Content-Range', async () => {
    mocks.fetchQuery.mockResolvedValue(accesoPdf)
    driveResponse = () => new Response(null, { status: 416, headers: { 'content-range': 'bytes */9' } })
    const r = await GET(
      new Request('https://x.test/api/archivos/arch123456789', { headers: { range: 'bytes=99-120' } }),
      params(),
    )
    expect(r.status).toBe(416)
    expect(r.headers.get('content-range')).toBe('bytes */9')
    expect(await r.json()).toEqual({ error: 'Rango de bytes no válido.' })
  })
})
