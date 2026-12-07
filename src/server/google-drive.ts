import 'server-only'
import { createSign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { compararCarpetasDrive, esUrlSesionDrive } from '@/lib/archivos'

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3'
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive'

type GoogleDriveFile = {
  id: string
  name?: string
  createdTime?: string
  webViewLink?: string
  mimeType?: string
  size?: string
  trashed?: boolean
  md5Checksum?: string
  sha256Checksum?: string
  appProperties?: Record<string, string>
  parents?: string[]
  /** Entero de 64 bits en texto; Drive lo incrementa con cada cambio, también de metadatos. */
  version?: string
}

type GoogleDriveConfig = {
  authMode: 'service_account' | 'oauth'
  clientEmail?: string
  privateKey?: string
  oauthClientId?: string
  oauthClientSecret?: string
  oauthRefreshToken?: string
  rootFolderId: string
  sharedDriveId: string | null
}

// F4.1: el token de acceso se cachea en `globalThis` (no en el módulo) para que lo
// compartan todos los route handlers y sobreviva a la recarga en desarrollo; las
// renovaciones concurrentes comparten una sola petición a Google.
type TokenCache = { token: { accessToken: string; expiresAt: number } | null; enCurso: Promise<string> | null }
const CLAVE_TOKEN = Symbol.for('calaire.googleDrive.accessToken')
function tokenCache(): TokenCache {
  const g = globalThis as typeof globalThis & { [CLAVE_TOKEN]?: TokenCache }
  g[CLAVE_TOKEN] ??= { token: null, enCurso: null }
  return g[CLAVE_TOKEN]
}

/** Solo para tests. */
export function limpiarCacheTokenGoogleDrive() {
  const cache = tokenCache()
  cache.token = null
  cache.enCurso = null
}

let cachedServiceAccount: { clientEmail: string; privateKey: string } | null = null

function base64Url(value: string | Buffer) {
  return Buffer.from(value)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

function getEnv(name: string) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`Falta configurar ${name} para Google Drive.`)
  return value
}

function readServiceAccountFromFile(path: string) {
  if (cachedServiceAccount) return cachedServiceAccount
  const resolved = isAbsolute(path) ? path : resolve(/* turbopackIgnore: true */ process.cwd(), path)
  const parsed = JSON.parse(readFileSync(/* turbopackIgnore: true */ resolved, 'utf8')) as {
    client_email?: string
    private_key?: string
  }
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error(`El JSON de service account no contiene client_email/private_key: ${path}`)
  }
  cachedServiceAccount = {
    clientEmail: parsed.client_email,
    privateKey: parsed.private_key,
  }
  return cachedServiceAccount
}

function getServiceAccount() {
  const credentialsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()
  if (credentialsPath) return readServiceAccountFromFile(credentialsPath)
  return {
    clientEmail: getEnv('GOOGLE_DRIVE_CLIENT_EMAIL'),
    privateKey: getEnv('GOOGLE_DRIVE_PRIVATE_KEY').replaceAll('\\n', '\n'),
  }
}

function getConfig(): GoogleDriveConfig {
  const authMode = process.env.GOOGLE_DRIVE_AUTH_MODE?.trim() === 'oauth' ? 'oauth' : 'service_account'
  if (authMode === 'oauth') {
    return {
      authMode,
      oauthClientId: getEnv('GOOGLE_DRIVE_OAUTH_CLIENT_ID'),
      oauthClientSecret: getEnv('GOOGLE_DRIVE_OAUTH_CLIENT_SECRET'),
      oauthRefreshToken: getEnv('GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN'),
      rootFolderId: getEnv('GOOGLE_DRIVE_ROOT_FOLDER_ID'),
      sharedDriveId: process.env.GOOGLE_DRIVE_SHARED_DRIVE_ID?.trim() || null,
    }
  }

  const serviceAccount = getServiceAccount()
  return {
    authMode,
    clientEmail: serviceAccount.clientEmail,
    privateKey: serviceAccount.privateKey,
    rootFolderId: getEnv('GOOGLE_DRIVE_ROOT_FOLDER_ID'),
    sharedDriveId: process.env.GOOGLE_DRIVE_SHARED_DRIVE_ID?.trim() || null,
  }
}

