// @vitest-environment happy-dom
import { ConvexError } from 'convex/values'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { FichaCompleta } from '@/server/rondas/fichas'
import FormularioRegistro from './FormularioRegistro'

const mocks = vi.hoisted(() => ({
  replaceAcompanantes: vi.fn(),
  replaceAnalizadores: vi.fn(),
  replaceInstrumentos: vi.fn(),
}))

vi.mock('@workos-inc/authkit-nextjs', () => ({ signOut: vi.fn() }))
vi.mock('@/components/LogoUnal', () => ({ LogoUnal: () => null }))
vi.mock('@/app/_acciones/archivos', () => ({ descartarArchivoSubidoAction: vi.fn() }))
vi.mock('@/server/auth', () => ({ requireAuth: async () => ({ user: { id: 'owner' } }), isAdmin: () => false }))
vi.mock('@/server/rondas', () => ({
  getRondaByCodigo: async () => ({ id: 'ronda', codigo: 'R-ARL', estado: 'activa' }),
  isInvitado: async () => true,
  getRondaParticipantePT: async () => ({ id: 'participante' }),
}))
vi.mock('@/server/rondas/fichas', () => ({
  ...mocks,
  getOrCreateFicha: async () => ({ id: 'ficha' }),
}))
vi.mock('@/server/files', () => ({ iniciarSubidaSegura: vi.fn() }))

afterEach(cleanup)

test('una subida ARL caducada muestra el mensaje, deja guardar y libera solo ese selector', async () => {
  const mensaje = 'La subida caducó; vuelva a subir el archivo.'
  const error = new ConvexError({ codigo: 410, mensaje, archivoId: 'archivo-caducado' })
  error.message = '[Request ID: abc] Server Error'
  mocks.replaceAcompanantes.mockRejectedValueOnce(error).mockResolvedValueOnce(undefined)
  const acomp = {
    ficha_id: 'ficha', sort_order: 0, nombre_completo: 'Acompañante', documento_identidad: '1',
    rol: 'Técnica', telefono: null, correo: null, seguridad_social_arl_storage_id: null,
    seguridad_social_arl_content_type: 'application/pdf', seguridad_social_arl_size: 10,
  }
  const ficha: FichaCompleta = {
    id: 'ficha', ronda_participante_id: 'participante', estado: 'borrador',
    nit_laboratorio: null, correo_laboratorio: null, nombre_laboratorio: null, nombre_responsable: null,
    cargo: null, ciudad: null, departamento: null, telefono: null, transporte: null,
    dia_llegada: null, hora_llegada: null, estacionamiento: false, observaciones: null,
    justificacion_cambio_equipo: null, dec_datos_correctos: false, dec_acepta_condiciones: false,
    dec_compromisos: false, dec_procedimientos_calaire: false, dec_firma_autorizada: false,
    nombre_firma: null, created_at: '', updated_at: '',
    analizadores: [], instrumentos: [],
    acompanantes: [{
      ...acomp, id: 'a1', seguridad_social_arl_archivo_id: 'archivo-caducado',
      seguridad_social_arl_file_name: 'caducado.pdf', seguridad_social_arl_url: '/api/archivos/archivo-caducado',
    }, {
      ...acomp, id: 'a2', sort_order: 1, seguridad_social_arl_archivo_id: 'archivo-vigente',
      seguridad_social_arl_file_name: 'vigente.pdf', seguridad_social_arl_url: '/api/archivos/archivo-vigente',
    }],
  }
  render(<FormularioRegistro codigoRonda="R-ARL" rondaCodigo="R-ARL" rondaEstado="activa" participanteCodigo={null} participanteEmail="lab@test" ficha={ficha} soloLectura={false} />)

  expect(screen.getByRole('link', { name: 'caducado.pdf' })).toBeTruthy()
  const guardar = screen.getByRole('button', { name: 'Guardar datos temporalmente' }) as HTMLButtonElement
  fireEvent.click(guardar)
  expect((await screen.findByRole('alert')).textContent).toBe(mensaje)
  expect(guardar.disabled).toBe(false)
  expect(screen.queryByRole('link', { name: 'caducado.pdf' })).toBeNull()
  expect(screen.getByRole('link', { name: 'vigente.pdf' })).toBeTruthy()
  expect((screen.getByLabelText(/Elegir PDF:.*acompañante 1/) as HTMLInputElement).disabled).toBe(false)
  expect(mocks.replaceAnalizadores).not.toHaveBeenCalled()
  expect(mocks.replaceInstrumentos).not.toHaveBeenCalled()

  fireEvent.click(guardar)
  await waitFor(() => expect(mocks.replaceAcompanantes).toHaveBeenCalledTimes(2))
  expect(mocks.replaceAcompanantes).toHaveBeenLastCalledWith('ficha', [
    expect.objectContaining({ seguridad_social_arl_archivo_id: null }),
    expect.objectContaining({ seguridad_social_arl_archivo_id: 'archivo-vigente' }),
  ])
  expect(await screen.findByText(/Listas guardadas/)).toBeTruthy()
})
