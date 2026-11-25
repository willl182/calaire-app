import { afterEach, describe, expect, test, vi } from 'vitest'
import { driveConfigurado, subirArchivoDrive } from './driveNode'

const env = {
  GOOGLE_DRIVE_AUTH_MODE: 'oauth',
  GOOGLE_DRIVE_OAUTH_CLIENT_ID: 'cid',
  GOOGLE_DRIVE_OAUTH_CLIENT_SECRET: 'sec',
  GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN: 'ref',
  GOOGLE_DRIVE_ROOT_FOLDER_ID: 'raiz',
}

afterEach(() => vi.unstubAllGlobals())

describe('driveNode (Convex)', () => {
  test('driveConfigurado exige raíz y credenciales completas', () => {
    expect(driveConfigurado(env)).toBe(true)
    expect(driveConfigurado({ ...env, GOOGLE_DRIVE_ROOT_FOLDER_ID: '' })).toBe(false)
    expect(driveConfigurado({ ...env, GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN: undefined })).toBe(false)
    expect(driveConfigurado({ GOOGLE_DRIVE_ROOT_FOLDER_ID: 'raiz' })).toBe(false)
  })

  test('reutiliza carpetas existentes, crea las faltantes y sube multipart', async () => {
    const llamadas: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      llamadas.push({ url: u, init })
      if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'at' })
      if (u.includes('/drive/v3/files?q=') || u.includes('/drive/v3/files?') && init?.method === undefined) {
        const q = new URL(u).searchParams.get('q') ?? ''
        return Response.json({ files: q.includes("name = 'Archivos de la aplicación'") ? [{ id: 'app' }] : [] })
      }
      if (u.includes('/drive/v3/files?supportsAllDrives=true&fields=id')) {
        const nombre = JSON.parse(String(init?.body)).name as string
        return Response.json({ id: `carpeta-${nombre}` })
      }
      if (u.includes('uploadType=multipart')) return Response.json({ id: 'pdf-1', size: '4' })
      return new Response('no', { status: 404 })
    }))
    const r = await subirArchivoDrive({ nombre: 'c.pdf', mimeType: 'application/pdf', bytes: new Uint8Array([1, 2, 3, 4]), ruta: ['Rondas', 'R-1', 'Certificados'] }, env)
    expect(r).toEqual({ driveFileId: 'pdf-1', driveFolderId: 'carpeta-Certificados', tamano: 4 })
    const creadas = llamadas.filter((l) => l.init?.method === 'POST' && l.url.includes('fields=id') && !l.url.includes('upload')).map((l) => JSON.parse(String(l.init?.body)))
    expect(creadas.map((c) => [c.name, c.parents[0]])).toEqual([['Rondas', 'app'], ['R-1', 'carpeta-Rondas'], ['Certificados', 'carpeta-R-1']])
    const subida = llamadas.find((l) => l.url.includes('uploadType=multipart'))!
    expect(new Headers(subida.init?.headers).get('content-type')).toMatch(/^multipart\/related; boundary=/)
  })

  test('error de Drive sin filtrar detalles', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: { message: 'secreto interno' } }, { status: 401 })))
    await expect(subirArchivoDrive({ nombre: 'c.pdf', mimeType: 'application/pdf', bytes: new Uint8Array(1), ruta: [] }, env)).rejects.toThrow('Google Drive no entregó un token de acceso.')
  })
})
