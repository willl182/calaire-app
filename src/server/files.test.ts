import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@workos-inc/authkit-nextjs', () => ({ withAuth: vi.fn(async () => ({ accessToken: 'tok' })) }))

type Fila = Record<string, unknown>
const db = new Map<string, Fila>()
let siguiente = 0
let acceso: Fila | null = null
let heredados: Fila[] = []
const copiasMarcadas: Fila[] = []

vi.mock('convex/nextjs', () => ({
  fetchMutation: vi.fn(async (ref: never, args: Fila) => {
    const nombre = getFunctionName(ref)
    if (nombre.endsWith('marcarCopiadoADrive')) {
      copiasMarcadas.push(args)
      return null
    }
    if (nombre.endsWith('crearArchivoPendiente')) {
      const id = `arch${++siguiente}`
      db.set(id, { ...args, estado: 'pendiente', bytesRecibidos: 0 })
      return id
    }
    const fila = db.get(String(args.archivoId))
    if (!fila) throw new Error('Archivo no encontrado.')
    if (nombre.endsWith('registrarSesionSubida')) fila.driveSesionUrl = args.driveSesionUrl
    if (nombre.endsWith('avanzarSubida')) fila.bytesRecibidos = args.bytesRecibidos
    if (nombre.endsWith('confirmarArchivo')) Object.assign(fila, { estado: 'activo', driveFileId: args.driveFileId, driveSesionUrl: null })
    if (nombre.endsWith('retirarArchivo')) {
      if (fila.estado === 'retirado') {
        return {
          proveedor: 'drive',
          driveFileId: fila.papeleraPendiente ? (fila.driveFileId ?? null) : null,
          yaRetirado: true,
        }
      }
      fila.estado = 'retirado'
      const pendiente = Boolean(fila.driveFileId)
      fila.papeleraPendiente = pendiente
      if (pendiente) {
        fila.papeleraIntentos = 0
        fila.papeleraError = null
      }
      return { proveedor: 'drive', driveFileId: fila.driveFileId ?? null, yaRetirado: false }
    }
    if (nombre.endsWith('confirmarPapeleraArchivo')) {
      fila.papeleraPendiente = false
      fila.papeleraError = null
      fila.papeleraAt = Date.now()
      return null
    }
    if (nombre.endsWith('registrarErrorPapeleraArchivo')) {
      fila.papeleraPendiente = true
      fila.papeleraIntentos = Number(fila.papeleraIntentos ?? 0) + 1
      fila.papeleraError = args.error
      return null
    }
    return null
  }),
  fetchQuery: vi.fn(async (ref: never, args: Fila) => {
    const nombre = getFunctionName(ref)
    const fila = db.get(String(args.archivoId))
    if (nombre.endsWith('sesionSubida')) {
      if (fila?.estado === 'activo') return { completo: true, tamano: fila.tamano }
      if (!fila || fila.estado !== 'pendiente' || !fila.driveSesionUrl) return null
      return { completo: false, driveSesionUrl: fila.driveSesionUrl, tamano: fila.tamano, mimeType: fila.mimeType, bytesRecibidos: fila.bytesRecibidos }
    }
    if (nombre.endsWith('accesoArchivo')) return acceso
    if (nombre.endsWith('estadoArchivoSubido')) {
      if (!fila) return null
      const caducado =
        (fila.estado === 'retirado' && fila.retiradoPor === 'sistema:huerfano-sin-vincular') ||
        (fila.estado === 'fallido' && fila.retiradoPor === 'sistema:subida-abandonada')
      return { estado: fila.estado, caducado }
    }
    if (nombre.endsWith('heredadosPendientesDeCopia')) return { pendientes: heredados, revisados: heredados.length, cursor: null }
    return null
  }),
}))

const SESION = 'https://www.googleapis.com/upload/drive/v3/files?upload_id=SECRETO'
const MiB = 1024 * 1024
type Llamada = { url: string; init?: RequestInit }
let llamadas: Llamada[] = []
let recibidosDrive = 0
let vinculoDrive = 'arch1'

