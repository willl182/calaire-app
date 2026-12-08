import { createHash } from 'node:crypto'
import { ConvexError } from 'convex/values'
import { getFunctionName, type FunctionArgs } from 'convex/server'
import { withAuth } from '@workos-inc/authkit-nextjs'
import { api } from '../../convex/_generated/api'
import { convexTest } from 'convex-test'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import schema from '../../convex/schema'

vi.mock('server-only', () => ({}))
vi.mock('@workos-inc/authkit-nextjs', () => ({ withAuth: vi.fn(async () => ({ accessToken: 'tok' })) }))

const convexModules = import.meta.glob('../../convex/**/*.ts')
for (const k of Object.keys(convexModules)) {
  if (k.endsWith('.test.ts')) delete convexModules[k]
}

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
let heredadosSinBinario: Fila[] = []
let reclamos = new Map<string, string>()
let errorMarcarCopiado: Error | null = null
let interceptarLiberacion: (() => boolean) | null = null
let confirmacionTardia: FunctionArgs<typeof api.archivos.index.marcarCopiadoADrive> | null = null
let onMarcarCopiado: ((args: Fila) => void) | null = null
let estadoArchivoOverride: ((archivoId: string) => Fila | null) | null = null
let candidatosDepuracionResp: Fila | null = null
const copiasMarcadas: Fila[] = []
const reclamosLiberados: Fila[] = []
const depuracionLlamadas: Fila[] = []
const verificacionesRegistradas: Fila[] = []
let convexReal: ReturnType<ReturnType<typeof convexTest>['withIdentity']> | null = null

