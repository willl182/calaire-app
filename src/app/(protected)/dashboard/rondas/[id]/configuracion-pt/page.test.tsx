// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import ConfiguracionPTPage from './page'

vi.mock('next/navigation', () => ({ usePathname: () => '/dashboard/rondas/round/configuracion-pt' }))
vi.mock('@/server/auth', () => ({
  requireAuth: async () => ({ user: { id: 'admin' } }),
  isAdmin: () => true,
}))
vi.mock('@/server/rondas', () => ({
  getRonda: async () => ({ id: 'round', codigo: 'R1', nombre: 'Prueba', estado: 'activa' }),
  listPTItems: async () => [],
  listParticipantesPT: async () => [{
    id: 'participante', ronda_id: 'round', email: 'lab@x', participant_code: 'LAB', replicate_code: 2,
  }],
}))
vi.mock('./actions', () => ({
  createPTItemsBulkAction: vi.fn(),
  deletePTItemAction: vi.fn(),
  updateParticipantePTAction: vi.fn(),
  updatePTItemAction: vi.fn(),
}))

afterEach(cleanup)

test('Código y Réplica tienen una altura mínima de 44 px independiente del tamaño de fuente raíz', async () => {
  render(await ConfiguracionPTPage({ params: Promise.resolve({ id: 'round' }) }))

  for (const name of ['Código', 'Réplica']) {
    expect(screen.getByRole('textbox', { name }).classList.contains('min-h-[44px]')).toBe(true)
  }
})