export function getGoogleDriveConfigStatus() {
  const authMode = process.env.GOOGLE_DRIVE_AUTH_MODE?.trim() === 'oauth' ? 'oauth' : 'service_account'
  const hasCredentialsFile = Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim())
  const hasOauth = Boolean(
    process.env.GOOGLE_DRIVE_OAUTH_CLIENT_ID?.trim() &&
    process.env.GOOGLE_DRIVE_OAUTH_CLIENT_SECRET?.trim() &&
    process.env.GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN?.trim()
  )
  return {
    clientEmail: authMode === 'oauth' ? hasOauth : hasCredentialsFile || Boolean(process.env.GOOGLE_DRIVE_CLIENT_EMAIL?.trim()),
    privateKey: authMode === 'oauth' ? hasOauth : hasCredentialsFile || Boolean(process.env.GOOGLE_DRIVE_PRIVATE_KEY?.trim()),
    rootFolderId: Boolean(process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID?.trim()),
    templateMap: Boolean(process.env.GOOGLE_DRIVE_TEMPLATE_MAP?.trim()),
    sharedDriveId: Boolean(process.env.GOOGLE_DRIVE_SHARED_DRIVE_ID?.trim()),
  }
}

function createJwt(config: GoogleDriveConfig) {
  if (!config.clientEmail || !config.privateKey) throw new Error('Faltan credenciales service account para Google Drive.')
  const now = Math.floor(Date.now() / 1000)
  const header = { alg: 'RS256', typ: 'JWT' }
  const payload = {
    iss: config.clientEmail,
    scope: DRIVE_SCOPE,
    aud: OAUTH_TOKEN_URL,
    exp: now + 3600,
    iat: now,
  }

  const unsigned = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(payload))}`
  const signature = createSign('RSA-SHA256').update(unsigned).sign(config.privateKey)
  return `${unsigned}.${base64Url(signature)}`
}

async function getAccessToken() {
  const cache = tokenCache()
  if (cache.token && cache.token.expiresAt > Date.now() + 60_000) return cache.token.accessToken
  cache.enCurso ??= pedirAccessToken().finally(() => {
    cache.enCurso = null
  })
  return cache.enCurso
}

const TIMEOUT_DRIVE_MS = 15_000
const TIMEOUT_TROZO_MS = 90_000

/** Plazo propio de la llamada, acotado además por `externo` (p. ej. el plazo común de la fase 2). */
function conPlazo(ms: number, externo?: AbortSignal) {
  const reloj = AbortSignal.timeout(ms)
  return externo ? AbortSignal.any([reloj, externo]) : reloj
}

export function esTimeoutAlmacen(error: unknown) {
  return error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)
}

/** Limita solo la espera de cabeceras para dejar abierto el cuerpo en streaming. */
export async function fetchCabeceras(url: string | URL, init: RequestInit = {}) {
  const reloj = AbortSignal.timeout(TIMEOUT_DRIVE_MS)
  const controlador = new AbortController()
  const abortar = () => controlador.abort(reloj.reason)
  reloj.addEventListener('abort', abortar, { once: true })
  try {
    return await fetch(url, { ...init, signal: controlador.signal })
  } finally {
    reloj.removeEventListener('abort', abortar)
  }
}

async function pedirAccessToken() {
  const cache = tokenCache()
  const config = getConfig()
  const bodyParams: Record<string, string> = config.authMode === 'oauth'
    ? {
        grant_type: 'refresh_token',
        client_id: config.oauthClientId ?? '',
        client_secret: config.oauthClientSecret ?? '',
        refresh_token: config.oauthRefreshToken ?? '',
      }
    : {
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: createJwt(config),
      }

  const response = await fetch(OAUTH_TOKEN_URL, {
    method: 'POST',
    signal: AbortSignal.timeout(TIMEOUT_DRIVE_MS),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(bodyParams),
  })

  const body = (await response.json()) as { access_token?: string; expires_in?: number; error_description?: string; error?: string }
  if (!response.ok || !body.access_token) {
    throw new Error(body.error_description ?? body.error ?? 'No fue posible autenticar con Google Drive.')
  }

  cache.token = {
    accessToken: body.access_token,
    expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
  }
  return cache.token.accessToken
}

function driveUrl(path: string, params: Record<string, string | boolean | null | undefined> = {}) {
  const url = new URL(`${DRIVE_API_BASE}${path}`)
  url.searchParams.set('supportsAllDrives', 'true')
  url.searchParams.set('fields', 'id,webViewLink')
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined) url.searchParams.set(key, String(value))
  }
  return url
}

function escapeQueryValue(value: string) {
  return value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")
}

function cuerpoOpcional(error: unknown) {
  if (esTimeoutAlmacen(error)) throw error
  return null
}

type DriveParams = Record<string, string | boolean | null | undefined>

async function fetchDrive(path: string, init: RequestInit, params?: DriveParams, signal?: AbortSignal) {
  const accessToken = await getAccessToken()
  return fetch(driveUrl(path, params), {
    ...init,
    signal: conPlazo(TIMEOUT_DRIVE_MS, signal),
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...init.headers,
    },
  })
}

async function driveRequest(path: string, init: RequestInit, params?: DriveParams, signal?: AbortSignal) {
  const response = await fetchDrive(path, init, params, signal)
  const body = (await response.json().catch(cuerpoOpcional)) as GoogleDriveFile & { error?: { message?: string } }
  if (!response.ok) throw new GoogleDriveHttpError(response.status, body?.error?.message ?? 'Google Drive rechazó la operación.')
  if (!body) throw new GoogleDriveHttpError(502, 'Google Drive devolvió una respuesta inválida.')
  return body
}

function viewUrl(id: string) {
  return `https://drive.google.com/open?id=${id}`
}