function fetchDrive(url: string | URL, init?: RequestInit): Promise<Response> {
  const u = String(url)
  llamadas.push({ url: u, init })
  if (u.startsWith('https://oauth2.googleapis.com/token')) return Promise.resolve(Response.json({ access_token: 'at', expires_in: 3600 }))
  if (u.includes('uploadType=resumable')) return Promise.resolve(new Response(null, { status: 200, headers: { location: SESION } }))
  if (u === SESION) {
    const rango = new Headers(init?.headers).get('content-range') ?? ''
    const [, ini, fin, total] = rango.match(/bytes (\d+)-(\d+)\/(\d+)/) ?? []
    if (Number(ini) !== recibidosDrive) return Promise.resolve(new Response('mal', { status: 400 }))
    recibidosDrive = Number(fin) + 1
    if (recibidosDrive < Number(total)) return Promise.resolve(new Response(null, { status: 308, headers: { range: `bytes=0-${fin}` } }))
    return Promise.resolve(Response.json({ id: 'drive-file-1', size: total }))
  }
  if (/\/drive\/v3\/files\/[^/?]+\?/.test(u) && u.includes('fields=appProperties')) {
    return Promise.resolve(Response.json({ appProperties: { calaireArchivoId: vinculoDrive } }))
  }
  if (u.includes('alt=media')) {
    const range = new Headers(init?.headers).get('range')
    return Promise.resolve(new Response('contenido', { status: range ? 206 : 200, headers: { 'content-length': '9', ...(range ? { 'content-range': 'bytes 0-8/9' } : {}) } }))
  }
  if (init?.method === 'PATCH') return Promise.resolve(Response.json({ id: 'drive-file-1', trashed: true }))
  if (u.startsWith('https://storage.test/')) return Promise.resolve(new Response('heredado', { status: 200 }))
  if (u.includes('/drive/v3/files?') && (!init?.method || init.method === 'GET')) return Promise.resolve(Response.json({ files: [] }))
  if (u.includes('/drive/v3/files') && init?.method === 'POST') return Promise.resolve(Response.json({ id: `carpeta-${JSON.parse(String(init.body)).name}` }))
  return Promise.resolve(new Response('no', { status: 404 }))
}

beforeEach(() => {
  db.clear()
  siguiente = 0
  llamadas = []
  recibidosDrive = 0
  acceso = null
  heredados = []
  copiasMarcadas.length = 0
  vinculoDrive = 'arch1'
  files.limpiarCacheCarpetas()
  files.limpiarCachesDescarga()
  drive.limpiarCacheTokenGoogleDrive()
  vi.stubEnv('GOOGLE_DRIVE_AUTH_MODE', 'oauth')
  vi.stubEnv('GOOGLE_DRIVE_OAUTH_CLIENT_ID', 'cid')
  vi.stubEnv('GOOGLE_DRIVE_OAUTH_CLIENT_SECRET', 'sec')
  vi.stubEnv('GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN', 'ref')
  vi.stubEnv('GOOGLE_DRIVE_ROOT_FOLDER_ID', 'raiz')
  vi.stubGlobal('fetch', vi.fn(fetchDrive))
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const files = await import('./files')
const drive = await import('./google-drive')
const { fetchQuery } = await import('convex/nextjs')

describe('iniciarSubida', () => {
  test('valida tipo, tamaño y nombre antes de tocar Convex o Drive', async () => {
    const destino = { visibilidad: 'interna' as const }
    await expect(files.iniciarSubida({ nombre: 'x.exe', mimeType: 'application/x-msdownload', tamano: 10, destino })).rejects.toMatchObject({ status: 415 })
    await expect(files.iniciarSubida({ nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 0, destino })).rejects.toMatchObject({ status: 400 })
    await expect(files.iniciarSubida({ nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 10, tamanoMaximo: 5, destino })).rejects.toMatchObject({ status: 413 })
    await expect(files.iniciarSubida({ nombre: '  ', mimeType: 'application/pdf', tamano: 10, destino })).rejects.toMatchObject({ status: 400 })
    expect(llamadas).toHaveLength(0)
  })

  test('crea la sesión resumable en la carpeta destino y no devuelve su URL', async () => {
    const r = await files.iniciarSubida({ nombre: 'acta.pdf', mimeType: 'application/pdf', tamano: 10, destino: { visibilidad: 'interna', carpetaDriveId: 'carpeta-sgc' } })
    expect(JSON.stringify(r)).not.toContain('SECRETO')
    expect(r).toEqual({ uploadId: 'arch1', tamanoTrozo: 4 * MiB })
    const sesion = llamadas.find((l) => l.url.includes('uploadType=resumable'))!
    expect(JSON.parse(String(sesion.init?.body))).toMatchObject({ name: 'acta.pdf', parents: ['carpeta-sgc'], appProperties: { calaireArchivoId: 'arch1' } })
    expect(new Headers(sesion.init?.headers).get('x-upload-content-length')).toBe('10')
    expect(db.get('arch1')?.driveSesionUrl).toBe(SESION)
  })

  test('si Drive no crea la sesión, retira el registro y responde 502', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => (String(url).includes('resumable') ? Response.json({ error: { message: 'cuota' } }, { status: 403 }) : fetchDrive(url, init))))
    await expect(files.iniciarSubida({ nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 10, destino: { visibilidad: 'interna' } })).rejects.toMatchObject({ status: 502, message: expect.not.stringContaining('cuota') })
    expect(db.get('arch1')?.estado).toBe('retirado')
  })
})

