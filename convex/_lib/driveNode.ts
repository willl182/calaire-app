'use node'

import { createSign } from 'node:crypto'
import { compararCarpetasDrive } from '../../src/lib/archivos'

// F3 (DIAG 4.6): cliente mínimo de Google Drive para actions `'use node'` de Convex
// (p. ej. certificados generados en Convex y papelera en segundo plano). Usa las
// mismas variables que Next (`GOOGLE_DRIVE_*`), que deben configurarse también en
// el deployment de Convex. Solo sube archivos pequeños (multipart, < 5 MB), crea
// carpetas, busca por `calaireArchivoId` y mueve a la papelera; no descarga.

const DRIVE = 'https://www.googleapis.com/drive/v3'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SCOPE = 'https://www.googleapis.com/auth/drive'
export const CARPETA_ARCHIVOS_APP = 'Archivos de la aplicación'

const TIMEOUT_DRIVE_MS = 20_000
const TIMEOUT_SUBIDA_DRIVE_MS = 60_000
const MARGEN_CADUCIDAD_TOKEN_MS = 120_000
const TTL_TOKEN_DEFECTO_MS = 45 * 60 * 1000

type Env = Record<string, string | undefined>
type TokenCacheEntry = { accessToken: string; expiresAt: number; fetchRef: typeof fetch }

const tokenCache = new Map<string, TokenCacheEntry>()
const tokenEnCurso = new Map<string, Promise<string>>()

/** Solo para tests. */
export function limpiarCacheTokenDriveNode() {
  tokenCache.clear()
  tokenEnCurso.clear()
}

export const MENSAJE_DRIVE_NO_CONFIGURADO =
  'Google Drive no está configurado en Convex (GOOGLE_DRIVE_ROOT_FOLDER_ID y credenciales GOOGLE_DRIVE_*). Configúrelo y reintente la generación del certificado.'

/** Error HTTP de Google Drive con código de estado (p. ej. 404 en papelera). */
export class DriveNodeHttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message)
    this.name = 'DriveNodeHttpError'
  }
}

function valor(env: Env, nombre: string) {
  return env[nombre]?.trim() || null
}

/** Drive está disponible en Convex solo si hay carpeta raíz y credenciales completas. */
export function driveConfigurado(env: Env = process.env) {
  if (!valor(env, 'GOOGLE_DRIVE_ROOT_FOLDER_ID')) return false
  if (valor(env, 'GOOGLE_DRIVE_AUTH_MODE') === 'oauth') {
    return Boolean(valor(env, 'GOOGLE_DRIVE_OAUTH_CLIENT_ID') && valor(env, 'GOOGLE_DRIVE_OAUTH_CLIENT_SECRET') && valor(env, 'GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN'))
  }
  return Boolean(valor(env, 'GOOGLE_DRIVE_CLIENT_EMAIL') && valor(env, 'GOOGLE_DRIVE_PRIVATE_KEY'))
}

