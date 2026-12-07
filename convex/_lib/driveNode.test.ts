import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  buscarArchivosPorCalaireId,
  carpetaArchivosDrive,
  driveConfigurado,
  DriveHttpError,
  DriveNodeHttpError,
  esErrorCarpetaPadreInvalida,
  limpiarCacheTokenDriveNode,
  moverAPapeleraDrive,
  subirArchivoDrive,
} from './driveNode'

const env = {
  GOOGLE_DRIVE_AUTH_MODE: 'oauth',
  GOOGLE_DRIVE_OAUTH_CLIENT_ID: 'cid',
  GOOGLE_DRIVE_OAUTH_CLIENT_SECRET: 'sec',
  GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN: 'ref',
  GOOGLE_DRIVE_ROOT_FOLDER_ID: 'raiz',
}

afterEach(() => {
  limpiarCacheTokenDriveNode()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('driveNode (Convex)', () => {
  test('driveConfigurado exige raíz y credenciales completas', () => {
    expect(driveConfigurado(env)).toBe(true)
    expect(driveConfigurado({ ...env, GOOGLE_DRIVE_ROOT_FOLDER_ID: '' })).toBe(false)
    expect(driveConfigurado({ ...env, GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN: undefined })).toBe(false)
    expect(driveConfigurado({ GOOGLE_DRIVE_ROOT_FOLDER_ID: 'raiz' })).toBe(false)
  })

  test('reutiliza carpetas existentes, crea las faltantes y sube multipart', async () => {
    const carpetas = new Set<string>()
    const llamadas: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      llamadas.push({ url: u, init })
      if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'at' })
      if (u.includes('/drive/v3/files?q=') || u.includes('/drive/v3/files?') && init?.method === undefined) {
        const q = new URL(u).searchParams.get('q') ?? ''
        const nombre = q.match(/name = '([^']+)'/)?.[1]
        return Response.json({ files: nombre === 'Archivos de la aplicación' ? [{ id: 'app' }] : nombre && carpetas.has(nombre) ? [{ id: `carpeta-${nombre}` }] : [] })
      }
      if (u.includes('/drive/v3/files?supportsAllDrives=true&fields=id')) {
        const nombre = JSON.parse(String(init?.body)).name as string
        carpetas.add(nombre)
        return Response.json({ id: `carpeta-${nombre}` })
      }
      if (u.includes('uploadType=multipart')) return Response.json({ id: 'pdf-1', size: '4' })
      return new Response('no', { status: 404 })
    }))
    const r = await subirArchivoDrive({ nombre: 'c.pdf', mimeType: 'application/pdf', bytes: new Uint8Array([1, 2, 3, 4]), ruta: ['Rondas', 'R-1', 'Certificados'] }, env)
    expect(r).toEqual({ driveFileId: 'pdf-1', driveFolderId: 'carpeta-Certificados', tamano: 4, trashed: false })
    const creadas = llamadas.filter((l) => l.init?.method === 'POST' && l.url.includes('fields=id') && !l.url.includes('upload')).map((l) => JSON.parse(String(l.init?.body)))
    expect(creadas.map((c) => [c.name, c.parents[0]])).toEqual([['Rondas', 'app'], ['R-1', 'carpeta-Rondas'], ['Certificados', 'carpeta-R-1']])
    const subida = llamadas.find((l) => l.url.includes('uploadType=multipart'))!
    expect(new Headers(subida.init?.headers).get('content-type')).toMatch(/^multipart\/related; boundary=/)
  })

  test('error de Drive sin filtrar detalles', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: { message: 'secreto interno' } }, { status: 401 })))
    await expect(subirArchivoDrive({ nombre: 'c.pdf', mimeType: 'application/pdf', bytes: new Uint8Array(1), ruta: [] }, env)).rejects.toThrow('Google Drive no entregó un token de acceso.')
  })

  test('F4 #12: si la búsqueda falla no crea carpetas (evita duplicados ante 429/500)', async () => {
    const creaciones: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'at' })
      if (init?.method === 'POST') creaciones.push(u)
      return new Response('lento', { status: 429 })
    }))
    await expect(carpetaArchivosDrive(['Rondas'], env)).rejects.toThrow(/búsqueda de carpetas \(429\)/)
    expect(creaciones).toEqual([])
  })

  test('usa la carpeta recién creada si Drive responde con un listado vacío antes y después', async () => {
    const fetch = vi.fn(async (_url: string | URL, init?: RequestInit) =>
      init?.method === 'POST' ? Response.json({ id: 'nueva' }) : Response.json({ files: [] }),
    )
    vi.stubGlobal('fetch', fetch)
    await expect(carpetaArchivosDrive([], env, 'token')).resolves.toBe('nueva')
    expect(fetch.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['GET', 'POST', 'GET'])
  })

  test('propaga el error del segundo listado y vuelve a consultar en el siguiente intento', async () => {
    const fetch = vi.fn<(_url: string | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({ files: [] }))
      .mockResolvedValueOnce(Response.json({ id: 'provisional' }))
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ files: [{ id: 'canonica' }] }))
    vi.stubGlobal('fetch', fetch)
    await expect(carpetaArchivosDrive([], env, 'token')).rejects.toThrow(/búsqueda de carpetas \(500\)/)
    await expect(carpetaArchivosDrive([], env, 'token')).resolves.toBe('canonica')
    expect(fetch.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['GET', 'POST', 'GET', 'GET'])
  })

  test('F4 punto 6 / #12: usa la más antigua, la unidad compartida y nombres saneados', async () => {
    const busquedas: URL[] = []
    const creadas: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'at' })
      if (init?.method === 'POST') {
        const nombre = JSON.parse(String(init.body)).name as string
        creadas.push(nombre)
        return Response.json({ id: `nueva-${nombre}` })
      }
      const parsed = new URL(u)
      busquedas.push(parsed)
      // Tras crear «R-1-2», aparece otra homónima más antigua creada a la vez por otra action.
      const q = parsed.searchParams.get('q') ?? ''
      if (q.includes("name = 'Archivos de la aplicación'")) return Response.json({ files: [{ id: 'app' }] })
      if (q.includes("name = 'R-1-2'") && creadas.includes('R-1-2')) return Response.json({ files: [{ id: 'antigua' }, { id: 'nueva-R-1-2' }] })
      return Response.json({ files: [] })
    }))
    const id = await carpetaArchivosDrive(['R-1/2'], { ...env, GOOGLE_DRIVE_SHARED_DRIVE_ID: 'unidad' })
    expect(id).toBe('antigua')
    expect(creadas).toEqual(['R-1-2'])
    expect(busquedas.every((b) => b.searchParams.get('orderBy') === 'createdTime' && b.searchParams.get('driveId') === 'unidad' && b.searchParams.get('corpora') === 'drive')).toBe(true)
  })

  test('moverAPapeleraDrive: PATCH trashed sin borrar; error con status si Drive lo rechaza', async () => {
    const llamadas: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      llamadas.push({ url: u, init })
      if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'at' })
      return u.includes('/files/malo') ? new Response('no', { status: 404 }) : Response.json({ id: 'f1' })
    }))
    await moverAPapeleraDrive('f1', env)
    const patch = llamadas.find((l) => l.init?.method === 'PATCH')!
    expect(patch.url).toContain('/drive/v3/files/f1?supportsAllDrives=true')
    expect(JSON.parse(String(patch.init?.body))).toEqual({ trashed: true })
    await expect(moverAPapeleraDrive('malo', env)).rejects.toThrow('(404)')
    await expect(moverAPapeleraDrive('malo', env)).rejects.toBeInstanceOf(DriveNodeHttpError)
  })

  test('H2 punto 6: buscarArchivosPorCalaireId consulta por appProperties y respeta unidad compartida', async () => {
    let urlVista: URL | null = null
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL) => {
      const u = String(url)
      if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'at' })
      urlVista = new URL(u)
      return Response.json({ files: [{ id: 'drive-huerfano-1' }] })
    }))
    const ids = await buscarArchivosPorCalaireId('arch_123', { ...env, GOOGLE_DRIVE_SHARED_DRIVE_ID: 'unidad-x' })
    expect(ids).toEqual(['drive-huerfano-1'])
    expect(urlVista!.searchParams.get('q')).toBe("appProperties has { key='calaireArchivoId' and value='arch_123' } and trashed = false")
    expect(urlVista!.searchParams.get('driveId')).toBe('unidad-x')
    expect(urlVista!.searchParams.get('corpora')).toBe('drive')
  })

  test('M3: reutiliza el token dentro de la ejecución, lo renueva al caducar y envía AbortSignal en cada fetch', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-26T12:00:00Z'))
    let tokenCalls = 0
    const signals: Array<AbortSignal | null | undefined> = []

    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      signals.push(init?.signal)
      if (u.startsWith('https://oauth2.googleapis.com/token')) {
        tokenCalls += 1
        return Response.json({ access_token: `tok-${tokenCalls}`, expires_in: 300 })
      }
      if (u.includes('/drive/v3/files?')) return Response.json({ files: [{ id: 'f-buscado' }] })
      return Response.json({ id: 'f-ok' })
    }))

    await moverAPapeleraDrive('f1', env)
    await moverAPapeleraDrive('f2', env)
    await buscarArchivosPorCalaireId('arch-1', env)
    expect(tokenCalls).toBe(1)
    expect(signals.length).toBeGreaterThanOrEqual(4)
    expect(signals.every((s) => s instanceof AbortSignal)).toBe(true)

    // Al avanzar más allá de `expires_in - margen` (300s - 120s = 180s), solicita token nuevo.
    vi.advanceTimersByTime(181_000)
    await moverAPapeleraDrive('f3', env)
    expect(tokenCalls).toBe(2)
  })

  test('I3: subirArchivoDrive lanza DriveHttpError con status 404 detectable por esErrorCarpetaPadreInvalida y propaga trashed', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL) => {
      const u = String(url)
      if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'at' })
      if (u.includes('uploadType=multipart')) return new Response('File not found', { status: 404 })
      return new Response('no', { status: 404 })
    }))
    let capturado: unknown
    try {
      await subirArchivoDrive({ nombre: 'c.pdf', mimeType: 'application/pdf', bytes: new Uint8Array([1]), carpetaId: 'carpeta-borrada' }, env)
    } catch (e) {
      capturado = e
    }
    expect(capturado).toBeInstanceOf(DriveHttpError)
    expect(esErrorCarpetaPadreInvalida(capturado)).toBe(true)

    vi.stubGlobal('fetch', vi.fn(async (url: string | URL) => {
      const u = String(url)
      if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'at' })
      if (u.includes('uploadType=multipart')) return Response.json({ id: 'pdf-trash', size: '1', trashed: true })
      return new Response('no', { status: 404 })
    }))
    const r = await subirArchivoDrive({ nombre: 'c.pdf', mimeType: 'application/pdf', bytes: new Uint8Array([1]), carpetaId: 'carpeta-papelera' }, env)
    expect(r.trashed).toBe(true)
  })
})

test('los dos nombres públicos del error HTTP de Drive comparten la misma clase', () => {
  const error = new DriveNodeHttpError(404, 'No encontrado')
  expect(error).toBeInstanceOf(DriveHttpError)
  expect(error.status).toBe(404)
})