describe('subirTrozo', () => {
  test('9 MiB en trozos de 4 MiB con Content-Range; el último confirma', async () => {
    const total = 9 * MiB
    const { uploadId } = await files.iniciarSubida({ nombre: 'grande.pdf', mimeType: 'application/pdf', tamano: total, destino: { visibilidad: 'interna' } })
    const r1 = await files.subirTrozo(uploadId, { inicio: 0, cuerpo: new Uint8Array(4 * MiB) })
    expect(r1).toEqual({ completo: false, recibidos: 4 * MiB })
    const r2 = await files.subirTrozo(uploadId, { inicio: 4 * MiB, cuerpo: new Uint8Array(4 * MiB) })
    expect(r2).toEqual({ completo: false, recibidos: 8 * MiB })
    const r3 = await files.subirTrozo(uploadId, { inicio: 8 * MiB, cuerpo: new Uint8Array(MiB) })
    expect(r3).toEqual({ completo: true, archivoId: uploadId, url: `/api/archivos/${uploadId}` })
    const rangos = llamadas.filter((l) => l.url === SESION).map((l) => new Headers(l.init?.headers).get('content-range'))
    expect(rangos).toEqual([`bytes 0-${4 * MiB - 1}/${total}`, `bytes ${4 * MiB}-${8 * MiB - 1}/${total}`, `bytes ${8 * MiB}-${total - 1}/${total}`])
    expect(db.get(uploadId)).toMatchObject({ estado: 'activo', driveFileId: 'drive-file-1', driveSesionUrl: null })
  })

  test('rechaza trozos desordenados, demasiado grandes o no alineados', async () => {
    const { uploadId } = await files.iniciarSubida({ nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 9 * MiB, destino: { visibilidad: 'interna' } })
    await expect(files.subirTrozo(uploadId, { inicio: 4 * MiB, cuerpo: new Uint8Array(4 * MiB) })).rejects.toMatchObject({ status: 409, extra: { recibidos: 0 } })
    await expect(files.subirTrozo(uploadId, { inicio: 0, cuerpo: new Uint8Array(4 * MiB + 1) })).rejects.toMatchObject({ status: 413 })
    await expect(files.subirTrozo(uploadId, { inicio: 0, cuerpo: new Uint8Array(1000) })).rejects.toMatchObject({ status: 400 })
  })

  test('subida inexistente o ya confirmada: 404', async () => {
    await expect(files.subirTrozo('nada', { inicio: 0, cuerpo: new Uint8Array(1) })).rejects.toMatchObject({ status: 404 })
  })

  test('H2 (punto 6): 404/410 en el último trozo recupera el binario ya completo en Drive por calaireArchivoId', async () => {
    db.set('arch-rec', { estado: 'pendiente', tamano: 9, mimeType: 'application/pdf', bytesRecibidos: 0, driveSesionUrl: SESION })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        const u = String(url)
        if (u === SESION) return Response.json({ error: { message: 'gone' } }, { status: 404 })
        if (u.includes('/drive/v3/files?') && u.includes('calaireArchivoId')) {
          return Response.json({ files: [{ id: 'drive-ya-creado', size: '9' }] })
        }
        return fetchDrive(url, init)
      }),
    )

    const res = await files.subirTrozo('arch-rec', { inicio: 0, cuerpo: new Uint8Array(9) })
    expect(res).toEqual({ completo: true, archivoId: 'arch-rec', url: '/api/archivos/arch-rec' })
    expect(db.get('arch-rec')).toMatchObject({ estado: 'activo', driveFileId: 'drive-ya-creado', driveSesionUrl: null })
  })

  test('M5: 404/410 en el último trozo con binario en Drive de tamaño distinto da 410 y no confirma', async () => {
    db.set('arch-mismatch', { estado: 'pendiente', tamano: 9, mimeType: 'application/pdf', bytesRecibidos: 0, driveSesionUrl: SESION })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        const u = String(url)
        if (u === SESION) return Response.json({ error: { message: 'gone' } }, { status: 410 })
        if (u.includes('/drive/v3/files?') && u.includes('calaireArchivoId')) {
          return Response.json({ files: [{ id: 'drive-tamano-malo', size: '5' }] })
        }
        return fetchDrive(url, init)
      }),
    )

    await expect(files.subirTrozo('arch-mismatch', { inicio: 0, cuerpo: new Uint8Array(9) })).rejects.toMatchObject({
      status: 410,
      message: expect.stringMatching(/caducó/),
    })
    expect(db.get('arch-mismatch')).toMatchObject({ estado: 'retirado' })
    expect(db.get('arch-mismatch')?.driveFileId).toBeUndefined()
  })
})

