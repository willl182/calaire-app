import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const mocks = vi.hoisted(() => ({
  requireAdminAuth: vi.fn(async () => ({ user: { id: 'admin1' } })),
  getParticipanteRondaResumen: vi.fn(),
  getRonda: vi.fn(),
  iniciarSubidaSegura: vi.fn(),
  adminReplaceAcompanantes: vi.fn(),
}))

vi.mock('@/server/auth', () => ({ requireAdminAuth: mocks.requireAdminAuth }))
vi.mock('@/server/files', () => ({ iniciarSubidaSegura: mocks.iniciarSubidaSegura }))
vi.mock('@/server/rondas', () => ({
  getParticipanteRondaResumen: mocks.getParticipanteRondaResumen,
  getRonda: mocks.getRonda,
}))
vi.mock('@/server/rondas/fichas', () => ({
  adminReplaceAcompanantes: mocks.adminReplaceAcompanantes,
  adminReplaceAnalizadores: vi.fn(),
  adminReplaceInstrumentos: vi.fn(),
  adminUpsertFichaScalars: vi.fn(),
  FICHA_SCALAR_ALLOWLIST: [],
}))

const { adminGuardarListasAction, adminIniciarSubidaArlAction } = await import('./actions')

const meta = { nombre: 'arl.pdf', mimeType: 'application/pdf', tamano: 1024 }

beforeEach(() => {
  mocks.requireAdminAuth.mockClear()
  mocks.getParticipanteRondaResumen.mockReset()
  mocks.getRonda.mockReset()
  mocks.iniciarSubidaSegura.mockReset()
})

describe('adminIniciarSubidaArlAction', () => {
  test.each(['borrador', 'cierre_documental', 'cerrada'])(
    'rechaza ronda en estado %s antes de crear subida en Drive (misma regla que adminReplaceAcompanantes)',
    async (estado) => {
      mocks.getParticipanteRondaResumen.mockResolvedValue({ ronda_id: 'ronda1' })
      mocks.getRonda.mockResolvedValue({ id: 'ronda1', codigo: 'R-2026-01', estado })

      const r = await adminIniciarSubidaArlAction('rp1', meta)
      expect(r).toEqual({ error: 'La ronda no está activa y no admite edición' })
      expect(mocks.iniciarSubidaSegura).not.toHaveBeenCalled()
    },
  )

  test('rechaza si la ronda no existe sin iniciar subida', async () => {
    mocks.getParticipanteRondaResumen.mockResolvedValue({ ronda_id: 'ronda-inexistente' })
    mocks.getRonda.mockResolvedValue(null)

    const r = await adminIniciarSubidaArlAction('rp1', meta)
    expect(r).toEqual({ error: 'Ronda no encontrada' })
    expect(mocks.iniciarSubidaSegura).not.toHaveBeenCalled()
  })

  test('con ronda activa inicia la subida con destino del participante', async () => {
    mocks.getParticipanteRondaResumen.mockResolvedValue({ ronda_id: 'ronda1' })
    mocks.getRonda.mockResolvedValue({ id: 'ronda1', codigo: 'R-2026-01', estado: 'activa' })
    mocks.iniciarSubidaSegura.mockResolvedValue({ uploadId: 'arch123456789', tamanoTrozo: 4 * 1024 * 1024 })

    const r = await adminIniciarSubidaArlAction('rp1', meta)
    expect(r).toEqual({ uploadId: 'arch123456789', tamanoTrozo: 4 * 1024 * 1024 })
    expect(mocks.iniciarSubidaSegura).toHaveBeenCalledWith(
      expect.objectContaining({
        ...meta,
        tiposPermitidos: ['application/pdf'],
        destino: expect.objectContaining({
          visibilidad: 'participante',
          rondaId: 'ronda1',
          rondaParticipanteId: 'rp1',
          ruta: ['Rondas', 'R-2026-01', 'Fichas', 'Seguridad social y ARL'],
        }),
      }),
    )
  })
})

test('el editor admin recibe el detalle ARL si Convex lo envía en data', async () => {
  const mensaje = 'El PDF de seguridad social y ARL no está disponible.'
  mocks.adminReplaceAcompanantes.mockRejectedValueOnce(Object.assign(new Error('[Request ID: abc] Server Error'), {
    data: { codigo: 404, mensaje },
  }))
  await expect(adminGuardarListasAction('ficha1', [], [], [])).resolves.toEqual({ ok: false, error: mensaje })
  mocks.adminReplaceAcompanantes.mockRejectedValueOnce(new Error('[Request ID: abc] Server Error'))
  await expect(adminGuardarListasAction('ficha1', [], [], [])).resolves.toEqual({ ok: false, error: 'No fue posible guardar las listas.' })
})

test('preparar ARL devuelve un error legible cuando falla la consulta de la ronda', async () => {
  mocks.getParticipanteRondaResumen.mockResolvedValue({ ronda_id: 'ronda1' })
  mocks.getRonda.mockRejectedValueOnce(new Error('[Request ID: abc] Server Error'))
  await expect(adminIniciarSubidaArlAction('rp1', meta)).resolves.toEqual({ ok: false, error: 'No fue posible preparar la subida del soporte ARL.' })
  expect(mocks.iniciarSubidaSegura).not.toHaveBeenCalled()
})