function base64Url(texto: string | Buffer) {
  return Buffer.from(texto).toString('base64').replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

function claveToken(env: Env) {
  if (valor(env, 'GOOGLE_DRIVE_AUTH_MODE') === 'oauth') {
    return `oauth:${valor(env, 'GOOGLE_DRIVE_OAUTH_CLIENT_ID') ?? ''}:${valor(env, 'GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN') ?? ''}`
  }
  return `sa:${valor(env, 'GOOGLE_DRIVE_CLIENT_EMAIL') ?? ''}`
}

async function solicitarToken(env: Env): Promise<{ accessToken: string; ttlMs: number }> {
  let cuerpo: URLSearchParams
  if (valor(env, 'GOOGLE_DRIVE_AUTH_MODE') === 'oauth') {
    cuerpo = new URLSearchParams({
      client_id: valor(env, 'GOOGLE_DRIVE_OAUTH_CLIENT_ID')!,
      client_secret: valor(env, 'GOOGLE_DRIVE_OAUTH_CLIENT_SECRET')!,
      refresh_token: valor(env, 'GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN')!,
      grant_type: 'refresh_token',
    })
  } else {
    const ahora = Math.floor(Date.now() / 1000)
    const sinFirma = `${base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${base64Url(JSON.stringify({ iss: valor(env, 'GOOGLE_DRIVE_CLIENT_EMAIL'), scope: SCOPE, aud: TOKEN_URL, exp: ahora + 3600, iat: ahora }))}`
    const firma = createSign('RSA-SHA256').update(sinFirma).sign(valor(env, 'GOOGLE_DRIVE_PRIVATE_KEY')!.replaceAll('\\n', '\n'))
    cuerpo = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${sinFirma}.${base64Url(firma)}` })
  }
  const respuesta = await fetch(TOKEN_URL, {
    method: 'POST',
    body: cuerpo,
    signal: AbortSignal.timeout(TIMEOUT_DRIVE_MS),
  })
  const datos = (await respuesta.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null
  if (!respuesta.ok || !datos?.access_token) throw new Error('Google Drive no entregó un token de acceso.')
  const ttlMs =
    typeof datos.expires_in === 'number' && Number.isFinite(datos.expires_in)
      ? Math.max(0, datos.expires_in * 1000 - MARGEN_CADUCIDAD_TOKEN_MS)
      : TTL_TOKEN_DEFECTO_MS
  return { accessToken: datos.access_token, ttlMs }
}

async function token(env: Env): Promise<string> {
  const clave = claveToken(env)
  const fetchActual = globalThis.fetch
  const guardado = tokenCache.get(clave)
  if (guardado && guardado.fetchRef === fetchActual && guardado.expiresAt > Date.now()) return guardado.accessToken

  let pendiente = tokenEnCurso.get(clave)
  if (!pendiente) {
    pendiente = solicitarToken(env)
      .then(({ accessToken, ttlMs }) => {
        if (ttlMs > 0) {
          tokenCache.set(clave, { accessToken, expiresAt: Date.now() + ttlMs, fetchRef: fetchActual })
        }
        return accessToken
      })
      .finally(() => {
        tokenEnCurso.delete(clave)
      })
    tokenEnCurso.set(clave, pendiente)
  }
  return pendiente
}

function escapar(valorQ: string) {
  return valorQ.replaceAll('\\', '\\\\').replaceAll("'", "\\'")
}

/** Mismo saneamiento que `nombreCarpetaSeguro` en `src/server/files.ts`. */
export function nombreCarpetaSeguro(nombre: string) {
  return nombre.replace(/[\\/]/g, '-').trim().slice(0, 120) || 'sin-nombre'
}

async function buscarCarpeta(accessToken: string, nombre: string, padre: string, env: Env) {
  const q = `'${escapar(padre)}' in parents and name = '${escapar(nombre)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  // F4 (punto 6 y #12): la más antigua si hay homónimas; unidad compartida si está configurada.
  const params = new URLSearchParams({ q, fields: 'nextPageToken,files(id,createdTime)', orderBy: 'createdTime', pageSize: '100', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' })
  const unidad = valor(env, 'GOOGLE_DRIVE_SHARED_DRIVE_ID')
  if (unidad) {
    params.set('corpora', 'drive')
    params.set('driveId', unidad)
  }
  const carpetas: Array<{ id: string; createdTime?: string }> = []
  do {
    const busqueda = await fetch(`${DRIVE}/files?${params}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(TIMEOUT_DRIVE_MS),
    })
    // Si falla el listado, una creación podría duplicar una carpeta existente.
    if (!busqueda.ok) throw new Error(`Google Drive no respondió la búsqueda de carpetas (${busqueda.status}).`)
    const datos = (await busqueda.json()) as { files?: Array<{ id?: string; createdTime?: string }>; nextPageToken?: string }
    if (!Array.isArray(datos?.files)) throw new Error('Google Drive devolvió una lista de carpetas inválida.')
    carpetas.push(...datos.files.filter((f): f is { id: string; createdTime?: string } => Boolean(f.id)))
    if (datos.nextPageToken) params.set('pageToken', datos.nextPageToken)
    else params.delete('pageToken')
  } while (params.has('pageToken'))
  return carpetas.sort(compararCarpetasDrive)[0]?.id ?? null
}

async function carpeta(accessToken: string, nombreCrudo: string, padre: string, env: Env) {
  const nombre = nombreCarpetaSeguro(nombreCrudo)
  const encontrada = await buscarCarpeta(accessToken, nombre, padre, env)
  if (encontrada) return encontrada
  const creada = await fetch(`${DRIVE}/files?supportsAllDrives=true&fields=id`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: nombre, mimeType: 'application/vnd.google-apps.folder', parents: [padre] }),
    signal: AbortSignal.timeout(TIMEOUT_DRIVE_MS),
  })
  const id = ((await creada.json().catch(() => null)) as { id?: string } | null)?.id
  if (!creada.ok || !id) throw new Error('Google Drive no creó la carpeta.')
  // Drive no ofrece creación atómica por nombre. Se adopta la más antigua que lista,
  // aunque puede quedar una carpeta homónima.
  // Si el listado responde pero aún no la refleja (consistencia eventual), se usa la creada.
  const canonica = await buscarCarpeta(accessToken, nombre, padre, env)
  return canonica ?? id
}

/** Busca o crea `raíz / Archivos de la aplicación / ...ruta` y devuelve el id de la última carpeta. */
export async function carpetaArchivosDrive(ruta: readonly string[], env: Env = process.env, accessToken?: string) {
  const tokenAcceso = accessToken ?? (await token(env))
  let padre = valor(env, 'GOOGLE_DRIVE_ROOT_FOLDER_ID')!
  for (const segmento of [CARPETA_ARCHIVOS_APP, ...ruta]) padre = await carpeta(tokenAcceso, segmento, padre, env)
  return padre
}

/**
 * Sube un archivo pequeño (multipart) a `carpetaId` o a `raíz / Archivos de la aplicación / ...ruta`.
 * `appProperties.calaireArchivoId` liga el binario con su registro `archivos` (F4).
 */
export async function subirArchivoDrive(
  args: { nombre: string; mimeType: string; bytes: Uint8Array; ruta?: readonly string[]; carpetaId?: string; appProperties?: Record<string, string> },
  env: Env = process.env,
) {
  const accessToken = await token(env)
  const padre = args.carpetaId ?? (await carpetaArchivosDrive(args.ruta ?? [], env, accessToken))
  const limite = `calaire${Date.now().toString(36)}`
  const cabecera = `--${limite}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: args.nombre, mimeType: args.mimeType, parents: [padre], ...(args.appProperties ? { appProperties: args.appProperties } : {}) })}\r\n--${limite}\r\nContent-Type: ${args.mimeType}\r\n\r\n`
  const cuerpo = new Blob([cabecera, args.bytes as BlobPart, `\r\n--${limite}--`])
  const respuesta = await fetch(`${UPLOAD}/files?uploadType=multipart&supportsAllDrives=true&fields=id,size,trashed`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': `multipart/related; boundary=${limite}` },
    body: cuerpo,
    signal: AbortSignal.timeout(TIMEOUT_SUBIDA_DRIVE_MS),
  })
  const datos = (await respuesta.json().catch(() => null)) as {
    id?: string
    size?: string
    trashed?: boolean
    error?: { message?: string }
  } | null
  if (!respuesta.ok || !datos?.id) {
    throw new DriveHttpError(respuesta.status, datos?.error?.message ?? `Google Drive rechazó el archivo (${respuesta.status}).`)
  }
  return {
    driveFileId: datos.id,
    driveFolderId: padre,
    tamano: datos.size ? Number(datos.size) : args.bytes.byteLength,
    trashed: Boolean(datos.trashed),
  }
}

/**
 * Busca binarios no enviados a la papelera ligados a un registro `archivos` mediante
 * `appProperties.calaireArchivoId` (p. ej. subidas `fallido` cuya confirmación se perdió).
 */
export async function buscarArchivosPorCalaireId(calaireArchivoId: string, env: Env = process.env): Promise<string[]> {
  const accessToken = await token(env)
  const q = `appProperties has { key='calaireArchivoId' and value='${escapar(calaireArchivoId)}' } and trashed = false`
  const params = new URLSearchParams({ q, fields: 'files(id)', pageSize: '10', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' })
  const unidad = valor(env, 'GOOGLE_DRIVE_SHARED_DRIVE_ID')
  if (unidad) {
    params.set('corpora', 'drive')
    params.set('driveId', unidad)
  }
  const busqueda = await fetch(`${DRIVE}/files?${params}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(TIMEOUT_DRIVE_MS),
  })
  if (!busqueda.ok) {
    throw new DriveNodeHttpError(busqueda.status, `Google Drive no respondió la búsqueda por calaireArchivoId (${busqueda.status}).`)
  }
  const datos = (await busqueda.json().catch(() => null)) as { files?: Array<{ id?: string }> } | null
  return (datos?.files ?? []).map((f) => f.id).filter((id): id is string => Boolean(id))
}

/** Manda un archivo a la papelera de Drive (no lo borra). Compensa subidas y archivos retirados. */
export async function moverAPapeleraDrive(driveFileId: string, env: Env = process.env) {
  const accessToken = await token(env)
  const respuesta = await fetch(`${DRIVE}/files/${encodeURIComponent(driveFileId)}?supportsAllDrives=true&fields=id`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ trashed: true }),
    signal: AbortSignal.timeout(TIMEOUT_DRIVE_MS),
  })
  if (!respuesta.ok) {
    throw new DriveNodeHttpError(respuesta.status, `Google Drive no movió el archivo a la papelera (${respuesta.status}).`)
  }
}

/** Error HTTP de Drive con código de estado (p. ej. 404 cuando la carpeta padre fue eliminada, I3). */
export class DriveHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'DriveHttpError'
  }
}

/** Detecta un error al subir atribuible a una carpeta padre eliminada (404) o en la papelera. */
export function esErrorCarpetaPadreInvalida(error: unknown): boolean {
  if (!(error instanceof DriveHttpError)) return false
  if (error.status === 404) return true
  return (error.status === 400 || error.status === 403) && /trashed|papelera|parent|not\s*found/i.test(error.message)
}