describe('M4: infoArchivoSubido con subida caducada por el cron', () => {
  test('devuelve 410 con mensaje claro si el cron retiró la subida sin vincular; 404 en otros casos', async () => {
    db.set('archivoCaducado1', { estado: 'retirado', retiradoPor: 'sistema:huerfano-sin-vincular' })
    await expect(files.infoArchivoSubido('archivoCaducado1')).rejects.toMatchObject({
      status: 410,
      message: 'La subida caducó; vuelva a subir el archivo.',
    })

    db.set('archivoManual001', { estado: 'retirado', retiradoPor: 'user-1' })
    await expect(files.infoArchivoSubido('archivoManual001')).rejects.toMatchObject({
      status: 404,
      message: 'El archivo subido no está disponible. Súbalo de nuevo.',
    })
  })
})

describe('abrirDescarga', () => {
  test('sin permiso (Convex devuelve null): 404 sin tocar Drive', async () => {
    await expect(files.abrirDescarga('arch1')).rejects.toMatchObject({ status: 404 })
    expect(llamadas.some((l) => l.url.includes('alt=media'))).toBe(false)
  })

  test('proxy de Drive en streaming con nombre UTF-8 y Range', async () => {
    acceso = { proveedor: 'drive', driveFileId: 'drive-file-1', storageUrl: null, nombre: 'Acta N.º 3 – revisión.pdf', mimeType: 'application/pdf', tamano: 9 }
    const r = await files.abrirDescarga('arch1', { range: 'bytes=0-8' })
    expect(r.status).toBe(206)
    expect(r.headers.get('content-range')).toBe('bytes 0-8/9')
    expect(r.headers.get('content-disposition')).toContain("filename*=UTF-8''Acta%20N.%C2%BA%203%20%E2%80%93%20revisi%C3%B3n.pdf")
    expect(r.headers.get('cache-control')).toBe('private, no-store')
    expect(await r.text()).toBe('contenido')
  })

  test('F4.1: el token de Drive y el permiso se reutilizan en una ráfaga de rangos', async () => {
    acceso = { proveedor: 'drive', driveFileId: 'drive-file-1', storageUrl: null, nombre: 'informe.pdf', mimeType: 'application/pdf', tamano: 9 }
    const consultasAntes = vi.mocked(fetchQuery).mock.calls.length
    const respuestas = await Promise.all([files.abrirDescarga('arch1', { range: 'bytes=0-8' }), files.abrirDescarga('arch1', { range: 'bytes=0-8' })])
    await files.abrirDescarga('arch1', { range: 'bytes=0-8' })
    expect(llamadas.filter((l) => l.url.startsWith('https://oauth2.googleapis.com/token'))).toHaveLength(1)
    expect(llamadas.filter((l) => l.url.includes('fields=appProperties'))).toHaveLength(2) // las dos primeras, en paralelo; luego queda verificado
    expect(llamadas.filter((l) => l.url.includes('alt=media'))).toHaveLength(3)
    expect(vi.mocked(fetchQuery).mock.calls.length - consultasAntes).toBe(2) // la tercera usa el permiso cacheado
    expect(respuestas[0].headers.get('server-timing')).toMatch(/permiso;dur=\d+;desc="convex", almacen;dur=\d+;desc="drive"/)
    // El cuerpo se reenvía en streaming (no se lee en memoria).
    expect(respuestas[0].body).toBeInstanceOf(ReadableStream)
  })

  test('F4.1: retirar invalida el permiso cacheado', async () => {
    acceso = { proveedor: 'drive', driveFileId: 'drive-file-1', storageUrl: null, nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 9 }
    db.set('arch1', { estado: 'activo', driveFileId: 'drive-file-1' })
    await files.abrirDescarga('arch1')
    await files.retirar('arch1')
    acceso = null
    await expect(files.abrirDescarga('arch1')).rejects.toMatchObject({ status: 404 })
  })

  test('F4.1: un driveFileId que no pertenece al registro no se sirve', async () => {
    acceso = { proveedor: 'drive', driveFileId: 'ajeno', storageUrl: null, nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 9 }
    vinculoDrive = 'otro-archivo'
    await expect(files.abrirDescarga('arch1')).rejects.toMatchObject({ status: 404 })
  })

  test('F4 crítico #1: en línea solo PDF e imágenes, aislados con CSP sandbox', async () => {
    acceso = { proveedor: 'drive', driveFileId: 'drive-file-1', storageUrl: null, nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 9 }
    const r = await files.abrirDescarga('arch1', { inline: true })
    expect(r.headers.get('content-disposition')).toMatch(/^inline;/)
    expect(r.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
    files.limpiarCachesDescarga()
    acceso = { proveedor: 'drive', driveFileId: 'drive-file-1', storageUrl: null, nombre: 'x.html', mimeType: 'text/csv', tamano: 9 }
    const csv = await files.abrirDescarga('arch1', { inline: true })
    expect(csv.headers.get('content-disposition')).toMatch(/^attachment;/)
    expect(csv.headers.get('x-content-type-options')).toBe('nosniff')
  })

  test('F4 crítico #1: sin ARCHIVOS_SERVER_SECRET en Next responde 500 sin tocar Convex ni Drive', async () => {
    vi.stubEnv('ARCHIVOS_SERVER_SECRET', '')
    acceso = { proveedor: 'drive', driveFileId: 'drive-file-1', storageUrl: null, nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 9 }
    await expect(files.abrirDescarga('arch1')).rejects.toMatchObject({ status: 500 })
    expect(llamadas).toHaveLength(0)
  })

  test('heredado: proxy desde Convex Storage', async () => {
    acceso = { proveedor: 'convex', driveFileId: null, storageUrl: 'https://storage.test/abc', nombre: 'viejo.pdf', mimeType: 'application/pdf', tamano: 8 }
    const r = await files.abrirDescarga('arch1', { inline: true })
    expect(r.headers.get('content-disposition')).toMatch(/^inline;/)
    expect(await r.text()).toBe('heredado')
  })

  test('416 de Drive conserva Content-Range en el ArchivoError', async () => {
    acceso = { proveedor: 'drive', driveFileId: 'drive-file-1', storageUrl: null, nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 9 }
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => (
      String(url).includes('alt=media')
        ? new Response(null, { status: 416, headers: { 'content-range': 'bytes */9' } })
        : fetchDrive(url, init)
    )))
    await expect(files.abrirDescarga('arch1', { range: 'bytes=99-100' })).rejects.toMatchObject({
      status: 416,
      headers: { 'Content-Range': 'bytes */9' },
    })
  })

  test('error del almacén: 502 genérico', async () => {
    acceso = { proveedor: 'drive', driveFileId: 'x', storageUrl: null, nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 1 }
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => (String(url).includes('alt=media') ? new Response('fallo interno', { status: 500 }) : fetchDrive(url, init))))
    await expect(files.abrirDescarga('arch1')).rejects.toMatchObject({ status: 502 })
  })
})