export function googleDriveRootFolderId() {
  return getConfig().rootFolderId
}

export function extractGoogleDriveIdFromRef(ref: string | null | undefined) {
  const value = ref?.trim()
  if (!value) return null
  const match = value.match(/\/(?:folders|file\/d|document\/d|spreadsheets\/d|presentation\/d)\/([a-zA-Z0-9_-]+)/) ?? value.match(/[?&]id=([a-zA-Z0-9_-]+)/)
  if (match?.[1]) return match[1]
  if (/^[a-zA-Z0-9_-]{20,}$/.test(value)) return value
  return null
}

export function parseGoogleDriveTemplateMap() {
  const raw = process.env.GOOGLE_DRIVE_TEMPLATE_MAP?.trim()
  if (!raw) return {}
  let parsed: Record<string, string>
  try {
    parsed = JSON.parse(raw) as Record<string, string>
  } catch {
    throw new Error('GOOGLE_DRIVE_TEMPLATE_MAP debe ser un JSON valido de codigo documental a fileId/URL.')
  }
  return Object.fromEntries(
    Object.entries(parsed).map(([key, value]) => [key.trim().toUpperCase(), value.trim()])
  )
}

export async function createGoogleDriveFolder(args: { name: string; parentId: string }) {
  const result = await driveRequest(
    '/files',
    {
      method: 'POST',
      body: JSON.stringify({
        name: args.name,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [args.parentId],
      }),
    }
  )
  return {
    id: result.id,
    webUrl: result.webViewLink ?? viewUrl(result.id),
  }
}

export async function findGoogleDriveFolder(args: { name: string; parentId: string }) {
  const config = getConfig()
  const params: Record<string, string | boolean | null | undefined> = {
    q: [
      `'${escapeQueryValue(args.parentId)}' in parents`,
      `name = '${escapeQueryValue(args.name)}'`,
      "mimeType = 'application/vnd.google-apps.folder'",
      'trashed = false',
    ].join(' and '),
    // F4 (punto 6): si hay carpetas homónimas (creadas a la vez), se usa siempre la más antigua.
    orderBy: 'createdTime',
    pageSize: '100',
    fields: 'nextPageToken,files(id,webViewLink,createdTime)',
    includeItemsFromAllDrives: true,
  }
  if (config.sharedDriveId) {
    params.includeItemsFromAllDrives = true
    params.corpora = 'drive'
    params.driveId = config.sharedDriveId
  }
  const carpetas: GoogleDriveFile[] = []
  do {
    const result = await driveRequest('/files', { method: 'GET' }, params) as { files?: GoogleDriveFile[]; nextPageToken?: string }
    if (!Array.isArray(result.files)) throw new GoogleDriveHttpError(502, 'Google Drive devolvió una lista de carpetas inválida.')
    carpetas.push(...result.files.filter((file) => file.id))
    params.pageToken = result.nextPageToken
  } while (params.pageToken)
  const folder = carpetas.sort(compararCarpetasDrive)[0]
  if (!folder) return null
  return {
    id: folder.id,
    webUrl: folder.webViewLink ?? viewUrl(folder.id),
  }
}

