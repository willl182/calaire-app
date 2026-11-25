import { listWorkOSUsersCached } from '@/server/auth/workos'

/** Mapa id de WorkOS → nombre visible (se resuelve en el servidor). Si WorkOS falla, mapa vacío. */
export async function getNombresUsuarios(): Promise<Record<string, string>> {
  try {
    const usuarios = await listWorkOSUsersCached(100)
    return Object.fromEntries(usuarios.map((u) => [u.id, u.displayName]))
  } catch {
    return {}
  }
}

export function nombreUsuarioVisible(nombres: Record<string, string>, id?: string | null): string {
  const userId = id?.split('|').at(-1)
  return (userId && Object.hasOwn(nombres, userId) ? nombres[userId].trim() : '') || 'una persona sin identificar'
}