describe('respuestaDesdeUrl', () => {
  test('URL propia de Drive: pasa por el permiso de Convex y reenvía Range', async () => {
    acceso = { proveedor: 'drive', driveFileId: 'drive-file-1', storageUrl: null, nombre: 'plan.pdf', mimeType: 'application/pdf', tamano: 9 }
    const r = await files.respuestaDesdeUrl('/api/archivos/arch1', { nombre: 'x', mimeType: 'x' }, { range: 'bytes=0-8' })
    expect(r.status).toBe(206)
    expect(r.headers.get('content-range')).toBe('bytes 0-8/9')
    const media = llamadas.find((l) => l.url.includes('alt=media'))!
    expect(new Headers(media.init?.headers).get('range')).toBe('bytes=0-8')
  })

  test('URL propia sin permiso: 404 (no 502)', async () => {
    await expect(files.respuestaDesdeUrl('/api/archivos/arch1', { nombre: 'x', mimeType: 'x' })).rejects.toMatchObject({ status: 404 })
  })

  test('URL firmada heredada: reenvía Range y conserva 206/Content-Range', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      llamadas.push({ url: String(url), init })
      const range = new Headers(init?.headers).get('range')
      return new Response('her', { status: range ? 206 : 200, headers: range ? { 'content-range': 'bytes 0-2/8', 'content-length': '3' } : {} })
    }))
    const r = await files.respuestaDesdeUrl('https://storage.test/abc', { nombre: 'viejo.pdf', mimeType: 'application/pdf' }, { range: 'bytes=0-2' })
    expect(new Headers(llamadas[0].init?.headers).get('range')).toBe('bytes=0-2')
    expect(r.status).toBe(206)
    expect(r.headers.get('content-range')).toBe('bytes 0-2/8')
    expect(r.headers.get('content-type')).toBe('application/pdf')
    const completo = await files.respuestaDesdeUrl('https://storage.test/abc', { nombre: 'viejo.pdf', mimeType: 'application/pdf' })
    expect(completo.status).toBe(200)
    expect(await completo.text()).toBe('her')
  })

  test('URL heredada: 416 conserva Content-Range; 404 del almacén es 404; otro fallo, 502', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 416, headers: { 'content-range': 'bytes */8' } })))
    await expect(files.respuestaDesdeUrl('https://storage.test/abc', { nombre: 'a', mimeType: 'application/pdf' }, { range: 'bytes=99-100' })).rejects.toMatchObject({
      status: 416,
      headers: { 'Content-Range': 'bytes */8' },
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 404 })))
    await expect(files.respuestaDesdeUrl('https://storage.test/abc', { nombre: 'a', mimeType: 'application/pdf' })).rejects.toMatchObject({ status: 404 })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('red') }))
    await expect(files.respuestaDesdeUrl('https://storage.test/abc', { nombre: 'a', mimeType: 'application/pdf' })).rejects.toMatchObject({ status: 502 })
  })
})