vi.mock('convex/nextjs', () => ({
  fetchMutation: vi.fn(async (ref: never, args: Fila) => {
    const nombre = getFunctionName(ref)
    if (convexReal) {
      if (errorMarcarCopiado && nombre.endsWith('marcarCopiadoADrive')) {
        confirmacionTardia = args as FunctionArgs<typeof api.archivos.index.marcarCopiadoADrive>
        throw errorMarcarCopiado
      }
      return (convexReal.mutation as (r: unknown, a: unknown) => Promise<unknown>)(ref, args)
    }
    if (nombre.endsWith('reclamarCopiaADrive')) {
      const id = String(args.archivoId)
      const ejecucionId = String(args.ejecucionId)
      const actual = reclamos.get(id)
      if (actual && actual !== ejecucionId) return { reclamado: false, motivo: 'en_curso' }
      reclamos.set(id, ejecucionId)
      return { reclamado: true, motivo: null }
    }
    if (nombre.endsWith('liberarReclamoCopia')) {
      const id = String(args.archivoId)
      if (interceptarLiberacion) return interceptarLiberacion()
      const liberado = reclamos.get(id) === String(args.ejecucionId)
      if (liberado) reclamos.delete(id)
      if (liberado && args.traspasarA) reclamos.set(id, String(args.traspasarA))
      reclamosLiberados.push(args)
      return liberado
    }
    if (nombre.endsWith('marcarCopiadoADrive')) {
      if (onMarcarCopiado) onMarcarCopiado(args)
      if (errorMarcarCopiado) throw errorMarcarCopiado
      copiasMarcadas.push(args)
      reclamos.delete(String(args.archivoId))
      return null
    }
    if (nombre.endsWith('depurarStorageMigrado')) {
      depuracionLlamadas.push(args)
      const verificados = (args.verificados as Array<{ archivoId: string; tamanoVerificado: number }>) ?? []
      return {
        borrados: verificados.map((v) => v.archivoId),
        sinBinarioIds: [],
        rechazadosRevalidacion: [],
        omitidos: { sinVerificacion: 0, antiguedadInsuficiente: 0, referenciadoComoUnicoOrigen: 0, tamanoDistinto: 0, sinBinarioStorage: 0 },
        bytesRecuperables: verificados.reduce((acc, v) => acc + v.tamanoVerificado, 0),
        porEntidad: {},
      }
    }
    if (nombre.endsWith('registrarVerificacionDrive')) {
      verificacionesRegistradas.push(args)
      return { ok: true }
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
    if (convexReal) return (convexReal.query as (r: unknown, a: unknown) => Promise<unknown>)(ref, args)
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
    if (nombre.endsWith('estadoArchivoMigracion')) {
      const id = String(args.archivoId)
      if (estadoArchivoOverride) return estadoArchivoOverride(id)
      const marcado = copiasMarcadas.find((c) => c.archivoId === id)
      if (marcado) {
        return { archivoId: id, proveedor: 'drive', estado: 'activo', driveFileId: marcado.driveFileId, copiaReclamadaPor: null }
      }
      return { archivoId: id, proveedor: 'convex', estado: 'activo', driveFileId: null, copiaReclamadaPor: reclamos.get(id) ?? null }
    }
    if (nombre.endsWith('candidatosDepuracionStorage')) {
      return (
        candidatosDepuracionResp ?? {
          antiguedadMinimaDias: args.antiguedadMinimaDias ?? 7,
          revisados: 0,
          candidatos: [],
          candidatosReverificacion: [],
          sinBinarioIds: [],
          bloqueadosDominio: [],
          omitidos: { sinVerificacion: 0, antiguedadInsuficiente: 0, referenciadoComoUnicoOrigen: 0, tamanoDistinto: 0, sinBinarioStorage: 0 },
          fueraDeAlcance: { sinVerificacionPreHito4: 0, superaLimiteTamano: 0 },
          cursor: null,
          terminado: true,
        }
      )
    }
    if (nombre.endsWith('heredadosPendientesDeCopia')) {
      const inicio = typeof args.cursor === 'string' && args.cursor ? Number(args.cursor) : 0
      const limite = typeof args.limite === 'number' ? args.limite : heredados.length || 20
      const fin = Math.min(inicio + limite, heredados.length)
      const pendientes = heredados.slice(inicio, fin)
      const sinBinario = inicio === 0 ? heredadosSinBinario : []
      const terminado = fin >= heredados.length
      return {
        pendientes,
        sinBinario,
        revisados: pendientes.length + sinBinario.length,
        cursor: terminado ? null : String(fin),
        terminado,
      }
    }
    return null
  }),
}))

const SESION = 'https://www.googleapis.com/upload/drive/v3/files?upload_id=SECRETO'
const MiB = 1024 * 1024
type Llamada = { url: string; init?: RequestInit }
let llamadas: Llamada[] = []
let recibidosDrive = 0
let partesSubidas: Uint8Array[] = []
let vinculoDrive = 'arch1'
let driveChecksumOverride: { md5Checksum?: string | null; sha256Checksum?: string | null } | null = null
let driveMetaById = new Map<string, Fila | '404' | 'error'>()
let driveFileSeq = 0

function fetchDrive(url: string | URL, init?: RequestInit): Promise<Response> {
  const u = String(url)
  llamadas.push({ url: u, init })
  if (u.startsWith('https://oauth2.googleapis.com/token')) return Promise.resolve(Response.json({ access_token: 'at', expires_in: 3600 }))
  if (u.includes('uploadType=resumable')) {
    recibidosDrive = 0
    partesSubidas = []
    return Promise.resolve(new Response(null, { status: 200, headers: { location: SESION } }))
  }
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
    if (init?.body instanceof Uint8Array) partesSubidas.push(init.body)
    recibidosDrive = Number(fin) + 1
    if (recibidosDrive < Number(total)) return Promise.resolve(new Response(null, { status: 308, headers: { range: `bytes=0-${fin}` } }))
    const completo = Buffer.concat(partesSubidas.map((p) => Buffer.from(p)))
    const md5Checksum = driveChecksumOverride !== null
      ? driveChecksumOverride.md5Checksum
      : createHash('md5').update(completo).digest('hex')
    const sha256Checksum = driveChecksumOverride !== null
      ? driveChecksumOverride.sha256Checksum
      : createHash('sha256').update(completo).digest('hex')
    const id = `drive-file-${++driveFileSeq}`
    return Promise.resolve(Response.json({ id, size: total, md5Checksum, sha256Checksum }))
  }
  const matchGet = u.match(/\/drive\/v3\/files\/([^/?]+)\?/)
  if (matchGet && (!init?.method || init.method === 'GET')) {
    const fileId = decodeURIComponent(matchGet[1])
    if (u.includes('alt=media')) {
      const range = new Headers(init?.headers).get('range')
      return Promise.resolve(new Response('contenido', { status: range ? 206 : 200, headers: { 'content-length': '9', ...(range ? { 'content-range': 'bytes 0-8/9' } : {}) } }))
    }
    if (driveMetaById.has(fileId)) {
      const entry = driveMetaById.get(fileId)!
      if (entry === '404') return Promise.resolve(new Response('not found', { status: 404 }))
      if (entry === 'error') return Promise.resolve(new Response('drive unavailable', { status: 503 }))
      return Promise.resolve(Response.json(entry))
    }
    if (u.includes('fields=appProperties')) {
      return Promise.resolve(Response.json({ appProperties: { calaireArchivoId: vinculoDrive } }))
    }
    // Fallback por defecto de files.get (cuando no hay override en driveMetaById).
    return Promise.resolve(Response.json({ id: fileId, trashed: false, size: '8', md5Checksum: null, sha256Checksum: null, appProperties: {} }))
  }
  if (init?.method === 'PATCH') return Promise.resolve(Response.json({ id: 'drive-file-1', trashed: true }))
  if (u.startsWith('https://storage.test/') || u.includes('/api/storage/')) return Promise.resolve(new Response('heredado', { status: 200 }))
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
  partesSubidas = []
  acceso = null
  referencia = null
  denegarReferencia = false
  fallarAvance = false
  carpetasDrive.clear()
  heredados = []
  heredadosSinBinario = []
  reclamos = new Map()
  interceptarLiberacion = null
  confirmacionTardia = null
  errorMarcarCopiado = null
  onMarcarCopiado = null
  estadoArchivoOverride = null
  candidatosDepuracionResp = null
  driveChecksumOverride = null
  driveMetaById = new Map()
  driveFileSeq = 0
  convexReal = null
  copiasMarcadas.length = 0
  reclamosLiberados.length = 0
  depuracionLlamadas.length = 0
  verificacionesRegistradas.length = 0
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
const migracion = await import('./archivos-migracion')
const drive = await import('./google-drive')
const { fetchQuery, fetchMutation } = await import('convex/nextjs')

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

  test('revalida al dueño después de retirar el ARL directamente en Convex, con el proxy caliente', async () => {
    const t = convexTest(schema, convexModules)
    const archivoId = await t.run(async (ctx) => {
      const rondaId = await ctx.db.insert('rondas', { codigo: 'R-ARL', nombre: 'R-ARL', estado: 'activa', createdAt: 0 })
      const rondaParticipanteId = await ctx.db.insert('rondaParticipantes', { rondaId, workosUserId: 'owner', email: 'owner@test', invitadoAt: 0, participantProfile: 'member' })
      return ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-file-1', nombre: 'arl.pdf', mimeType: 'application/pdf',
        tamano: 9, visibilidad: 'participante', rondaId, rondaParticipanteId, subidoPor: 'owner', subidoAt: 0, estado: 'activo',
      })
    })
    vinculoDrive = archivoId
    convexReal = t.withIdentity({ subject: 'owner' })
    expect(await (await files.abrirDescarga(archivoId)).text()).toBe('contenido')
    await t.withIdentity({ subject: 'staff', role: 'staff' }).mutation(api.archivos.index.retirarArchivo, {
      servidor: process.env.ARCHIVOS_SERVER_SECRET!, archivoId,
    })
    await expect(files.abrirDescarga(archivoId)).rejects.toMatchObject({ status: 404 })
    expect(llamadas.filter((l) => l.url.includes('alt=media'))).toHaveLength(1)
  })

  test('el proxy descarga el nuevo definitivo publicado del mismo tipo con su id de Drive', async () => {
    const t = convexTest(schema, convexModules)
    const { rondaId, anterior, nuevo } = await t.run(async (ctx) => {
      const rondaId = await ctx.db.insert('rondas', { codigo: 'R-SGC', nombre: 'R-SGC', estado: 'activa', createdAt: 0 })
      await ctx.db.insert('rondaParticipantes', {
        rondaId, workosUserId: 'participante', email: 'lab@test', invitadoAt: 0, participantProfile: 'member',
      })
      const base = {
        proveedor: 'drive' as const, mimeType: 'application/pdf', tamano: 9, rondaId,
        visibilidad: 'interna' as const, subidoPor: 'equipo', subidoAt: 0, estado: 'activo' as const,
      }
      return {
        rondaId,
        anterior: await ctx.db.insert('archivos', { ...base, nombre: 'anterior.pdf', driveFileId: 'drive-anterior' }),
        nuevo: await ctx.db.insert('archivos', { ...base, nombre: 'nuevo.pdf', driveFileId: 'drive-nuevo' }),
      }
    })
    const equipo = t.withIdentity({ subject: 'equipo', role: 'admin' })
    const args = { rondaId, codigo: 'F-PSEA-01', nombre: 'Formato', tipo: 'pdf' as const }
    const definitivo = (archivoId: typeof nuevo) => ({ archivoId, fileName: 'formato.pdf', contentType: 'application/pdf', size: 9, tipo: 'pdf' })
    const recursoId = await equipo.mutation(api.sgc.index.upsertDriveRecurso, { ...args, definitivo: definitivo(anterior) })
    await equipo.mutation(api.sgc.index.actualizarVisibilidadDriveRecurso, { recursoId, publicaParticipante: true })
    await equipo.mutation(api.sgc.index.upsertDriveRecurso, { ...args, recursoId, definitivo: definitivo(nuevo) })

    convexReal = t.withIdentity({ subject: 'participante' })
    vinculoDrive = nuevo
    await expect(files.abrirDescarga(anterior)).rejects.toMatchObject({ status: 404 })
    expect(await (await files.abrirDescarga(nuevo)).text()).toBe('contenido')
    expect(llamadas.some(({ url }) => url.includes('/drive-nuevo?') && url.includes('alt=media'))).toBe(true)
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

  test('F4 crítico #1: sin ARCHIVOS_SERVER_SECRET en Next responde 500 sin tocar Convex ni Drive', async () => {
    vi.stubEnv('ARCHIVOS_SERVER_SECRET', '')
    acceso = { proveedor: 'drive', driveFileId: 'drive-file-1', storageUrl: null, nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 9 }
    await expect(files.abrirDescarga('arch1')).rejects.toMatchObject({ status: 500 })
    expect(llamadas).toHaveLength(0)
  })

  test('heredado: proxy desde Convex Storage', async () => {
    acceso = { proveedor: 'convex', driveFileId: null, storageUrl: 'https://storage.test/abc', nombre: 'viejo.pdf', mimeType: 'application/pdf', tamano: 8 }
    const r = await files.abrirDescarga('arch1')
    expect(r.headers.get('content-disposition')).toMatch(/^attachment;/)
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
    await expect(files.subirTrozo('arch9', { inicio: 0, cuerpo: new Uint8Array([65]) })).rejects.toMatchObject({ status: 502 })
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
    heredados = [{ archivoId: 'h9', nombre: 'n.pdf', mimeType: 'application/pdf', tamano: 8, rondaId: null, rondaCodigo: null, entidadTipo: null, storageUrl: 'https://storage.test/h9' }]
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => (String(url) === SESION ? new Response(null, { status: 308 }) : fetchDrive(url, init))))
    const r = await migracion.copiarHeredadosADrive({ dryRun: false })
    expect(r.fallidos).toEqual([{ archivoId: 'h9', error: 'Google Drive no confirmó el avance de la subida.' }])
  })

  test('#9: un heredado de 0 bytes no se intenta copiar', async () => {
    heredados = [{ archivoId: 'h0', nombre: 'vacio.pdf', mimeType: 'application/pdf', tamano: 0, rondaId: null, rondaCodigo: null, entidadTipo: null, storageUrl: 'https://storage.test/h0' }]
    const r = await migracion.copiarHeredadosADrive({ dryRun: false })
    expect(r.excluidos).toEqual([{ archivoId: 'h0', nombre: 'vacio.pdf', tamano: 0, motivo: 'vacio' }])
    expect(llamadas.some((l) => l.url.includes('storage.test'))).toBe(false)
  })

  test('usa y cachea la carpeta recién creada si el listado posterior sigue vacío', async () => {
    let listados = 0
    let creaciones = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      if (new URL(url).hostname === 'oauth2.googleapis.com') return fetchDrive(url, init)
      if (init?.method === 'POST') {
        creaciones += 1
        return Response.json({ id: 'recien-creada' })
      }
      listados += 1
      return Response.json({ files: [] })
    }))
    await expect(files.carpetaArchivos([])).resolves.toBe('recien-creada')
    await expect(files.carpetaArchivos([])).resolves.toBe('recien-creada')
    expect([listados, creaciones]).toEqual([2, 1])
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
  test('dryRun por defecto: inventario accionable por entidad y sinBinario, sin descargar ni exponer URLs', async () => {
    heredados = [
      { archivoId: 'h1', nombre: 'viejo.pdf', mimeType: 'application/pdf', tamano: 8, rondaId: 'r1', rondaCodigo: 'R-2026-01', entidadTipo: 'sgcEvidenciaVersiones', storageUrl: 'https://storage.test/h1' },
      { archivoId: 'h2', nombre: 'cert.pdf', mimeType: 'application/pdf', tamano: 12, rondaId: 'r1', rondaCodigo: 'R-2026-01', entidadTipo: 'ptCertificados', storageUrl: null },
    ]
    heredadosSinBinario = [{ archivoId: 'h3', nombre: 'roto.pdf', entidadTipo: 'sgcEvidenciaVersiones' }]
    const r = await migracion.copiarHeredadosADrive()
    expect(r.dryRun).toBe(true)
    expect(JSON.stringify(r)).not.toContain('storage.test')
    expect(llamadas.some((l) => l.url.includes('storage.test') || l.url.includes('upload'))).toBe(false)
    expect(r.resumen).toEqual({
      pendientes: 1,
      bytes: 8,
      sinBinario: 2,
      excluidos: 0,
      superaLimiteTamano: 0,
      copiados: 0,
      omitidos: 0,
      fallidos: 0,
      reconciliar: 0,
      descarteIncierto: 0,
      porEntidad: {
        sgcEvidenciaVersiones: { pendientes: 1, bytes: 8, sinBinario: 1 },
        ptCertificados: { pendientes: 0, bytes: 0, sinBinario: 1 },
      },
    })
    expect(r).toMatchObject({ cursor: null, terminado: true })
  })

  test('copia usando código de ronda en carpeta legible, verifica MD5/SHA-256 y guarda resúmenes', async () => {
    heredados = [
      { archivoId: 'h1', nombre: 'viejo.pdf', mimeType: 'application/pdf', tamano: 8, rondaId: 'r1', rondaCodigo: 'R-2026-01', entidadTipo: 'sgcEvidenciaVersiones', storageUrl: 'https://storage.test/h1' },
      { archivoId: 'h2', nombre: 'roto.pdf', mimeType: 'application/pdf', tamano: 99, rondaId: null, rondaCodigo: null, entidadTipo: null, storageUrl: 'https://storage.test/h2' },
    ]
    const r = await migracion.copiarHeredadosADrive({ dryRun: false })
    expect(r.copiados).toEqual(['h1'])
    expect(r.fallidos).toEqual([{ archivoId: 'h2', error: 'El tamaño descargado no coincide.' }])

    const carpetasCreadas = llamadas
      .filter((l) => l.url.includes('/drive/v3/files') && l.init?.method === 'POST' && !l.url.includes('upload'))
      .map((l) => JSON.parse(String(l.init?.body)).name)
    expect(carpetasCreadas).toEqual(['Archivos de la aplicación', 'Migrados', 'Rondas', 'R-2026-01', 'sgcEvidenciaVersiones'])
    expect(carpetasCreadas).not.toContain('r1')

    const sesion = llamadas.find((l) => l.url.includes('uploadType=resumable'))!
    expect(new URL(sesion.url).searchParams.get('fields')).toContain('md5Checksum')
    expect(new URL(sesion.url).searchParams.get('fields')).toContain('sha256Checksum')

    const esperadoMd5 = createHash('md5').update('heredado').digest('hex')
    const esperadoSha256 = createHash('sha256').update('heredado').digest('hex')
    expect(copiasMarcadas).toEqual([
      expect.objectContaining({
        servidor: process.env.ARCHIVOS_SERVER_SECRET,
        archivoId: 'h1',
        driveFileId: 'drive-file-1',
        driveFolderId: 'carpeta-sgcEvidenciaVersiones',
        tamano: 8,
        md5: esperadoMd5,
        sha256: esperadoSha256,
        ejecucionId: expect.any(String),
      }),
    ])
  })

  test('M7 / Hito 4: dos ejecuciones concurrentes con convex-test no duplican la subida en Drive', async () => {
    const t = convexTest(schema, convexModules)
    const archivoId = await t.run(async (ctx) => {
      const rondaId = await ctx.db.insert('rondas', {
        codigo: 'R-CONC-01',
        nombre: 'Ronda concurrencia',
        estado: 'activa',
        createdAt: 0,
      })
      const storageId = await ctx.storage.store(new Blob(['heredado'], { type: 'application/pdf' }))
      return ctx.db.insert('archivos', {
        proveedor: 'convex',
        driveFileId: null,
        driveFolderId: null,
        storageId,
        nombre: 'concurrente.pdf',
        mimeType: 'application/pdf',
        tamano: 8,
        rondaId,
        entidadTipo: 'ptCertificados',
        entidadId: 'c1',
        visibilidad: 'interna',
        rondaParticipanteId: null,
        estado: 'activo',
        subidoPor: 's',
        subidoAt: 100,
      })
    })
    convexReal = t.withIdentity({ subject: 'admin-conc', email: 'admin@calaire.test', role: 'admin' })

    const [r1, r2] = await Promise.all([
      migracion.copiarHeredadosADrive({ dryRun: false }),
      migracion.copiarHeredadosADrive({ dryRun: false }),
    ])
    const totalCopiados = [...r1.copiados, ...r2.copiados]
    const totalOmitidos = [...r1.omitidos, ...r2.omitidos]
    expect(totalCopiados).toEqual([archivoId])
    expect(totalOmitidos).toEqual([archivoId])
    expect(llamadas.filter((l) => l.url.includes('uploadType=resumable'))).toHaveLength(1)

    const final = await t.run((ctx) => ctx.db.get(archivoId))
    expect(final?.proveedor).toBe('drive')
    expect(final?.driveFileId).toBe('drive-file-1')
    expect(final?.copiaReclamadaPor).toBeNull()
  })

  test('B2: si marcarCopiadoADrive falla tras aplicarse en Convex, relee estado, NO manda a la papelera y lo cuenta como copiado', async () => {
    heredados = [
      { archivoId: 'h1', nombre: 'timeout-confirmado.pdf', mimeType: 'application/pdf', tamano: 8, rondaId: null, rondaCodigo: null, entidadTipo: 'registrosSgc', storageUrl: 'https://storage.test/h1' },
    ]
    // Simula que la mutación sí aplicó el cambio en Convex antes de perder la respuesta por timeout.
    onMarcarCopiado = (args) => {
      copiasMarcadas.push(args)
    }
    errorMarcarCopiado = new Error('Timeout de red tras confirmar')

    const r = await migracion.copiarHeredadosADrive({ dryRun: false })
    expect(r.copiados).toEqual(['h1'])
    expect(r.fallidos).toEqual([])
    expect(r.reconciliar).toEqual([])
    // CRÍTICO: NO mandó el archivo confirmado a la papelera de Drive.
    expect(llamadas.some((l) => l.init?.method === 'PATCH')).toBe(false)
    expect(reclamosLiberados).toHaveLength(0)
  })

  test('B2: si marcarCopiadoADrive falla y la relectura también falla, NO manda a la papelera e informa ambos ids para reconciliación', async () => {
    heredados = [
      { archivoId: 'h1', nombre: 'estado-incierto.pdf', mimeType: 'application/pdf', tamano: 8, rondaId: null, rondaCodigo: null, entidadTipo: 'registrosSgc', storageUrl: 'https://storage.test/h1' },
    ]
    errorMarcarCopiado = new Error('Timeout de red')
    estadoArchivoOverride = () => {
      throw new Error('Convex no responde al releer')
    }

    const r = await migracion.copiarHeredadosADrive({ dryRun: false })
    expect(r.copiados).toEqual([])
    expect(r.reconciliar).toEqual([
      expect.objectContaining({ archivoId: 'h1', driveFileId: 'drive-file-1' }),
    ])
    expect(r.fallidos).toEqual([
      expect.objectContaining({ archivoId: 'h1', driveFileId: 'drive-file-1' }),
    ])
    expect(r.resumen.reconciliar).toBe(1)
    // CRÍTICO: estado incierto => NO mandar a la papelera.
    expect(llamadas.some((l) => l.init?.method === 'PATCH')).toBe(false)
  })

  test('B2: solo manda a la papelera y libera el reclamo cuando la relectura confirma que el registro sigue en convex', async () => {
    heredados = [
      { archivoId: 'h1', nombre: 'fallo-marcado.pdf', mimeType: 'application/pdf', tamano: 8, rondaId: null, rondaCodigo: null, entidadTipo: 'registrosSgc', storageUrl: 'https://storage.test/h1' },
    ]
    errorMarcarCopiado = new Error('Fallo transitorio de Convex')
    const r = await migracion.copiarHeredadosADrive({ dryRun: false })
    expect(r.copiados).toEqual([])
    expect(r.reconciliar).toEqual([])
    expect(r.fallidos).toEqual([{ archivoId: 'h1', error: expect.stringMatching(/No fue posible completar|Fallo transitorio/i) }])
    const patch = llamadas.find((l) => l.init?.method === 'PATCH')
    expect(patch?.url).toContain('/files/drive-file-1')
    expect(JSON.parse(String(patch?.init?.body))).toEqual({ trashed: true })
    // Traspaso al descarte antes de tocar Drive y liberación al terminar.
    expect(reclamosLiberados.map((l) => l.traspasarA ?? null)).toEqual([expect.stringMatching(/:descarte$/), null])
    expect(reclamos.size).toBe(0)
  })

  test('N2: libera el reclamo antes de que Drive reciba la orden y Convex rechaza la confirmación tardía', async () => {
    const t = convexTest(schema, convexModules)
    const archivoId = await t.run(async (ctx) => ctx.db.insert('archivos', {
      proveedor: 'convex', storageId: await ctx.storage.store(new Blob(['heredado'])),
      nombre: 'tardio.pdf', mimeType: 'application/pdf', tamano: 8, visibilidad: 'interna',
      estado: 'activo', subidoPor: 's', subidoAt: 1,
    }))
    const admin = t.withIdentity({ subject: 'admin', role: 'admin' })
    convexReal = admin
    errorMarcarCopiado = new Error('Timeout antes de confirmar')
    let rechazo: unknown
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      if (init?.method === 'PATCH' && confirmacionTardia) {
        rechazo = await admin.mutation(api.archivos.index.marcarCopiadoADrive, confirmacionTardia).catch((e: unknown) => e)
      }
      return fetchDrive(url, init)
    }))

    const real = await migracion.copiarHeredadosADrive({ dryRun: false })
    expect(real.reconciliar).toEqual([])
    expect(real.fallidos).toHaveLength(1)
    expect(rechazo).toBeInstanceOf(Error)
    expect((rechazo as Error).message).toMatch(/ya no pertenece/)
    expect(await t.run((ctx) => ctx.db.get(archivoId))).toMatchObject({ proveedor: 'convex', copiaReclamadaPor: null })
  })

  test.each(['rechazada', 'incierta'])('N2: conserva la copia y pide reconciliar si la liberación fue %s', async (caso) => {
    heredados = [
      { archivoId: 'h1', nombre: 'incierto.pdf', mimeType: 'application/pdf', tamano: 8, rondaId: null, rondaCodigo: null, entidadTipo: 'registrosSgc', storageUrl: 'https://storage.test/h1' },
    ]
    errorMarcarCopiado = new Error('Timeout antes de confirmar')
    interceptarLiberacion = () => {
      if (caso === 'incierta') throw new Error('Timeout al liberar')
      return false
    }
    const real = await migracion.copiarHeredadosADrive({ dryRun: false })
    expect(real.reconciliar).toEqual([{ archivoId: 'h1', driveFileId: 'drive-file-1', motivo: expect.stringMatching(/liberación del reclamo/) }])
    expect(llamadas.some((l) => l.init?.method === 'PATCH')).toBe(false)
  })

  test('I2: si la respuesta resumable omite checksums, consulta files.get antes de rechazar (éxito y fallo cerrado)', async () => {
    const md5Ok = createHash('md5').update('heredado').digest('hex')
    const sha256Ok = createHash('sha256').update('heredado').digest('hex')
    heredados = [
      { archivoId: 'h1', nombre: 'sin-checksum-en-upload.pdf', mimeType: 'application/pdf', tamano: 8, rondaId: null, rondaCodigo: null, entidadTipo: 'registrosSgc', storageUrl: 'https://storage.test/h1' },
    ]

    // Camino 1: la subida resumable omite resúmenes, pero files.get sí los devuelve -> éxito.
    driveChecksumOverride = { md5Checksum: null, sha256Checksum: null }
    driveMetaById.set('drive-file-1', {
      id: 'drive-file-1',
      trashed: false,
      size: '8',
      md5Checksum: md5Ok,
      sha256Checksum: sha256Ok,
      appProperties: { calaireArchivoId: 'h1' },
    })
    const rOk = await migracion.copiarHeredadosADrive({ dryRun: false })
    expect(rOk.copiados).toEqual(['h1'])
    expect(rOk.fallidos).toEqual([])
    expect(llamadas.some((l) => l.url.includes('/drive/v3/files/drive-file-1?') && l.url.includes('md5Checksum'))).toBe(true)
    expect(llamadas.some((l) => l.init?.method === 'PATCH')).toBe(false)

    // Camino 2: ni la subida ni files.get devuelven resumen -> falla cerrado y manda a la papelera.
    llamadas = []
    copiasMarcadas.length = 0
    driveMetaById.set('drive-file-2', {
      id: 'drive-file-2',
      trashed: false,
      size: '8',
      md5Checksum: null,
      sha256Checksum: null,
      appProperties: { calaireArchivoId: 'h1' },
    })
    const rFail = await migracion.copiarHeredadosADrive({ dryRun: false })
    expect(rFail.copiados).toEqual([])
    expect(rFail.fallidos).toEqual([{ archivoId: 'h1', error: expect.stringMatching(/no devolvió resumen de integridad/) }])
    expect(llamadas.some((l) => l.init?.method === 'PATCH')).toBe(true)

    // Camino 3: resumen distinto -> rechaza y manda a la papelera.
    llamadas = []
    driveChecksumOverride = { md5Checksum: '0'.repeat(32), sha256Checksum: 'f'.repeat(64) }
    const rDiff = await migracion.copiarHeredadosADrive({ dryRun: false })
    expect(rDiff.copiados).toEqual([])
    expect(rDiff.fallidos).toEqual([{ archivoId: 'h1', error: expect.stringMatching(/resumen (SHA-256|MD5) en Drive no coincide/) }])
    expect(llamadas.some((l) => l.init?.method === 'PATCH')).toBe(true)
  })

  test('I1: corta el lote por maxBytes devolviendo cursor real (nunca "continuar") y reanuda sin saltar filas', async () => {
    heredados = [
      { archivoId: 'h1', nombre: 'uno.pdf', mimeType: 'application/pdf', tamano: 8, rondaId: null, rondaCodigo: null, entidadTipo: 'registrosSgc', storageUrl: 'https://storage.test/h1' },
      { archivoId: 'h2', nombre: 'dos.pdf', mimeType: 'application/pdf', tamano: 8, rondaId: null, rondaCodigo: null, entidadTipo: 'registrosSgc', storageUrl: 'https://storage.test/h2' },
      { archivoId: 'h3', nombre: 'tres.pdf', mimeType: 'application/pdf', tamano: 8, rondaId: null, rondaCodigo: null, entidadTipo: 'registrosSgc', storageUrl: 'https://storage.test/h3' },
    ]
    const r1 = await migracion.copiarHeredadosADrive({ dryRun: false, maxBytes: 10 })
    expect(r1.copiados).toEqual(['h1'])
    expect(r1.detenidoPorBytes).toBe(true)
    expect(r1.terminado).toBe(false)
    expect(r1.cursor).toBe('1')
    expect(r1.cursor).not.toBe('continuar')
    expect(r1.resumen.bytes).toBe(8)
    expect(llamadas.filter((l) => l.url.startsWith('https://storage.test/'))).toHaveLength(1)

    const r2 = await migracion.copiarHeredadosADrive({ dryRun: false, maxBytes: 10, cursor: r1.cursor })
    expect(r2.copiados).toEqual(['h2'])
    expect(r2.detenidoPorBytes).toBe(true)
    expect(r2.cursor).toBe('2')

    const r3 = await migracion.copiarHeredadosADrive({ dryRun: false, maxBytes: 10, cursor: r2.cursor })
    expect(r3.copiados).toEqual(['h3'])
    expect(r3.terminado).toBe(true)
    expect(r3.cursor).toBeNull()

    // Archivo individual mayor a maxBytes: falla sin descargar con arrayBuffer.
    llamadas = []
    heredados = [
      { archivoId: 'h-big', nombre: 'gigante.pdf', mimeType: 'application/pdf', tamano: 100, rondaId: null, rondaCodigo: null, entidadTipo: 'registrosSgc', storageUrl: 'https://storage.test/big' },
    ]
    const rBig = await migracion.copiarHeredadosADrive({ dryRun: false, maxBytes: 10 })
    expect(rBig.copiados).toEqual([])
    expect(rBig.excluidos).toEqual([{ archivoId: 'h-big', nombre: 'gigante.pdf', tamano: 100, motivo: 'supera_limite_tamano' }])
    expect(llamadas.some((l) => l.url.startsWith('https://storage.test/'))).toBe(false)
  })
})

