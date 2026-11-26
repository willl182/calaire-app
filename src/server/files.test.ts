import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@workos-inc/authkit-nextjs', () => ({ withAuth: vi.fn(async () => ({ accessToken: 'tok' })) }))

type Fila = Record<string, unknown>
const db = new Map<string, Fila>()
let siguiente = 0
let acceso: Fila | null = null
let referencia: Fila | null = null
let denegarReferencia = false
let fallarAvance = false
const carpetasDrive = new Set<string>()

function pdfBytes(tamano: number) {
  const bytes = new Uint8Array(tamano)
  bytes.set(new TextEncoder().encode('%PDF-'))
  return bytes
}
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
    if (nombre.endsWith('registrarSesionSubida')) Object.assign(fila, {
      driveSesionUrl: args.driveSesionUrl,
      driveFolderId: args.driveFolderId,
    })
    if (nombre.endsWith('descartarSubidaPendiente') && fila.estado === 'pendiente') fila.estado = 'retirado'
    if (nombre.endsWith('avanzarSubida') && fallarAvance) throw new Error('Convex temporalmente indisponible')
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
    if (nombre.endsWith('Descarga')) {
      if (denegarReferencia) throw new Error('No tiene acceso al recurso.')
      return referencia
    }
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
    expect(init?.redirect).toBe('manual')
    const rango = new Headers(init?.headers).get('content-range') ?? ''
    if (rango.startsWith('bytes */')) {
      const total = Number(rango.slice('bytes */'.length))
      if (recibidosDrive === total) return Promise.resolve(Response.json({ id: 'drive-file-1', size: total }))
      return Promise.resolve(new Response(null, { status: 308, headers: recibidosDrive ? { range: `bytes=0-${recibidosDrive - 1}` } : {} }))
    }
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
  if (u.includes('/drive/v3/files?') && (!init?.method || init.method === 'GET')) {
    const nombre = new URL(u).searchParams.get('q')?.match(/name = '([^']+)'/)?.[1]
    return Promise.resolve(Response.json({ files: nombre && carpetasDrive.has(nombre) ? [{ id: `carpeta-${nombre}` }] : [] }))
  }
  if (u.includes('/drive/v3/files') && init?.method === 'POST') {
    const nombre = JSON.parse(String(init.body)).name
    carpetasDrive.add(nombre)
    return Promise.resolve(Response.json({ id: `carpeta-${nombre}` }))
  }
  return Promise.resolve(new Response('no', { status: 404 }))
}

beforeEach(() => {
  db.clear()
  siguiente = 0
  llamadas = []
  recibidosDrive = 0
  acceso = null
  referencia = null
  denegarReferencia = false
  fallarAvance = false
  carpetasDrive.clear()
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
    const r1 = await files.subirTrozo(uploadId, { inicio: 0, cuerpo: pdfBytes(4 * MiB) })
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

    const res = await files.subirTrozo('arch-rec', { inicio: 0, cuerpo: pdfBytes(9) })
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

    await expect(files.subirTrozo('arch-mismatch', { inicio: 0, cuerpo: pdfBytes(9) })).rejects.toMatchObject({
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
    acceso = { proveedor: 'drive', driveFileId: 'drive-file-1', storageUrl: null, nombre: 'informe.pdf', mimeType: 'application/pdf', tamano: 9, cacheable: true }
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
    acceso = { proveedor: 'drive', driveFileId: 'drive-file-1', storageUrl: null, nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 9, cacheable: true }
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
      await expect(drive.getGoogleDriveResumableStatus(sessionUrl, 1)).rejects.toThrow(/no es de Google Drive/)
    }
    expect(llamadas).toHaveLength(0)
  })

  test('una sesión guardada con URL ajena no se usa (subirTrozo responde 502 sin hacer fetch)', async () => {
    db.set('arch9', { estado: 'pendiente', tamano: 1, mimeType: 'text/plain', bytesRecibidos: 0, driveSesionUrl: 'https://atacante.example/hook' })
    await expect(files.subirTrozo('arch9', { inicio: 0, cuerpo: new Uint8Array(1) })).rejects.toMatchObject({ status: 502 })
    expect(llamadas.some((l) => l.url.includes('atacante'))).toBe(false)
  })
})