describe('F4 crítico #2: URL de sesión resumable', () => {
  test('nunca se envía un trozo fuera de la API de subida de Google Drive', async () => {
    for (const sessionUrl of ['https://atacante.example/hook', 'http://169.254.169.254/x', 'https://www.googleapis.com.evil.test/upload/drive/v3/files']) {
      await expect(drive.uploadGoogleDriveChunk({ sessionUrl, chunk: new Uint8Array(1), start: 0, total: 1 })).rejects.toThrow(/no es de Google Drive/)
    }
    expect(llamadas).toHaveLength(0)
  })

  test('una sesión guardada con URL ajena no se usa (subirTrozo responde 502 sin hacer fetch)', async () => {
    db.set('arch9', { estado: 'pendiente', tamano: 1, mimeType: 'application/pdf', bytesRecibidos: 0, driveSesionUrl: 'https://atacante.example/hook' })
    await expect(files.subirTrozo('arch9', { inicio: 0, cuerpo: new Uint8Array(1) })).rejects.toMatchObject({ status: 502 })
    expect(llamadas.some((l) => l.url.includes('atacante'))).toBe(false)
  })
})

describe('F4 robustez de la subida (#9, #10, #12)', () => {
  test('#10: reintento del último trozo ya confirmado devuelve completo (idempotente)', async () => {
    db.set('arch5', { estado: 'activo', tamano: 9 })
    expect(await files.subirTrozo('arch5', { inicio: 0, cuerpo: new Uint8Array(9) })).toMatchObject({ completo: true, archivoId: 'arch5' })
    await expect(files.subirTrozo('arch5', { inicio: 0, cuerpo: new Uint8Array(4) })).rejects.toMatchObject({ status: 409 })
    expect(llamadas.some((l) => l.url === SESION)).toBe(false)
  })

  test('#10: sesión de Drive caducada (410/404) → 410 sin reintentos y pendiente retirado', async () => {
    for (const status of [404, 410]) {
      db.set('arch6', { estado: 'pendiente', tamano: 9, mimeType: 'application/pdf', bytesRecibidos: 0, driveSesionUrl: SESION })
      vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => (String(url) === SESION ? Response.json({ error: { message: 'gone' } }, { status }) : fetchDrive(url, init))))
      await expect(files.subirTrozo('arch6', { inicio: 0, cuerpo: new Uint8Array(9) })).rejects.toMatchObject({ status: 410, message: expect.stringMatching(/caducó/) })
      expect(db.get('arch6')?.estado).toBe('retirado')
    }
  })

  test('#9: un 308 sin avance no se toma como progreso', async () => {
    db.set('arch7', { estado: 'pendiente', tamano: 8 * MiB, mimeType: 'application/pdf', bytesRecibidos: 0, driveSesionUrl: SESION })
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => (String(url) === SESION ? new Response(null, { status: 308 }) : fetchDrive(url, init))))
    await expect(files.subirTrozo('arch7', { inicio: 0, cuerpo: new Uint8Array(4 * MiB) })).rejects.toMatchObject({ status: 502 })
    expect(db.get('arch7')?.bytesRecibidos).toBe(0)
  })

  test('#9: subida desde el servidor con 308 sin avance termina (sin bucle infinito)', async () => {
    heredados = [{ archivoId: 'h9', nombre: 'n.pdf', mimeType: 'application/pdf', tamano: 8, rondaId: null, entidadTipo: null, storageUrl: 'https://storage.test/h9' }]
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => (String(url) === SESION ? new Response(null, { status: 308 }) : fetchDrive(url, init))))
    const r = await files.copiarHeredadosADrive({ dryRun: false })
    expect(r.fallidos).toEqual([{ archivoId: 'h9', error: 'Google Drive no confirmó el avance de la subida.' }])
  })

  test('#9: un heredado de 0 bytes no se intenta copiar', async () => {
    heredados = [{ archivoId: 'h0', nombre: 'vacio.pdf', mimeType: 'application/pdf', tamano: 0, rondaId: null, entidadTipo: null, storageUrl: 'https://storage.test/h0' }]
    const r = await files.copiarHeredadosADrive({ dryRun: false })
    expect(r.fallidos).toEqual([{ archivoId: 'h0', error: 'Archivo vacío: no se copia.' }])
    expect(llamadas.some((l) => l.url.includes('storage.test'))).toBe(false)
  })

  test('#12 / punto 6: subidas simultáneas crean la carpeta una sola vez y usan la más antigua', async () => {
    let creadas = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      llamadas.push({ url: u, init })
      if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'at', expires_in: 3600 })
      if (u.includes('/drive/v3/files?') && (!init?.method || init.method === 'GET')) {
        // Antes de crear no hay nada; después, otra instancia ya había creado una más antigua.
        return Response.json({ files: creadas ? [{ id: 'carpeta-antigua' }, { id: `carpeta-${creadas}` }] : [] })
      }
      if (u.includes('/drive/v3/files') && init?.method === 'POST') return Response.json({ id: `carpeta-${++creadas}` })
      return new Response('no', { status: 404 })
    }))
    const ids = await Promise.all([files.carpetaArchivos(['R-1']), files.carpetaArchivos(['R-1']), files.carpetaArchivos(['R-1'])])
    expect(new Set(ids)).toEqual(new Set(['carpeta-antigua']))
    expect(creadas).toBe(1) // tres llamadas simultáneas: una sola creación (luego aparece la más antigua)
    const busqueda = llamadas.find((l) => l.url.includes('/drive/v3/files?') && (!l.init?.method || l.init.method === 'GET'))!
    expect(new URL(busqueda.url).searchParams.get('orderBy')).toBe('createdTime')
  })
})

