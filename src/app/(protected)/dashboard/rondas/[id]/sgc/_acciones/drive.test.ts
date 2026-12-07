import { ConvexError } from 'convex/values'
import { beforeEach, describe, expect, test, vi } from 'vitest'

// H2 (punto 1): retiro automático de archivos sin vincular en subirDriveDefinitivoAction y registrarDefinitivoF20Action.
vi.mock('server-only', () => ({}))
const m = vi.hoisted(() => ({
  upsertDriveRecurso: vi.fn<(args: unknown) => Promise<string>>(async () => 'rec-1'),
  retirar: vi.fn<(id: string, opciones?: { soloSinVincular?: boolean }) => Promise<undefined>>(async () => undefined),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/server/auth', () => ({ requireAuth: vi.fn(async () => ({ user: { id: 'u1' } })), isAdmin: () => true }))
vi.mock('@/server/archivos-rutas', () => ({ rutaDeRonda: vi.fn(async () => ['Rondas', 'R-1', 'SGC']) }))
vi.mock('@/server/sgc/drive-google', () => ({ automatizarDriveRondaSgc: vi.fn() }))
vi.mock('@/server/files', () => ({
  iniciarSubidaSegura: vi.fn(),
  infoArchivoSubido: vi.fn(async (id: string) => ({ archivoId: id, nombre: 'def.pdf', mimeType: 'application/pdf', tamano: 12 })),
  retirar: m.retirar,
}))
vi.mock('@/server/sgc', () => ({
  actualizarEstadoDriveRecurso: vi.fn(),
  actualizarVisibilidadDriveRecurso: vi.fn(),
  inicializarDriveRonda: vi.fn(),
  marcarDriveRecursoUsado: vi.fn(),
  reemplazarDriveRecurso: vi.fn(),
  retirarDriveRecurso: vi.fn(),
  upsertDriveRecurso: m.upsertDriveRecurso,
}))

const { subirDriveDefinitivoAction, registrarDefinitivoF20Action } = await import('./drive')

async function destino(accion: Promise<unknown>) {
  const error = await accion.then(() => null, (e: unknown) => e)
  const digest = (error as { digest?: string } | null)?.digest ?? ''
  expect(digest.startsWith('NEXT_REDIRECT')).toBe(true)
  return decodeURIComponent(digest.split(';')[2] ?? '')
}

function datosDefinitivo() {
  const f = new FormData()
  f.set('ronda_id', 'ronda1')
  f.set('recurso_id', 'rec-1')
  f.set('codigo', 'I-PSEA-02')
  f.set('nombre', 'Instructivo')
  f.set('tipo', 'archivo')
  f.set('archivo_id', 'archivoDef123456')
  return f
}

beforeEach(() => {
  m.upsertDriveRecurso.mockReset()
  m.upsertDriveRecurso.mockResolvedValue('rec-1')
  m.retirar.mockReset()
  m.retirar.mockResolvedValue(undefined)
})

describe('subirDriveDefinitivoAction y registrarDefinitivoF20Action', () => {
  test('subirDriveDefinitivoAction éxito: redirige sin retirar el archivo', async () => {
    const url = await destino(subirDriveDefinitivoAction(datosDefinitivo()))
    expect(url).toContain('success=')
    expect(m.retirar).not.toHaveBeenCalled()
  })

  test('subirDriveDefinitivoAction fallo: retira el archivo sin vincular y redirige con error', async () => {
    m.upsertDriveRecurso.mockRejectedValue(new Error('Ya existe un recurso con ese código.'))
    const url = await destino(subirDriveDefinitivoAction(datosDefinitivo()))
    expect(url).toContain('error=')
    expect(m.retirar).toHaveBeenCalledWith('archivoDef123456', { soloSinVincular: true })
  })

  test('registrarDefinitivoF20Action fallo: retira el archivo sin vincular y devuelve el motivo', async () => {
    const error = new ConvexError({ codigo: 410, mensaje: 'La subida caducó; vuelva a subir el archivo.' })
    error.message = '[Request ID: abc] Server Error'
    m.upsertDriveRecurso.mockRejectedValue(error)
    await expect(
      registrarDefinitivoF20Action({
        rondaId: 'ronda1',
        recursoId: 'rec-f20',
        codigo: 'F-PSEA-20',
        nombre: 'Rotulado',
        tipo: 'archivo',
        archivoId: 'archivoF20123456',
        fileName: 'rotulado.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size: 100,
      }),
    ).resolves.toEqual({ ok: false, error: 'La subida caducó; vuelva a subir el archivo.' })
    expect(m.retirar).toHaveBeenCalledWith('archivoF20123456', { soloSinVincular: true })
  })

  test('registrarDefinitivoF20Action con código inválido: retira el archivo sin vincular', async () => {
    await expect(
      registrarDefinitivoF20Action({
        rondaId: 'ronda1',
        recursoId: 'rec-otro',
        codigo: 'F-PSEA-99',
        nombre: 'Otro',
        tipo: 'archivo',
        archivoId: 'archivoMal123456',
        fileName: 'x.pdf',
        contentType: 'application/pdf',
        size: 10,
      }),
    ).resolves.toMatchObject({ ok: false, error: expect.stringMatching(/solo para F-PSEA-20/) })
    expect(m.retirar).toHaveBeenCalledWith('archivoMal123456', { soloSinVincular: true })
  })
})