describe('depurarStorageHeredado (fase 3 en dos pasos — B1, M3, M4, M5)', () => {
  const md5Ok = createHash('md5').update('heredado').digest('hex')
  const sha256Ok = createHash('sha256').update('heredado').digest('hex')

  test('B1 + M4 + M5: verifica cada candidato en Drive en seco y real, rechaza los 5 motivos, desduplica bytesRecuperables y exige antiguedadMinimaDias >= 1', async () => {
    await expect(migracion.depurarStorageHeredado({ antiguedadMinimaDias: 0 })).rejects.toMatchObject({ status: 400 })
    expect(llamadas).toHaveLength(0)

    const candidatos = [
        { archivoId: 'ok1', storageId: 'st-shared', driveFileId: 'drv-ok1', nombre: 'a.pdf', entidadTipo: 'ptInformes', tamano: 8, tamanoStorage: 8, md5: md5Ok, sha256: sha256Ok, copiadoADriveAt: 1000 },
        { archivoId: 'ok2', storageId: 'st-shared', driveFileId: 'drv-ok2', nombre: 'b.pdf', entidadTipo: 'ptInformes', tamano: 8, tamanoStorage: 8, md5: md5Ok, sha256: sha256Ok, copiadoADriveAt: 1000 },
        { archivoId: 'c-papelera', storageId: 'st-p', driveFileId: 'drv-papelera', nombre: 'p.pdf', entidadTipo: 'ptInformes', tamano: 8, tamanoStorage: 8, md5: md5Ok, sha256: sha256Ok, copiadoADriveAt: 1000 },
        { archivoId: 'c-404', storageId: 'st-404', driveFileId: 'drv-404', nombre: 'n.pdf', entidadTipo: 'ptInformes', tamano: 8, tamanoStorage: 8, md5: md5Ok, sha256: sha256Ok, copiadoADriveAt: 1000 },
        { archivoId: 'c-hash', storageId: 'st-h', driveFileId: 'drv-hash', nombre: 'h.pdf', entidadTipo: 'ptInformes', tamano: 8, tamanoStorage: 8, md5: md5Ok, sha256: sha256Ok, copiadoADriveAt: 1000 },
        { archivoId: 'c-size', storageId: 'st-s', driveFileId: 'drv-size', nombre: 's.pdf', entidadTipo: 'ptInformes', tamano: 8, tamanoStorage: 8, md5: md5Ok, sha256: sha256Ok, copiadoADriveAt: 1000 },
        { archivoId: 'c-vinc', storageId: 'st-v', driveFileId: 'drv-vinc', nombre: 'v.pdf', entidadTipo: 'ptInformes', tamano: 8, tamanoStorage: 8, md5: md5Ok, sha256: sha256Ok, copiadoADriveAt: 1000 },
    ]
    candidatosDepuracionResp = {
      antiguedadMinimaDias: 7,
      revisados: 7,
      candidatos: candidatos.map((c) => {
        const archivosRequeridos = candidatos.filter((a) => a.storageId === c.storageId)
        return { ...c, archivosRequeridos, archivosPendientes: archivosRequeridos.map((a) => a.archivoId) }
      }),
      candidatosReverificacion: [],
      sinBinarioIds: [],
      bloqueadosDominio: [],
      omitidos: { sinVerificacion: 1, antiguedadInsuficiente: 0, referenciadoComoUnicoOrigen: 0, tamanoDistinto: 0, sinBinarioStorage: 0 },
      fueraDeAlcance: { sinVerificacionPreHito4: 1, superaLimiteTamano: 2 },
      cursor: null,
      terminado: true,
    }

    driveMetaById.set('drv-ok1', { id: 'drv-ok1', trashed: false, size: '8', md5Checksum: md5Ok, sha256Checksum: sha256Ok, appProperties: { calaireArchivoId: 'ok1' } })
    driveMetaById.set('drv-ok2', { id: 'drv-ok2', trashed: false, size: '8', md5Checksum: md5Ok, sha256Checksum: sha256Ok, appProperties: { calaireArchivoId: 'ok2' } })
    driveMetaById.set('drv-papelera', { id: 'drv-papelera', trashed: true, size: '8', md5Checksum: md5Ok, sha256Checksum: sha256Ok, appProperties: { calaireArchivoId: 'c-papelera' } })
    driveMetaById.set('drv-404', '404')
    driveMetaById.set('drv-hash', { id: 'drv-hash', trashed: false, size: '8', md5Checksum: '0'.repeat(32), sha256Checksum: sha256Ok, appProperties: { calaireArchivoId: 'c-hash' } })
    driveMetaById.set('drv-size', { id: 'drv-size', trashed: false, size: '999', md5Checksum: md5Ok, sha256Checksum: sha256Ok, appProperties: { calaireArchivoId: 'c-size' } })
    driveMetaById.set('drv-vinc', { id: 'drv-vinc', trashed: false, size: '8', md5Checksum: md5Ok, sha256Checksum: sha256Ok, appProperties: { calaireArchivoId: 'otro-id' } })

    // Modo seco: verifica en Drive, NO llama a depurarStorageMigrado, desduplica bytes de st-shared (8, no 16).
    const seco = await migracion.depurarStorageHeredado({ dryRun: true })
    expect(seco.dryRun).toBe(true)
    expect(depuracionLlamadas).toHaveLength(0)
    if (!('elegibles' in seco) || !seco.elegibles || !seco.resumen) throw new Error('esperaba resultado de depuración')
    expect(seco.elegibles.map((e) => e.archivoId)).toEqual(['ok1', 'ok2'])
    expect(seco.resumen.bytesRecuperables).toBe(8)
    expect(seco.omitidosDrive).toEqual({
      en_papelera: 1,
      papelera_desconocida: 0,
      no_existe: 1,
      resumen_distinto: 1,
      tamano_distinto: 1,
      sin_vinculo: 1,
      error_drive: 0,
      referencia_discordante: 0,
      sha256_sin_verificar: 0,
    })
    expect(seco.rechazadosDrive).toEqual([
      { archivoId: 'c-papelera', driveFileId: 'drv-papelera', motivo: 'en_papelera' },
      { archivoId: 'c-404', driveFileId: 'drv-404', motivo: 'no_existe' },
      { archivoId: 'c-hash', driveFileId: 'drv-hash', motivo: 'resumen_distinto' },
      { archivoId: 'c-size', driveFileId: 'drv-size', motivo: 'tamano_distinto' },
      { archivoId: 'c-vinc', driveFileId: 'drv-vinc', motivo: 'sin_vinculo' },
    ])
    expect(seco.fueraDeAlcance).toEqual({ sinVerificacionPreHito4: 1, superaLimiteTamano: 2 })

    // Modo real: solo envía ok1 y ok2 con sus comprobantes verificados a depurarStorageMigrado.
    const real = await migracion.depurarStorageHeredado({ dryRun: false })
    expect(depuracionLlamadas).toHaveLength(1)
    expect(depuracionLlamadas[0].verificados).toEqual([
      { archivoId: 'ok1', driveFileId: 'drv-ok1', tamanoVerificado: 8, md5Verificado: md5Ok, sha256Verificado: sha256Ok, appPropertyArchivoId: 'ok1' },
      { archivoId: 'ok2', driveFileId: 'drv-ok2', tamanoVerificado: 8, md5Verificado: md5Ok, sha256Verificado: sha256Ok, appPropertyArchivoId: 'ok2' },
    ])
    if (!('borrados' in real)) throw new Error('esperaba resultado de depuración')
    expect(real.borrados).toEqual(['ok1', 'ok2'])
  })

  test('M3: reverificarSinResumen contrasta Drive vs _storage y registra verificación sin borrar _storage', async () => {
    candidatosDepuracionResp = {
      antiguedadMinimaDias: 7,
      revisados: 2,
      candidatos: [],
      candidatosReverificacion: [
        { archivoId: 'pre-ok', storageId: 'st-pre1', storageUrl: 'https://storage.test/pre1', driveFileId: 'drv-pre-ok', tamano: 8, tamanoStorage: 8 },
        { archivoId: 'pre-trash', storageId: 'st-pre2', storageUrl: 'https://storage.test/pre2', driveFileId: 'drv-pre-trash', tamano: 8, tamanoStorage: 8 },
      ],
      sinBinarioIds: [],
      bloqueadosDominio: [],
      omitidos: { sinVerificacion: 2, antiguedadInsuficiente: 0, referenciadoComoUnicoOrigen: 0, tamanoDistinto: 0, sinBinarioStorage: 0 },
      fueraDeAlcance: { sinVerificacionPreHito4: 2, superaLimiteTamano: 0 },
      cursor: null,
      terminado: true,
    }
    driveMetaById.set('drv-pre-ok', { id: 'drv-pre-ok', trashed: false, size: '8', md5Checksum: md5Ok, sha256Checksum: sha256Ok, appProperties: { calaireArchivoId: 'pre-ok' } })
    driveMetaById.set('drv-pre-trash', { id: 'drv-pre-trash', trashed: true, size: '8', md5Checksum: md5Ok, sha256Checksum: sha256Ok, appProperties: { calaireArchivoId: 'pre-trash' } })

    const seco = await migracion.depurarStorageHeredado({ dryRun: true, reverificarSinResumen: true })
    if (!('modo' in seco)) throw new Error('esperaba resultado de reverificación')
    expect(seco.modo).toBe('reverificacion')
    expect(seco.reverificables).toEqual([
      { archivoId: 'pre-ok', driveFileId: 'drv-pre-ok', tamano: 8, md5: md5Ok, sha256: sha256Ok },
    ])
    expect(seco.rechazadosDrive).toEqual([
      { archivoId: 'pre-trash', driveFileId: 'drv-pre-trash', motivo: 'en_papelera' },
    ])
    expect(verificacionesRegistradas).toHaveLength(0)
    expect(depuracionLlamadas).toHaveLength(0)

    const real = await migracion.depurarStorageHeredado({ dryRun: false, reverificarSinResumen: true })
    if (!('modo' in real)) throw new Error('esperaba resultado de reverificación')
    expect(real.reverificados).toEqual(['pre-ok'])
    expect(verificacionesRegistradas).toEqual([
      expect.objectContaining({
        archivoId: 'pre-ok',
        driveFileId: 'drv-pre-ok',
        tamanoVerificado: 8,
        md5: md5Ok,
        sha256: sha256Ok,
      }),
    ])
    const lecturas = llamadas.filter((l) => l.url === 'https://storage.test/pre1')
    expect(lecturas).toHaveLength(2)
    expect(lecturas.every((l) => l.init?.signal instanceof AbortSignal)).toBe(true)
    expect(depuracionLlamadas).toHaveLength(0)
  })

  test('N1: incluye al archivo fuera de página y bloquea todo el binario compartido si uno está en papelera', async () => {
    const t = convexTest(schema, convexModules)
    const { storageId, archivoA, archivoB } = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(['heredado']))
      const subidoAt = Date.now() - 10 * 86_400_000
      const base = {
        proveedor: 'drive' as const, storageId, mimeType: 'application/pdf', tamano: 8,
        visibilidad: 'interna' as const, estado: 'activo' as const, subidoPor: 's',
        copiadoADriveAt: subidoAt, md5: md5Ok, sha256: sha256Ok,
      }
      const archivoA = await ctx.db.insert('archivos', { ...base, subidoAt, driveFileId: 'drv-compartido-a', nombre: 'a.pdf' })
      const archivoB = await ctx.db.insert('archivos', { ...base, subidoAt: subidoAt + 1, driveFileId: 'drv-compartido-b', nombre: 'b.pdf' })
      return { storageId, archivoA, archivoB }
    })
    convexReal = t.withIdentity({ subject: 'admin-n1', role: 'admin' })
    const metaA = { id: 'drv-compartido-a', size: '8', md5Checksum: md5Ok, appProperties: { calaireArchivoId: archivoA } }
    const metaB = { id: 'drv-compartido-b', size: '8', md5Checksum: md5Ok, appProperties: { calaireArchivoId: archivoB } }
    driveMetaById.set(metaA.id, { ...metaA, trashed: false })
    driveMetaById.set(metaB.id, { ...metaB, trashed: true })
    const grupoRechazado = {
      storageId, archivoIds: [archivoA, archivoB],
      motivos: [{ archivoId: archivoB, driveFileId: metaB.id, motivo: 'en_papelera' }],
    }
    for (const dryRun of [true, false]) {
      expect(await migracion.depurarStorageHeredado({ dryRun, limite: 1 })).toMatchObject({
        elegibles: [], borrados: [], gruposRechazados: [grupoRechazado], resumen: { bytesRecuperables: 0 },
      })
      expect(await t.run((ctx) => ctx.db.system.get(storageId))).not.toBeNull()
    }
    driveMetaById.set(metaB.id, { ...metaB, trashed: false })
    expect(await migracion.depurarStorageHeredado({ limite: 1 })).toMatchObject({
      elegibles: [{ archivoId: archivoA }, { archivoId: archivoB }], resumen: { bytesRecuperables: 8 },
    })
    expect(await migracion.depurarStorageHeredado({ dryRun: false, limite: 1 })).toMatchObject({
      borrados: [archivoA, archivoB], resumen: { bytesRecuperables: 8 },
    })
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).toBeNull()
  })

  test('N1 y N6: reparte más de 20 comprobantes en mutaciones sin dividir un grupo', async () => {
    const t = convexTest(schema, convexModules)
    const grupos = await t.run(async (ctx) => {
      const grupos = []
      for (const inicial of [0, 1]) {
        const storageId = await ctx.storage.store(new Blob(['heredado']))
        const archivos = []
        for (let i = 0; i < 11; i++) {
          const driveFileId = `drv-lote-${inicial}-${i}`
          const archivoId = await ctx.db.insert('archivos', {
            proveedor: 'drive', driveFileId, storageId, nombre: `lote-${i}.pdf`, tamano: 8,
            mimeType: 'application/pdf', visibilidad: 'interna', estado: 'activo', subidoPor: 's',
            subidoAt: i * 2 + inicial, copiadoADriveAt: 1, md5: md5Ok,
          })
          archivos.push({ archivoId, driveFileId })
        }
        grupos.push({ storageId, archivos })
      }
      return grupos
    })
    convexReal = t.withIdentity({ subject: 'admin-lotes', role: 'admin' })
    for (const { archivoId, driveFileId } of grupos.flatMap((g) => g.archivos)) {
      driveMetaById.set(driveFileId, { id: driveFileId, trashed: false, size: '8', md5Checksum: md5Ok, sha256Checksum: sha256Ok, appProperties: { calaireArchivoId: archivoId } })
    }
    const seco = await migracion.depurarStorageHeredado({ limite: 2 })
    if (!('elegibles' in seco) || !seco.elegibles) throw new Error('esperaba resultado de depuración')
    expect(seco.elegibles).toHaveLength(22)
    const real = await migracion.depurarStorageHeredado({ dryRun: false, limite: 2 })
    expect(real).toMatchObject({
      borrados: seco.elegibles.map((a) => a.archivoId),
      rechazadosRevalidacion: [],
      resumen: { bytesRecuperables: 16 },
    })
    for (const { storageId } of grupos) {
      expect(await t.run((ctx) => ctx.db.system.get(storageId))).toBeNull()
    }
  })

  test('N8: anuncia las marcas sin binario en seco y solo limpia referencias con comprobante en real', async () => {
    const t = convexTest(schema, convexModules)
    const { storageId, archivoId, informeId } = await t.run(async (ctx) => {
      const rondaId = await ctx.db.insert('rondas', { codigo: 'N8', nombre: 'N8', estado: 'activa', createdAt: 1 })
      const storageId = await ctx.storage.store(new Blob(['heredado']))
      const informeId = await ctx.db.insert('ptInformes', {
        rondaId, rondaParticipanteId: null, storageId, nombreArchivo: 'informe.pdf', publicado: false, createdAt: 1, createdBy: 's',
      })
      const archivoId = await ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drv-sin-binario', storageId, nombre: 'informe.pdf',
        mimeType: 'application/pdf', tamano: 8, entidadTipo: 'ptInformes', entidadId: informeId,
        visibilidad: 'interna', estado: 'activo', subidoPor: 's', subidoAt: 1, copiadoADriveAt: 1, md5: md5Ok,
      })
      await ctx.db.patch(informeId, { archivoId })
      await ctx.storage.delete(storageId)
      return { storageId, archivoId, informeId }
    })
    const admin = t.withIdentity({ subject: 'admin-n8', role: 'admin' })
    convexReal = admin
    const meta = { id: 'drv-sin-binario', size: '8', md5Checksum: md5Ok, appProperties: { calaireArchivoId: archivoId } }
    await admin.mutation(api.archivos.index.depurarStorageMigrado, {
      servidor: process.env.ARCHIVOS_SERVER_SECRET!, verificados: [], sinBinarioIds: [archivoId],
    })
    driveMetaById.set(meta.id, { ...meta, trashed: true })
    expect(await migracion.depurarStorageHeredado({ dryRun: false })).toMatchObject({ sinBinarioIds: [], rechazadosDrive: [{ motivo: 'en_papelera' }] })
    expect((await t.run((ctx) => ctx.db.get(archivoId)))?.storageBorradoAt).toBeUndefined()
    expect(await t.run((ctx) => ctx.db.get(informeId))).toMatchObject({ archivoId, storageId })

    driveMetaById.set(meta.id, { ...meta, trashed: false })
    expect(await migracion.depurarStorageHeredado()).toMatchObject({ sinBinarioIds: [archivoId], borrados: [], resumen: { bytesRecuperables: 0 } })
    expect(await t.run((ctx) => ctx.db.get(informeId))).toMatchObject({ archivoId, storageId })
    expect(await migracion.depurarStorageHeredado({ dryRun: false })).toMatchObject({ sinBinarioIds: [archivoId], borrados: [] })
    expect(await t.run((ctx) => ctx.db.get(archivoId))).toMatchObject({ storageBorradoAt: expect.any(Number) })
    expect(await t.run((ctx) => ctx.db.get(informeId))).toMatchObject({ archivoId, storageId: null })
  })

  test('B1 extremo a extremo (Next + convex-test): solo borra _storage de archivos verificados en Drive y conserva intactos los en papelera', async () => {
    const t = convexTest(schema, convexModules)
    const diezDiasAtras = Date.now() - 10 * 24 * 60 * 60 * 1000
    const { archOk, archPapelera, sOk, sPapelera } = await t.run(async (ctx) => {
      const sOk = await ctx.storage.store(new Blob(['heredado'], { type: 'application/pdf' }))
      const sPapelera = await ctx.storage.store(new Blob(['heredado'], { type: 'application/pdf' }))
      const archOk = await ctx.db.insert('archivos', {
        proveedor: 'drive',
        driveFileId: 'drv-e2e-ok',
        driveFolderId: 'c',
        storageId: sOk,
        nombre: 'ok.pdf',
        mimeType: 'application/pdf',
        tamano: 8,
        rondaId: null,
        entidadTipo: 'registrosSgc',
        entidadId: 'r1',
        visibilidad: 'interna',
        rondaParticipanteId: null,
        estado: 'activo',
        subidoPor: 's',
        subidoAt: 1,
        copiadoADriveAt: diezDiasAtras,
        md5: md5Ok,
        sha256: sha256Ok,
      })
      const archPapelera = await ctx.db.insert('archivos', {
        proveedor: 'drive',
        driveFileId: 'drv-e2e-trash',
        driveFolderId: 'c',
        storageId: sPapelera,
        nombre: 'trash.pdf',
        mimeType: 'application/pdf',
        tamano: 8,
        rondaId: null,
        entidadTipo: 'registrosSgc',
        entidadId: 'r2',
        visibilidad: 'interna',
        rondaParticipanteId: null,
        estado: 'activo',
        subidoPor: 's',
        subidoAt: 2,
        copiadoADriveAt: diezDiasAtras,
        md5: md5Ok,
        sha256: sha256Ok,
      })
      return { archOk, archPapelera, sOk, sPapelera }
    })
    convexReal = t.withIdentity({ subject: 'admin-e2e', email: 'admin@calaire.test', role: 'admin' })
    driveMetaById.set('drv-e2e-ok', { id: 'drv-e2e-ok', trashed: false, size: '8', md5Checksum: md5Ok, sha256Checksum: sha256Ok, appProperties: { calaireArchivoId: archOk } })
    driveMetaById.set('drv-e2e-trash', { id: 'drv-e2e-trash', trashed: true, size: '8', md5Checksum: md5Ok, sha256Checksum: sha256Ok, appProperties: { calaireArchivoId: archPapelera } })

    // Modo seco primero: identifica exactamente qué borraría y qué rechaza en Drive, sin borrar nada.
    const seco = await migracion.depurarStorageHeredado({ dryRun: true, antiguedadMinimaDias: 7 })
    if (!('elegibles' in seco) || !seco.elegibles || !seco.resumen) throw new Error('esperaba resultado de depuración')
    expect(seco.elegibles.map((e) => e.archivoId)).toEqual([archOk])
    expect(seco.rechazadosDrive).toEqual([{ archivoId: archPapelera, driveFileId: 'drv-e2e-trash', motivo: 'en_papelera' }])
    expect(await t.run((ctx) => ctx.storage.getUrl(sOk))).toBeTruthy()
    expect(await t.run((ctx) => ctx.storage.getUrl(sPapelera))).toBeTruthy()

    // Modo real: borra únicamente sOk y deja sPapelera intacto en _storage.
    const real = await migracion.depurarStorageHeredado({ dryRun: false, antiguedadMinimaDias: 7 })
    if (!('borrados' in real)) throw new Error('esperaba resultado de depuración')
    expect(real.borrados).toEqual([archOk])
    expect(real.rechazadosDrive).toEqual([{ archivoId: archPapelera, driveFileId: 'drv-e2e-trash', motivo: 'en_papelera' }])
    expect(await t.run((ctx) => ctx.storage.getUrl(sOk))).toBeNull()
    expect(await t.run((ctx) => ctx.storage.getUrl(sPapelera))).toBeTruthy()
  })
})