describe('retirar', () => {
  test('manda a la papelera de Drive (PATCH trashed), no DELETE, y confirma papelera', async () => {
    const { uploadId } = await files.iniciarSubida({ nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 10, destino: { visibilidad: 'interna' } })
    await files.subirTrozo(uploadId, { inicio: 0, cuerpo: new Uint8Array(10) })
    await files.retirar(uploadId)
    const patch = llamadas.find((l) => l.init?.method === 'PATCH')!
    expect(patch.url).toContain('/files/drive-file-1')
    expect(JSON.parse(String(patch.init?.body))).toEqual({ trashed: true })
    expect(llamadas.some((l) => l.init?.method === 'DELETE')).toBe(false)
    expect(db.get(uploadId)).toMatchObject({ estado: 'retirado', papeleraPendiente: false })
  })

  test('H2 (punto 4): si Drive falla con 500 deja papelera pendiente y un segundo retirar logra completarla', async () => {
    const { uploadId } = await files.iniciarSubida({ nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 10, destino: { visibilidad: 'interna' } })
    await files.subirTrozo(uploadId, { inicio: 0, cuerpo: new Uint8Array(10) })

    let fallarPatch = true
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        if (init?.method === 'PATCH' && fallarPatch) {
          llamadas.push({ url: String(url), init })
          return Response.json({ error: { message: 'drive caido' } }, { status: 500 })
        }
        return fetchDrive(url, init)
      }),
    )

    await expect(files.retirar(uploadId)).rejects.toMatchObject({ status: 502 })
    expect(db.get(uploadId)).toMatchObject({ estado: 'retirado', papeleraPendiente: true, papeleraIntentos: 1 })
    expect(String(db.get(uploadId)?.papeleraError)).toContain('drive caido')

    fallarPatch = false
    await files.retirar(uploadId)
    expect(db.get(uploadId)).toMatchObject({ estado: 'retirado', papeleraPendiente: false, papeleraError: null })

    // Un tercer retirar ya no debe llamar a Drive (la papelera ya quedó confirmada).
    const patchesAntes = llamadas.filter((l) => l.init?.method === 'PATCH').length
    await files.retirar(uploadId)
    expect(llamadas.filter((l) => l.init?.method === 'PATCH')).toHaveLength(patchesAntes)
  })

  test('H2 (punto 4): 404 en Drive al mover a papelera se trata como resuelto', async () => {
    const { uploadId } = await files.iniciarSubida({ nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 10, destino: { visibilidad: 'interna' } })
    await files.subirTrozo(uploadId, { inicio: 0, cuerpo: new Uint8Array(10) })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
          llamadas.push({ url: String(url), init })
          return Response.json({ error: { message: 'not found' } }, { status: 404 })
        }
        return fetchDrive(url, init)
      }),
    )

    await expect(files.retirar(uploadId)).resolves.toBeUndefined()
    expect(db.get(uploadId)).toMatchObject({ estado: 'retirado', papeleraPendiente: false })
  })
})

