import { ConvexError, v } from 'convex/values'

// F4 (revisión de seguridad, críticos #1–#3): las funciones de `archivos` solo las
// puede invocar el servidor de Next. El navegador tiene un `ConvexReactClient`
// autenticado con el token del usuario, así que la identidad no basta: cada
// llamada lleva además `servidor`, un secreto compartido que solo conocen Next
// (Vercel / `.env.local`) y el deployment de Convex (`ARCHIVOS_SERVER_SECRET`).

export const servidorArg = { servidor: v.string() }

export function errorArchivo(codigo: 400 | 401 | 403 | 404 | 409 | 410 | 415, mensaje: string) {
  return new ConvexError({ codigo, mensaje })
}

const MINIMO = 32

async function sha256(valor: string) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(valor)))
}

/** Compara en tiempo constante (sobre los resúmenes SHA-256, de longitud fija). */
export async function igualesTiempoConstante(a: string, b: string) {
  const [ha, hb] = await Promise.all([sha256(a), sha256(b)])
  let diferencia = 0
  for (let i = 0; i < ha.length; i += 1) diferencia |= ha[i] ^ hb[i]
  return diferencia === 0
}

export async function exigirServidor(secreto: string) {
  const esperado = process.env.ARCHIVOS_SERVER_SECRET?.trim()
  if (!esperado || esperado.length < MINIMO) {
    throw new Error('Configuración incompleta: falta ARCHIVOS_SERVER_SECRET en Convex (mínimo 32 caracteres).')
  }
  if (!(await igualesTiempoConstante(secreto, esperado))) {
    throw errorArchivo(403, 'Permisos insuficientes: operación reservada al servidor de la aplicación.')
  }
}