describe('F4 robustez de la subida (#9, #10, #12)', () => {
  test('#10: reintento del último trozo ya confirmado devuelve completo (idempotente)', async () => {
    db.set('arch5', { estado: 'activo', tamano: 9 })
    expect(await files.subirTrozo('arch5', { inicio: 0, cuerpo: pdfBytes(9) })).toMatchObject({ completo: true, archivoId: 'arch5' })
    await expect(files.subirTrozo('arch5', { inicio: 0, cuerpo: new Uint8Array(4) })).rejects.toMatchObject({ status: 409 })
    expect(llamadas.some((l) => l.url === SESION)).toBe(false)
  })

  test('#10: sesión de Drive caducada (410/404) → 410 sin reintentos y pendiente retirado', async () => {
    for (const status of [404, 410]) {
      db.set('arch6', { estado: 'pendiente', tamano: 9, mimeType: 'application/pdf', bytesRecibidos: 0, driveSesionUrl: SESION })
      vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => (String(url) === SESION ? Response.json({ error: { message: 'gone' } }, { status }) : fetchDrive(url, init))))
      await expect(files.subirTrozo('arch6', { inicio: 0, cuerpo: pdfBytes(9) })).rejects.toMatchObject({ status: 410, message: expect.stringMatching(/caducó/) })
      expect(db.get('arch6')?.estado).toBe('retirado')
    }
  })

  test('#9: un 308 sin avance no se toma como progreso', async () => {
    db.set('arch7', { estado: 'pendiente', tamano: 8 * MiB, mimeType: 'application/pdf', bytesRecibidos: 0, driveSesionUrl: SESION })
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => (String(url) === SESION ? new Response(null, { status: 308 }) : fetchDrive(url, init))))
    await expect(files.subirTrozo('arch7', { inicio: 0, cuerpo: pdfBytes(4 * MiB) })).rejects.toMatchObject({ status: 502 })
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
        return Response.json({ files: creadas ? [{ id: 'carpeta-antigua', createdTime: '2020-01-01' }, { id: `carpeta-${creadas}`, createdTime: '2020-01-02' }] : [] })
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
    await files.subirTrozo(uploadId, { inicio: 0, cuerpo: pdfBytes(10) })
    await files.retirar(uploadId)
    const patch = llamadas.find((l) => l.init?.method === 'PATCH')!
    expect(patch.url).toContain('/files/drive-file-1')
    expect(JSON.parse(String(patch.init?.body))).toEqual({ trashed: true })
    expect(llamadas.some((l) => l.init?.method === 'DELETE')).toBe(false)
    expect(db.get(uploadId)).toMatchObject({ estado: 'retirado', papeleraPendiente: false })
  })

  test('H2 (punto 4): si Drive falla con 500 deja papelera pendiente y un segundo retirar logra completarla', async () => {
    const { uploadId } = await files.iniciarSubida({ nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 10, destino: { visibilidad: 'interna' } })
    await files.subirTrozo(uploadId, { inicio: 0, cuerpo: pdfBytes(10) })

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
    await files.subirTrozo(uploadId, { inicio: 0, cuerpo: pdfBytes(10) })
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

describe('seguridad y consistencia de archivos', () => {
  const drivePdf = { proveedor: 'drive', driveFileId: 'drive-file-1', storageUrl: null, nombre: 'acta.pdf', mimeType: 'application/pdf', tamano: 9 }
  const destino = { visibilidad: 'interna' as const }

  test('un vínculo verificado para A no autoriza el mismo binario para B', async () => {
    acceso = { ...drivePdf, cacheable: true }
    await expect(files.abrirDescarga('arch1')).resolves.toMatchObject({ status: 200 })
    await expect(files.abrirDescarga('arch2')).rejects.toMatchObject({ status: 404 })
    expect(llamadas.filter((l) => l.url.includes('fields=appProperties'))).toHaveLength(2)
    expect(llamadas.filter((l) => l.url.includes('alt=media'))).toHaveLength(1)
  })

  test('la despublicación se aplica en la siguiente descarga con el vínculo de Drive caliente', async () => {
    acceso = { ...drivePdf, cacheable: false }
    await expect(files.abrirDescarga('arch1')).resolves.toMatchObject({ status: 200 })
    await expect(files.abrirDescarga('arch1')).resolves.toMatchObject({ status: 200 })
    expect(llamadas.filter((l) => l.url.includes('fields=appProperties'))).toHaveLength(1)
    acceso = null
    await expect(files.abrirDescarga('arch1')).rejects.toMatchObject({ status: 404 })
  })

  test('el 404 del padre invalida la ruta y reintenta una vez con el mismo registro', async () => {
    let padre = 'padre-viejo'
    const padresSesion: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.includes('uploadType=resumable')) {
        const [id] = JSON.parse(String(init?.body)).parents as string[]
        padresSesion.push(id)
        if (id !== padre) return Response.json({ error: { message: 'File not found' } }, { status: 404 })
      }
      if (u.includes('/drive/v3/files?') && init?.method === 'GET') {
        const q = new URL(u).searchParams.get('q')
        return Response.json({ files: [{ id: q?.includes(files.CARPETA_ARCHIVOS_APP) ? 'app' : padre }] })
      }
      return fetchDrive(url, init)
    }))
    await files.carpetaArchivos(['ronda'])
    padre = 'padre-nuevo'
    const { uploadId } = await files.iniciarSubida({ nombre: 'acta.pdf', mimeType: 'application/pdf', tamano: 9, destino: { ...destino, ruta: ['ronda'] } })
    expect(padresSesion).toEqual(['padre-viejo', 'padre-nuevo'])
    expect(db.size).toBe(1)
    expect(db.get(uploadId)?.driveFolderId).toBe('padre-nuevo')
  })

  test('una carpeta expira y un listado posterior a crear que falla no deja un id provisional', async () => {
    const ahora = vi.spyOn(Date, 'now')
    try {
      let segundoListado = false
      vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
        const u = String(url)
        if (init?.method === 'GET' && segundoListado) return new Response(null, { status: 500 })
        if (init?.method === 'POST' && u.includes('/drive/v3/files')) segundoListado = true
        return fetchDrive(url, init)
      }))
      await expect(files.carpetaArchivos([])).rejects.toMatchObject({ status: 500 })
      vi.stubGlobal('fetch', vi.fn(fetchDrive))
      await expect(files.carpetaArchivos([])).resolves.toBe(`carpeta-${files.CARPETA_ARCHIVOS_APP}`)
      ahora.mockReturnValue(Date.now() + 6 * 60_000)
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ files: [{ id: 'nueva' }] })))
      await expect(files.carpetaArchivos([])).resolves.toBe('nueva')
    } finally {
      ahora.mockRestore()
    }
  })

  test('resolutores independientes Next y Convex adoptan el mismo id entre homónimas', async () => {
    const { carpetaArchivosDrive } = await import('../../convex/_lib/driveNode')
    const fecha = '2026-01-01T00:00:00.000Z'
    let creaciones = 0
    let liberar: () => void = () => undefined
    const ambasCreadas = new Promise<void>((resolve) => { liberar = resolve })
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = new URL(url)
      if (u.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'at' })
      if (init?.method === 'POST') {
        const id = ++creaciones === 1 ? 'z' : 'a'
        if (creaciones === 2) liberar()
        await ambasCreadas
        return Response.json({ id })
      }
      if (creaciones < 2) return Response.json({ files: [] })
      return Response.json({ files: [
        { id: '0', createdTime: '2026-01-02T00:00:00.000Z' },
        { id: 'z', createdTime: fecha },
        { id: 'a', createdTime: fecha },
      ] })
    }))
    await expect(Promise.all([files.carpetaArchivos([]), carpetaArchivosDrive([])])).resolves.toEqual(['a', 'a'])
    expect(creaciones).toBe(2)
  })

  test('Drive y Storage devuelven 504 si las cabeceras exceden el plazo', async () => {
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const controlador = new AbortController()
      queueMicrotask(() => controlador.abort(new DOMException('plazo agotado', 'TimeoutError')))
      return controlador.signal
    })
    try {
      vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
        if (!String(url).includes('alt=media') && !String(url).includes('storage.test')) return fetchDrive(url, init)
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
        })
      }))
      acceso = drivePdf
      await expect(files.abrirDescarga('arch1')).rejects.toMatchObject({ status: 504, message: expect.stringMatching(/tardó/) })
      await expect(files.respuestaDesdeUrl('https://storage.test/abc', drivePdf)).rejects.toMatchObject({ status: 504 })
    } finally {
      vi.restoreAllMocks()
    }
  })

  test('el plazo de cabeceras no interrumpe el streaming y se conserva Accept-Ranges si el origen lo envía', async () => {
    const reloj = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(reloj.signal)
    let senal: AbortSignal | null | undefined
    try {
      vi.stubGlobal('fetch', vi.fn(async (_url: string | URL, init?: RequestInit) => {
        senal = init?.signal
        return new Response('contenido', { headers: { 'accept-ranges': 'bytes' } })
      }))
      const res = await files.respuestaDesdeUrl('https://storage.test/abc', drivePdf)
      reloj.abort()
      expect(senal?.aborted).toBe(false)
      expect(res.headers.get('accept-ranges')).toBe('bytes')
      expect(await res.text()).toBe('contenido')
    } finally {
      timeout.mockRestore()
    }
  })

  test('tras aceptar un trozo y fallar Convex, el reintento consulta Drive sin reenviarlo', async () => {
    const { uploadId } = await files.iniciarSubida({ nombre: 'x.pdf', mimeType: 'application/pdf', tamano: 8 * MiB, destino })
    const trozo = { inicio: 0, cuerpo: pdfBytes(4 * MiB) }
    fallarAvance = true
    await expect(files.subirTrozo(uploadId, trozo)).rejects.toMatchObject({ status: 500 })
    expect(db.get(uploadId)?.bytesRecibidos).toBe(0)
    fallarAvance = false
    await expect(files.subirTrozo(uploadId, { ...trozo, reintento: true })).resolves.toEqual({ completo: false, recibidos: 4 * MiB })
    expect(llamadas.filter((l) => l.url === SESION).map((l) => new Headers(l.init?.headers).get('content-range'))).toEqual([
      `bytes 0-${4 * MiB - 1}/${8 * MiB}`, `bytes */${8 * MiB}`,
    ])
    expect(db.get(uploadId)?.bytesRecibidos).toBe(4 * MiB)
  })

  test('un error de red tras completar Drive se recupera al consultar el estado', async () => {
    const { uploadId } = await files.iniciarSubida({ nombre: 'x.pdf', mimeType: 'application/pdf', tamano: 9, destino })
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      const respuesta = await fetchDrive(url, init)
      if (String(url) === SESION && init?.body) throw new TypeError('conexión perdida')
      return respuesta
    }))
    await expect(files.subirTrozo(uploadId, { inicio: 0, cuerpo: pdfBytes(9) })).resolves.toMatchObject({ completo: true })
    expect(db.get(uploadId)).toMatchObject({ estado: 'activo', driveFileId: 'drive-file-1' })
  })

  test('un desajuste de offset toma el progreso de Drive y lo devuelve al cliente', async () => {
    const tamano = 8 * MiB
    const { uploadId } = await files.iniciarSubida({ nombre: 'x.pdf', mimeType: 'application/pdf', tamano, destino })
    recibidosDrive = 4 * MiB
    await expect(files.subirTrozo(uploadId, { inicio: 2 * MiB, cuerpo: new Uint8Array(4 * MiB) })).rejects.toMatchObject({
      status: 409, extra: { recibidos: 4 * MiB },
    })
    expect(db.get(uploadId)?.bytesRecibidos).toBe(4 * MiB)
    expect(llamadas.filter((l) => l.url === SESION)).toHaveLength(1)
  })

  test.each([
    ['application/pdf', [0x25, 0x50, 0x44, 0x46, 0x2d]],
    ['image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
    ['image/jpeg', [0xff, 0xd8, 0xff]],
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', [0x50, 0x4b]],
    ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', [0x50, 0x4b]],
  ])('valida la firma de %s en servidor y descarta una subida pendiente inválida', async (mimeType, firma) => {
    const contenido = new Uint8Array(firma.length)
    const args = { nombre: 'archivo', mimeType, destino: { ...destino, entidadId: 'entidad' } }
    await expect(files.subirArchivoServidor({ ...args, contenido })).rejects.toMatchObject({ status: 415 })
    expect(llamadas).toHaveLength(0)
    const { uploadId } = await files.iniciarSubida({ ...args, tamano: contenido.byteLength })
    await expect(files.subirTrozo(uploadId, { inicio: 0, cuerpo: contenido })).rejects.toMatchObject({ status: 415 })
    expect(db.get(uploadId)?.estado).toBe('retirado')
    expect(llamadas.some((l) => l.url === SESION)).toBe(false)
    await expect(files.subirArchivoServidor({ ...args, contenido: new Uint8Array(firma) })).resolves.toMatchObject({ mimeType })
  })

  test('las rutas SGC y ARL validan el recurso y sirven heredados o Drive con Range', async () => {
    const sgc = await import('@/app/api/sgc/archivos/[tipo]/[id]/[archivo]/route')
    const arl = await import('@/app/api/fichas/[fichaId]/acompanantes/[acompananteId]/arl/route')
    const request = new Request('https://app.test/archivo', { headers: { range: 'bytes=0-3' } })
    const rutas = [
      () => sgc.GET(request, { params: Promise.resolve({ tipo: 'recurso', id: 'recurso1', archivo: 'definitivo' }) }),
      () => arl.GET(request, { params: Promise.resolve({ fichaId: 'ficha1', acompananteId: 'persona1' }) }),
    ]
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      if (String(url).includes('storage.test')) {
        expect(new Headers(init?.headers).get('range')).toBe('bytes=0-3')
        return new Response('here', { status: 206, headers: { 'content-range': 'bytes 0-3/8' } })
      }
      return fetchDrive(url, init)
    }))
    for (const descargar of rutas) {
      denegarReferencia = true
      expect((await descargar()).status).toBe(403)
      denegarReferencia = false
      referencia = { archivoId: null, storageUrl: 'https://storage.test/firmada', nombre: 'antiguo.pdf', mimeType: 'application/pdf' }
      const heredado = await descargar()
      expect(heredado.status).toBe(206)
      expect(heredado.headers.get('content-range')).toBe('bytes 0-3/8')
      expect(heredado.headers.get('location')).toBeNull()
      expect(await heredado.text()).toBe('here')
      referencia = { ...referencia, archivoId: 'arch1', storageUrl: null }
      acceso = drivePdf
      expect((await descargar()).status).toBe(206)
      expect(new Headers(llamadas.findLast((l) => l.url.includes('alt=media'))?.init?.headers).get('range')).toBe('bytes=0-3')
    }
  })
})

test('aplica un plazo corto al token y la sesión y uno mayor a los bytes de subida', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout')
  try {
    const { uploadId } = await files.iniciarSubida({
      nombre: 'x.csv', mimeType: 'text/csv', tamano: 3, destino: { visibilidad: 'interna' },
    })
    await expect(files.subirTrozo(uploadId, { inicio: 0, cuerpo: new TextEncoder().encode('a,b') })).resolves.toMatchObject({ completo: true })
    expect(timeout.mock.calls).toEqual([[15_000], [15_000], [90_000]])
    expect(llamadas.every((l) => l.init?.signal instanceof AbortSignal)).toBe(true)
  } finally {
    timeout.mockRestore()
  }
})
