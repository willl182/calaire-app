// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import FormularioRonda from './FormularioRonda'
import { useFormularioPT } from './useFormularioPT'

vi.mock('./actions', () => ({
  enviarInformeFinalAction: vi.fn(),
  guardarEnvioAction: vi.fn(),
}))
vi.mock('@/app/(protected)/dashboard/rondas/[id]/participantes/[pid]/datos/actions', () => ({
  adminGuardarResultadosCsvAction: vi.fn(),
}))
vi.mock('./useFormularioPT', { spy: true })

afterEach(cleanup)

const props: ComponentProps<typeof FormularioRonda> = {
  ronda: {
    id: 'r1', codigo: 'R1', nombre: 'Ronda 1', estado: 'activa',
    created_at: '2026-11-25T12:00:00.000Z', contaminantes: [],
  },
  ptItems: [],
  sampleGroups: [],
  enviosIniciales: [],
  envioFinalizado: false,
  enviadoAt: null,
  participantCode: 'LAB',
  replicateCode: 2,
  participanteEmail: 'lab@example.com',
  adminTarget: { rondaParticipanteId: 'participante', backHref: '/dashboard' },
}

test.each([
  { estado: 'error', tono: 'text-danger-strong' },
  { estado: 'saved', tono: 'text-success-strong' },
  { estado: 'idle', tono: 'text-success-strong' },
] as const)('el aviso de importación usa $tono en estado $estado', async ({ estado, tono }) => {
  const real = await vi.importActual<typeof import('./useFormularioPT')>('./useFormularioPT')
  const aviso = 'Resultado de la operación CSV'
  const mock = vi.mocked(useFormularioPT)
  mock.mockImplementation((args) => ({
    ...real.useFormularioPT(args),
    importStatus: estado,
    importMessage: aviso,
  }))

  try {
    render(<FormularioRonda {...props} />)
    expect(screen.getByText(aviso, { selector: 'div' }).classList.contains(tono)).toBe(true)
  } finally {
    mock.mockRestore()
  }
})
