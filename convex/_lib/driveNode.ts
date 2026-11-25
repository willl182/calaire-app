'use node'

import { createSign } from 'node:crypto'

// F3 (DIAG 4.6): cliente mínimo de Google Drive para actions `'use node'` de Convex
// (p. ej. certificados generados en Convex). Usa las mismas variables que Next
// (`GOOGLE_DRIVE_*`), que deben configurarse también en el deployment de Convex.
// Solo sube archivos pequeños (multipart, < 5 MB) y crea carpetas; no descarga.

const DRIVE = 'https://www.googleapis.com/drive/v3'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SCOPE = 'https://www.googleapis.com/auth/drive'
export const CARPETA_ARCHIVOS_APP = 'Archivos de la aplicación'

type Env = Record<string, string | undefined>

export const MENSAJE_DRIVE_NO_CONFIGURADO =
  'Google Drive no está configurado en Convex (GOOGLE_DRIVE_ROOT_FOLDER_ID y credenciales GOOGLE_DRIVE_*). Configúrelo y reintente la generación del certificado.'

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

async function token(env: Env): Promise<string> {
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
  const respuesta = await fetch(TOKEN_URL, { method: 'POST', body: cuerpo })
  const datos = (await respuesta.json().catch(() => null)) as { access_token?: string } | null
  if (!respuesta.ok || !datos?.access_token) throw new Error('Google Drive no entregó un token de acceso.')
  return datos.access_token
}

function escapar(valorQ: string) {
  return valorQ.replaceAll('\\', '\\\\').replaceAll("'", "\\'")
}

async function carpeta(accessToken: string, nombre: string, padre: string) {
  const headers = { Authorization: `Bearer ${accessToken}` }
  const q = `'${escapar(padre)}' in parents and name = '${escapar(nombre)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  const busqueda = await fetch(`${DRIVE}/files?${new URLSearchParams({ q, fields: 'files(id)', pageSize: '1', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' })}`, { headers })
  const encontrada = ((await busqueda.json().catch(() => null)) as { files?: Array<{ id: string }> } | null)?.files?.[0]?.id
  if (encontrada) return encontrada
  const creada = await fetch(`${DRIVE}/files?supportsAllDrives=true&fields=id`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: nombre, mimeType: 'application/vnd.google-apps.folder', parents: [padre] }),
  })
  const id = ((await creada.json().catch(() => null)) as { id?: string } | null)?.id
  if (!creada.ok || !id) throw new Error('Google Drive no creó la carpeta.')
  return id
}

/** Busca o crea `raíz / Archivos de la aplicación / ...ruta` y devuelve el id de la última carpeta. */
export async function carpetaArchivosDrive(ruta: readonly string[], env: Env = process.env, accessToken?: string) {
  const tokenAcceso = accessToken ?? (await token(env))
  let padre = valor(env, 'GOOGLE_DRIVE_ROOT_FOLDER_ID')!
  for (const segmento of [CARPETA_ARCHIVOS_APP, ...ruta]) padre = await carpeta(tokenAcceso, segmento, padre)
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
  const respuesta = await fetch(`${UPLOAD}/files?uploadType=multipart&supportsAllDrives=true&fields=id,size`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': `multipart/related; boundary=${limite}` },
    body: cuerpo,
  })
  const datos = (await respuesta.json().catch(() => null)) as { id?: string; size?: string } | null
  if (!respuesta.ok || !datos?.id) throw new Error('Google Drive rechazó el archivo.')
  return { driveFileId: datos.id, driveFolderId: padre, tamano: datos.size ? Number(datos.size) : args.bytes.byteLength }
}