describe('seguridad y consistencia de archivos', () => {
  const drivePdf = { proveedor: 'drive', driveFileId: 'drive-file-1', storageUrl: null, nombre: 'acta.pdf', mimeType: 'application/pdf', tamano: 9 }
  const destino = { visibilidad: 'interna' as const }

  test.each([
    { caso: 'antiguo coherente sin propiedad', creacion: 1, props: {}, size: '9', parents: ['carpeta'] },
    { caso: 'reciente sin propiedad', creacion: Date.now(), props: {}, size: '9', parents: ['carpeta'] },
    { caso: 'antiguo con propiedad ajena', creacion: 1, props: { calaireArchivoId: 'otro' }, size: '9', parents: ['carpeta'] },
    { caso: 'antiguo con propiedad vacía presente', creacion: 1, props: { calaireArchivoId: '' }, size: '9', parents: ['carpeta'] },
    { caso: 'antiguo con tamaño distinto', creacion: 1, props: {}, size: '10', parents: ['carpeta'] },
    { caso: 'antiguo con carpeta distinta', creacion: 1, props: {}, size: '9', parents: ['otra'] },
  ])('$caso: rechaza sin descargar, fijar vínculo ni cachear el rechazo', async ({ creacion, props, size, parents }) => {
    // Incluso metadatos coherentes con un registro antiguo pueden pertenecer a
    // un binario ajeno: F1–F3 dejaba elegir id, tamaño y carpeta desde el cliente.
    acceso = { ...drivePdf, _creationTime: creacion, subidoAt: creacion, driveFolderId: 'carpeta', cacheable: true }
    driveMetaById.set('drive-file-1', {
      id: 'drive-file-1', name: 'acta.pdf', createdTime: new Date(creacion).toISOString(),
      trashed: false, size, parents, appProperties: props,
    })

    await expect(files.abrirDescarga('arch1')).rejects.toMatchObject({ status: 404 })
    expect(llamadas.filter((l) => l.url.includes('alt=media'))).toHaveLength(0)
    expect(llamadas.filter((l) => l.init?.method === 'PATCH')).toHaveLength(0)
    expect(llamadas.filter((l) => l.url.includes('fields=appProperties'))).toHaveLength(1)

    // Una reconciliación posterior debe poder autorizar la siguiente descarga.
    driveMetaById.set('drive-file-1', { appProperties: { calaireArchivoId: 'arch1' } })
    await expect(files.abrirDescarga('arch1')).resolves.toMatchObject({ status: 200 })
    await expect(files.abrirDescarga('arch1')).resolves.toMatchObject({ status: 200 })
    expect(llamadas.filter((l) => l.url.includes('fields=appProperties'))).toHaveLength(2)
    expect(llamadas.filter((l) => l.init?.method === 'PATCH')).toHaveLength(0)
  })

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
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ files: [{ id: 'canonica' }] })))
      await expect(files.carpetaArchivos([])).resolves.toBe('canonica')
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

  test('subirArchivoServidor descarta el pendiente si falla el segundo trozo', async () => {
    const tamano = 8 * MiB
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      const rango = new Headers(init?.headers).get('content-range')
      if (String(url) === SESION && rango?.startsWith(`bytes ${4 * MiB}-`)) {
        return new Response('Fallo en el segundo trozo', { status: 403 })
      }
      return fetchDrive(url, init)
    }))

    await expect(files.subirArchivoServidor({
      nombre: 'x.pdf', mimeType: 'application/pdf', contenido: pdfBytes(tamano), destino,
    })).rejects.toMatchObject({ status: 502, message: 'No fue posible guardar el archivo. Intente de nuevo.' })
    expect([...db.values()]).toEqual([expect.objectContaining({ estado: 'retirado', bytesRecibidos: 4 * MiB })])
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

  test('acepta un PDF con bytes antes de la cabecera y rechaza si la cabecera está fuera de la ventana', async () => {
    const bytes = new Uint8Array(1029)
    const firma = new TextEncoder().encode('%PDF-')
    bytes.set([0xef, 0xbb, 0xbf])
    expect(() => files.validarFirma('application/pdf', bytes)).toThrow(expect.objectContaining({ status: 415 }))
    bytes.set(firma, 1024)
    expect(() => files.validarFirma('application/pdf', bytes)).toThrow(expect.objectContaining({ status: 415 }))
    bytes.set(firma, 1019)
    const { uploadId } = await files.iniciarSubida({ nombre: 'arl.pdf', mimeType: 'application/pdf', tamano: bytes.byteLength, destino })
    await expect(files.subirTrozo(uploadId, { inicio: 0, cuerpo: bytes })).resolves.toMatchObject({ completo: true })
  })

  test('las rutas SGC y ARL validan el recurso y sirven heredados o Drive con Range', async () => {
    const sgc = await import('@/app/api/sgc/archivos/[tipo]/[id]/[archivo]/route')
    const arl = await import('@/app/api/fichas/[fichaId]/acompanantes/[acompananteId]/arl/route')
    const request = new Request('https://app.test/archivo', { headers: { range: 'bytes=0-3' } })
    const rutas = [
      () => sgc.GET(request, { params: Promise.resolve({ tipo: 'recurso', id: 'recurso1', archivo: 'definitivo' }) }),
      () => arl.GET(request, { params: Promise.resolve({ fichaId: 'ficha1', acompananteId: 'persona1' }) }),
    ]
    vi.mocked(fetchQuery).mockClear()
    for (const descargar of rutas) {
      vi.mocked(withAuth).mockResolvedValueOnce({ accessToken: undefined } as Awaited<ReturnType<typeof withAuth>>)
      const sinSesion = await descargar()
      expect(sinSesion.status).toBe(401)
      expect(await sinSesion.json()).toEqual({ error: 'Inicie sesión para continuar.' })
    }
    expect(fetchQuery).not.toHaveBeenCalled()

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


test('aplica un plazo de cabeceras y cuerpo a los metadatos de Drive y a la copia heredada', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout')
  try {
    await drive.getGoogleDriveFileMetadata('drive-file-1')
    expect(timeout.mock.calls).toEqual([[15_000], [15_000]])
    expect(llamadas.find((l) => l.url.includes('/files/drive-file-1'))?.init?.signal).toBeInstanceOf(AbortSignal)

    timeout.mockClear()
    heredados = [{
      archivoId: 'h-plazo', nombre: 'plazo.pdf', mimeType: 'application/pdf', tamano: 8,
      rondaId: null, rondaCodigo: null, entidadTipo: null, storageUrl: 'https://storage.test/h-plazo',
    }]
    const copia = await migracion.copiarHeredadosADrive({ dryRun: false })
    expect(copia.copiados).toHaveLength(1)
    expect(timeout).toHaveBeenCalledWith(120_000)
    expect(llamadas.find((l) => l.url === 'https://storage.test/h-plazo')?.init?.signal).toBeInstanceOf(AbortSignal)
  } finally {
    timeout.mockRestore()
  }
})

test('traduce errores de Convex por data.codigo aunque el mensaje venga oculto', async () => {
  const args = { nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 9, destino: { visibilidad: 'interna' as const } }
  const oculto = '[Request ID: abc] Server Error'
  for (const codigo of [400, 401, 403, 404, 409, 410, 415]) {
    const error = new ConvexError({ codigo, mensaje: 'Detalle de Convex.' })
    error.message = oculto
    vi.mocked(fetchMutation).mockRejectedValueOnce(error)
    await expect(files.iniciarSubida(args)).rejects.toMatchObject({ status: codigo, message: 'Detalle de Convex.' })
  }
  vi.mocked(fetchMutation).mockRejectedValueOnce(new Error(oculto))
  await expect(files.iniciarSubida(args)).rejects.toMatchObject({ status: 500 })
})

test.each([9, 10])('una subida auxiliar rechaza un 308 que confirma %s de 9 bytes sin finalizar', async (recibidos) => {
  const enviar = vi.fn(() => new Response(null, { status: 308, headers: { range: `bytes=0-${recibidos - 1}` } }))
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) =>
    String(url) === SESION ? enviar() : fetchDrive(url, init)))
  await expect(files.subirBytesADrive({
    nombre: 'a.pdf', mimeType: 'application/pdf', bytes: pdfBytes(9), carpeta: 'raiz', archivoId: 'archivo-1',
  })).rejects.toMatchObject({ status: 502, message: expect.stringMatching(/progreso.*inválido/) })
  expect(enviar).toHaveBeenCalledTimes(1)
})

test('valida WEBP, Excel OLE2 y ausencia de NUL en tipos de texto', () => {
  expect(() => files.validarFirma('image/webp', Buffer.from('RIFF1234WEBP'))).not.toThrow()
  expect(() => files.validarFirma('image/webp', Buffer.from('RIFF1234WAVE'))).toThrow()
  expect(() => files.validarFirma('application/vnd.ms-excel', Buffer.from('d0cf11e0a1b11ae1', 'hex'))).not.toThrow()
  expect(() => files.validarFirma('application/vnd.ms-excel', Buffer.from('d0cf11e012345678', 'hex'))).toThrow()
  for (const tipo of ['text/csv', 'text/markdown', 'text/plain']) {
    expect(() => files.validarFirma(tipo, Buffer.from('texto'))).not.toThrow()
    expect(() => files.validarFirma(tipo, Buffer.from('a,b', 'utf16le'))).toThrow(expect.objectContaining({
      status: 415, message: expect.stringContaining('Guarde el archivo como UTF-8'),
    }))
  }
})