export async function copyGoogleDriveFile(args: { templateFileId: string; name: string; parentId: string }) {
  const result = await driveRequest(`/files/${encodeURIComponent(args.templateFileId)}/copy`, {
    method: 'POST',
    body: JSON.stringify({
      name: args.name,
      parents: [args.parentId],
    }),
  })
  return {
    id: result.id,
    webUrl: result.webViewLink ?? viewUrl(result.id),
  }
}

// ---------------------------------------------------------------------------
// Subidas resumables, descarga de contenido y papelera (F1, DIAG 4.6).
// La URL de sesión resumable autoriza por sí misma la subida: nunca debe
// salir del servidor.
// ---------------------------------------------------------------------------

const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3'

function driveErrorMessage(body: unknown, fallback: string) {
  return (body as { error?: { message?: string } } | null)?.error?.message ?? fallback
}

export async function createGoogleDriveResumableSession(args: { name: string; mimeType: string; size: number; parentId: string; appProperties?: Record<string, string>; signal?: AbortSignal }) {
  const accessToken = await getAccessToken()
  const url = new URL(`${DRIVE_UPLOAD_BASE}/files`)
  url.searchParams.set('uploadType', 'resumable')
  url.searchParams.set('supportsAllDrives', 'true')
  url.searchParams.set('fields', 'id,size,mimeType,md5Checksum,sha256Checksum')
  const response = await fetch(url, {
    method: 'POST',
    signal: conPlazo(TIMEOUT_DRIVE_MS, args.signal),
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': args.mimeType,
      'X-Upload-Content-Length': String(args.size),
    },
    body: JSON.stringify({ name: args.name, mimeType: args.mimeType, parents: [args.parentId], ...(args.appProperties ? { appProperties: args.appProperties } : {}) }),
  })
  const location = response.headers.get('location')
  if (!response.ok || !location) {
    const body = await response.json().catch(cuerpoOpcional)
    throw new GoogleDriveHttpError(response.status, driveErrorMessage(body, 'Google Drive no creó la sesión de subida.'))
  }
  if (!esUrlSesionDrive(location)) throw new Error('Google Drive devolvió una URL de sesión inesperada.')
  return location
}

/** Error de Drive con su estado HTTP (p. ej. 404/410: sesión resumable caducada). */
export class GoogleDriveHttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message)
    this.name = 'GoogleDriveHttpError'
  }
}

export type GoogleDriveChunkResult =
  | { complete: false; received: number }
  | { complete: true; fileId: string; size: number; md5Checksum?: string | null; sha256Checksum?: string | null }

/** Envía `chunk` (bytes desde `start`, de un total de `total`) a una sesión resumable. */
export async function uploadGoogleDriveChunk(args: { sessionUrl: string; chunk: Uint8Array; start: number; total: number; signal?: AbortSignal }): Promise<GoogleDriveChunkResult> {
  // F4 (#2): nunca se envía un trozo a un destino que no sea la API de subida de Drive.
  if (!esUrlSesionDrive(args.sessionUrl)) throw new Error('La URL de sesión de subida no es de Google Drive.')
  const end = args.start + args.chunk.byteLength - 1
  // Drive usa 308 como progreso. Se lee la respuesta sin seguir redirecciones.
  const response = await fetch(args.sessionUrl, {
    method: 'PUT',
    redirect: 'manual',
    signal: conPlazo(TIMEOUT_TROZO_MS, args.signal),
    headers: {
      'Content-Length': String(args.chunk.byteLength),
      'Content-Range': `bytes ${args.start}-${end}/${args.total}`,
    },
    body: args.chunk as BodyInit,
  })
  return leerEstadoSubida(response, args.total)
}

/** Consulta el desplazamiento confirmado por Drive sin reenviar contenido. */
export async function getGoogleDriveResumableStatus(sessionUrl: string, total: number): Promise<GoogleDriveChunkResult> {
  if (!esUrlSesionDrive(sessionUrl)) throw new Error('La URL de sesión de subida no es de Google Drive.')
  const response = await fetch(sessionUrl, {
    method: 'PUT',
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_DRIVE_MS),
    headers: { 'Content-Length': '0', 'Content-Range': `bytes */${total}` },
  })
  return leerEstadoSubida(response, total)
}