describe('contentDisposition', () => {
  test('respaldo ASCII sin comillas', async () => {
    const { contentDisposition } = await import('@/lib/archivos')
    expect(contentDisposition('año "x".pdf')).toBe(`attachment; filename="ano _x_.pdf"; filename*=UTF-8''a%C3%B1o%20%22x%22.pdf`)
  })
})

describe('copiarHeredadosADrive (fase 2 de la migración)', () => {
  test('dryRun por defecto: lista sin descargar ni subir y sin exponer URLs', async () => {
    heredados = [{ archivoId: 'h1', nombre: 'viejo.pdf', mimeType: 'application/pdf', tamano: 8, rondaId: 'r1', entidadTipo: 'sgcEvidenciaVersiones', storageUrl: 'https://storage.test/h1' }]
    const r = await files.copiarHeredadosADrive()
    expect(r.dryRun).toBe(true)
    expect(JSON.stringify(r)).not.toContain('storage.test')
    expect(llamadas.some((l) => l.url.includes('storage.test') || l.url.includes('upload'))).toBe(false)
    expect(r.resumen).toEqual({ pendientes: 1, bytes: 8, copiados: 0, fallidos: 0 })
    expect(r).toMatchObject({ cursor: null, terminado: true })
  })

  test('copia, valida tamaño y marca; los fallos no detienen el lote', async () => {
    heredados = [
      { archivoId: 'h1', nombre: 'viejo.pdf', mimeType: 'application/pdf', tamano: 8, rondaId: 'r1', entidadTipo: 'sgcEvidenciaVersiones', storageUrl: 'https://storage.test/h1' },
      { archivoId: 'h2', nombre: 'roto.pdf', mimeType: 'application/pdf', tamano: 99, rondaId: null, entidadTipo: null, storageUrl: 'https://storage.test/h2' },
    ]
    const r = await files.copiarHeredadosADrive({ dryRun: false })
    expect(r.copiados).toEqual(['h1'])
    expect(r.fallidos).toEqual([{ archivoId: 'h2', error: 'El tamaño descargado no coincide.' }])
    expect(copiasMarcadas).toEqual([{ servidor: process.env.ARCHIVOS_SERVER_SECRET, archivoId: 'h1', driveFileId: 'drive-file-1', driveFolderId: 'carpeta-sgcEvidenciaVersiones', tamano: 8 }])
  })
})
