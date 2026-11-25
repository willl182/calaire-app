import { expect, test, vi } from 'vitest'
import { getNombresUsuarios, nombreUsuarioVisible } from './textos'

vi.mock('@/server/auth/workos', () => ({
  listWorkOSUsersCached: vi.fn().mockRejectedValue(new Error('WorkOS indisponible')),
}))

test('resuelve el identificador simple y el tokenIdentifier a un nombre', () => {
  const nombres = { user_123: 'Ana Pérez' }
  expect(nombreUsuarioVisible(nombres, 'user_123')).toBe('Ana Pérez')
  expect(nombreUsuarioVisible(nombres, 'https://api.workos.com/user_management/client_123|user_123')).toBe('Ana Pérez')
})

test('si WorkOS falla, el texto de publicación omite el identificador', async () => {
  expect(nombreUsuarioVisible(await getNombresUsuarios(), 'user_123')).toBe('una persona sin identificar')
})