async function leerEstadoSubida(response: Response, total: number): Promise<GoogleDriveChunkResult> {
  if (response.status === 308) {
    const match = response.headers.get('range')?.match(/^bytes=0-(\d+)$/)
    return { complete: false, received: match ? Number(match[1]) + 1 : 0 }
  }
  const body = (await response.json().catch(cuerpoOpcional)) as { id?: string; size?: string; md5Checksum?: string; sha256Checksum?: string } | null
  if (!response.ok || !body?.id) throw new GoogleDriveHttpError(response.status, driveErrorMessage(body, 'Google Drive rechazó el trozo de la subida.'))
  return {
    complete: true,
    fileId: body.id,
    size: body.size ? Number(body.size) : total,
    md5Checksum: body.md5Checksum ?? null,
    sha256Checksum: body.sha256Checksum ?? null,
  }
}

/** Descarga el contenido de un archivo (respuesta en streaming; reenvía `Range`). */
export async function fetchGoogleDriveFileMedia(fileId: string, options: { range?: string | null } = {}) {
  const accessToken = await getAccessToken()
  const url = new URL(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`)
  url.searchParams.set('alt', 'media')
  url.searchParams.set('supportsAllDrives', 'true')
  const headers: Record<string, string> = { Authorization: `Bearer ${accessToken}` }
  if (options.range) headers.Range = options.range
  return fetchCabeceras(url, { headers })
}

/** `appProperties` del archivo (p. ej. `calaireArchivoId`, que liga el binario con su registro). */
export async function getGoogleDriveFileAppProperties(fileId: string): Promise<Record<string, string>> {
  const response = await fetchDrive(`/files/${encodeURIComponent(fileId)}`, { method: 'GET' }, { fields: 'appProperties' })
  const body = (await response.json().catch(cuerpoOpcional)) as { appProperties?: Record<string, string> } | null
  if (!response.ok) throw new Error(driveErrorMessage(body, 'Google Drive no devolvió los metadatos del archivo.'))
  return body?.appProperties ?? {}
}

/**
 * Busca un binario activo en Drive por `appProperties.calaireArchivoId` (p. ej. para
 * recuperar una confirmación perdida en el último trozo).
 */
export async function findGoogleDriveFileByCalaireId(calaireArchivoId: string): Promise<{ id: string; size: number } | null> {
  const config = getConfig()
  const params: Record<string, string | boolean | null | undefined> = {
    q: `appProperties has { key='calaireArchivoId' and value='${escapeQueryValue(calaireArchivoId)}' } and trashed = false`,
    pageSize: '5',
    fields: 'files(id,size)',
    includeItemsFromAllDrives: true,
  }
  if (config.sharedDriveId) {
    params.corpora = 'drive'
    params.driveId = config.sharedDriveId
  }
  const result = (await driveRequest('/files', { method: 'GET' }, params)) as { files?: Array<{ id?: string; size?: string }> }
  const found = result.files?.find((f) => Boolean(f.id))
  if (!found?.id) return null
  return { id: found.id, size: found.size ? Number(found.size) : 0 }
}

export type GoogleDriveFileMetadata = {
  id: string
  /** `null` si Drive no lo devolvió: no se puede afirmar que no está en la papelera. */
  trashed: boolean | null
  size: number | null
  md5Checksum: string | null
  sha256Checksum: string | null
  appProperties: Record<string, string>
  parents: string[]
  name: string | null
  /** RFC 3339, tal como lo devuelve Drive. */
  createdTime: string | null
  /** Versión del archivo en Drive (cambia con cada escritura), o `null` si no vino. */
  version: number | null
}

/**
 * Ids de todos los binarios fuera de la papelera ligados a un registro, del más antiguo al más
 * reciente. El listado de Drive puede ir retrasado: confirme cada uno con `files.get`.
 */
export async function listGoogleDriveFileIdsByCalaireId(calaireArchivoId: string, opciones: { signal?: AbortSignal } = {}): Promise<string[]> {
  const config = getConfig()
  const params: DriveParams = {
    q: `appProperties has { key='calaireArchivoId' and value='${escapeQueryValue(calaireArchivoId)}' } and trashed = false`,
    orderBy: 'createdTime',
    pageSize: '100',
    fields: 'nextPageToken,files(id)',
    includeItemsFromAllDrives: true,
  }
  if (config.sharedDriveId) {
    params.corpora = 'drive'
    params.driveId = config.sharedDriveId
  }
  const ids: string[] = []
  do {
    const result = (await driveRequest('/files', { method: 'GET' }, params, opciones.signal)) as { files?: GoogleDriveFile[]; nextPageToken?: string }
    if (!Array.isArray(result.files)) throw new GoogleDriveHttpError(502, 'Google Drive devolvió una lista de archivos inválida.')
    ids.push(...result.files.map((file) => file.id).filter(Boolean))
    params.pageToken = result.nextPageToken
  } while (params.pageToken)
  return ids
}

/**
 * Liga un binario existente con su registro `archivos` (`files.update` conserva las demás propiedades).
 * No hay escritura condicional: no se usa ninguna precondición de Drive (p. ej. `If-Match`) porque no
 * está confirmada en la documentación disponible para `files.update` de la v3. Quien llama debe releer
 * los metadatos justo antes y verificar el resultado después (ver `reconciliarVinculosDrive`).
 */
export async function setGoogleDriveCalaireId(fileId: string, calaireArchivoId: string) {
  const result = await driveRequest(
    `/files/${encodeURIComponent(fileId)}`,
    { method: 'PATCH', body: JSON.stringify({ appProperties: { calaireArchivoId } }) },
    { fields: 'id,appProperties' },
  )
  if (result.appProperties?.calaireArchivoId !== calaireArchivoId) {
    throw new GoogleDriveHttpError(502, 'Google Drive no confirmó el vínculo del archivo.')
  }
}

/**
 * Consulta metadatos e integridad de un archivo en Drive (`files.get`).
 * Devuelve `null` cuando Drive responde 404 (inexistente o sin acceso) y lanza
 * `GoogleDriveHttpError` ante otros códigos de error (falla cerrado).
 */
export async function getGoogleDriveFileMetadata(fileId: string, opciones: { signal?: AbortSignal } = {}): Promise<GoogleDriveFileMetadata | null> {
  const response = await fetchDrive(
    `/files/${encodeURIComponent(fileId)}`,
    { method: 'GET' },
    { fields: 'id,name,createdTime,trashed,size,md5Checksum,sha256Checksum,appProperties,parents,version' },
    opciones.signal,
  )
  if (response.status === 404) return null
  const body = (await response.json().catch(cuerpoOpcional)) as GoogleDriveFile | null
  if (!response.ok || !body?.id) {
    throw new GoogleDriveHttpError(response.status, driveErrorMessage(body, 'Google Drive no devolvió los metadatos del archivo.'))
  }
  const parsedSize = body.size !== undefined && body.size !== null ? Number(body.size) : null
  return {
    id: body.id,
    trashed: typeof body.trashed === 'boolean' ? body.trashed : null,
    size: parsedSize !== null && Number.isFinite(parsedSize) ? parsedSize : null,
    md5Checksum: body.md5Checksum ?? null,
    sha256Checksum: body.sha256Checksum ?? null,
    appProperties: body.appProperties ?? {},
    parents: body.parents ?? [],
    name: body.name ?? null,
    createdTime: body.createdTime ?? null,
    version: body.version !== undefined && /^\d+$/.test(String(body.version)) ? Number(body.version) : null,
  }
}

/** Manda el archivo a la papelera de Drive (recuperable; no es borrado definitivo). */
export async function trashGoogleDriveFile(fileId: string, opciones: { signal?: AbortSignal } = {}) {
  const accessToken = await getAccessToken()
  const plazo = AbortSignal.timeout(TIMEOUT_DRIVE_MS)
  const response = await fetch(driveUrl(`/files/${encodeURIComponent(fileId)}`), {
    signal: opciones.signal ? AbortSignal.any([plazo, opciones.signal]) : plazo,
    method: 'PATCH',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ trashed: true }),
  })
  if (!response.ok) {
    const body = await response.json().catch(cuerpoOpcional)
    throw new GoogleDriveHttpError(response.status, driveErrorMessage(body, 'Google Drive rechazo mover el archivo a la papelera.'))
  }
}
