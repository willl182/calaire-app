// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import { resumirPanel } from '@/lib/rondas/estado-visible'
import type { ParticipanteGlobal } from '@/server/rondas'
import { CuposPendientesView } from './ParticipantesPanel'

afterEach(cleanup)

test('el aviso de varias rondas lleva a los cupos pendientes de un laboratorio con enlace', () => {
  const ids = ['ronda-1', 'ronda-2']
  const activas = ids.map((id) => ({
    ronda: { id, estado: 'activa' as const },
    metricas: {
      cupos_totales: 1, cupos_reclamados: 0, fichas_enviadas: 0, fichas_pendientes: 0,
      envios_finales: 0, envios_esperados: 0, pt_configurado: true,
    },
  }))
  const resumen = resumirPanel(activas.map(({ ronda }) => ronda), activas)
  const aviso = resumen.avisos.find(({ id }) => id === 'cupos-sin-reclamar')
  expect(aviso).toMatchObject({ cantidad: 2, href: '/dashboard/participantes?filtro=enlace_pendiente' })

  const cupo: ParticipanteGlobal['rondas'][number] = {
    id: 'ronda-1', nombre: 'Ronda uno', codigo: 'R1', estado: 'activa',
    envios_count: 0, participant_profile: 'member', ronda_participante_id: 'cupo-1',
    ficha_estado: 'no_iniciada', nit_laboratorio: null, correo_laboratorio: null, estado_enlace: 'pendiente',
  }
  render(<CuposPendientesView participantes={[{
    workos_user_id: 'user-lab', email: 'cuenta@example.test', nit: '123', nit_laboratorio: '123',
    correo_laboratorio: 'lab@example.test', ficha_estado: 'enviado', total_envios: 1,
    rondas: [
      cupo,
      { ...cupo, id: 'ronda-2', nombre: 'Ronda dos', codigo: 'R2', ronda_participante_id: 'cupo-2' },
      { ...cupo, nombre: 'Cupo reclamado', ronda_participante_id: 'cupo-3', estado_enlace: 'reclamado' },
      { ...cupo, nombre: 'Ronda cerrada', ronda_participante_id: 'cupo-4', estado: 'cerrada' },
    ],
  }]} />)

  expect(screen.getAllByText('lab@example.test')).toHaveLength(2)
  expect(screen.getByRole('link', { name: 'R1 · Ronda uno' }).getAttribute('href')).toBe('/dashboard/rondas/ronda-1/participantes?filtro=enlace_pendiente')
  expect(screen.getByRole('link', { name: 'R2 · Ronda dos' }).getAttribute('href')).toBe('/dashboard/rondas/ronda-2/participantes?filtro=enlace_pendiente')
  expect(screen.queryByText(/Cupo reclamado|Ronda cerrada/)).toBeNull()
})
