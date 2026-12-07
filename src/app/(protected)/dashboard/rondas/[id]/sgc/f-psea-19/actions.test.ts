import { beforeEach, describe, expect, test, vi } from 'vitest'

// H2 (puntos 1 y 2): compensación en registrarPdfFirmadoF19Action y generarDocxF19Action.
vi.mock('server-only', () => ({}))
const m = vi.hoisted(() => ({
  getActaInicio: vi.fn(async () => ({ _id: 'acta-1', fecha: '2026-01-01', lugar: 'Bogotá', textoInicio: 't', firmantes: [], equipos: [] })),
  getPanelSgc: vi.fn(async () => ({ ronda: { codigo: 'R-19', nombre: 'Ronda 19' } })),
  registrarArchivoActaInicio: vi.fn<(args: unknown) => Promise<null>>(async () => null),
  subirArchivoServidor: vi.fn(async () => ({
    archivoId: 'docx-subido-1',
    url: '/api/archivos/docx-subido-1',
    nombre: 'F-PSEA-19_R-19.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    tamano: 4,
  })),
  retirar: vi.fn<(id: string, opciones?: { soloSinVincular?: boolean }) => Promise<undefined>>(async () => undefined),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/server/auth', () => ({ requireAuth: vi.fn(async () => ({ user: { id: 'u1' } })), canEditSgcMaestro: () => true }))
vi.mock('@/server/archivos-rutas', () => ({ rutaDeRonda: vi.fn(async () => ['Rondas', 'R-19', 'SGC', 'F-PSEA-19']) }))
vi.mock('@/server/sgc/exports', () => ({ crearActaInicioDocx: vi.fn(async () => new Uint8Array([1, 2, 3, 4])) }))
vi.mock('@/server/files', () => ({
  iniciarSubidaSegura: vi.fn(),
  subirArchivoServidor: m.subirArchivoServidor,
  retirar: m.retirar,
}))
vi.mock('@/server/sgc', () => ({
  getActaInicio: m.getActaInicio,
  getPanelSgc: m.getPanelSgc,
  registrarArchivoActaInicio: m.registrarArchivoActaInicio,
}))

const { registrarPdfFirmadoF19Action, generarDocxF19Action } = await import('./actions')

beforeEach(() => {
  m.registrarArchivoActaInicio.mockReset()
  m.registrarArchivoActaInicio.mockResolvedValue(null)
  m.retirar.mockReset()
  m.retirar.mockResolvedValue(undefined)
})

describe('F-PSEA-19 actions: compensación de archivos', () => {
  test('registrarPdfFirmadoF19Action: si falla el registro, retira el PDF sin vincular', async () => {
    m.registrarArchivoActaInicio.mockRejectedValue(new Error('Acta no encontrada.'))
    await expect(
      registrarPdfFirmadoF19Action('ronda1', {
        actaId: 'acta-1',
        archivoId: 'pdf-subido-1',
        fileName: 'acta.pdf',
        contentType: 'application/pdf',
        size: 100,
      }),
    ).resolves.toMatchObject({ ok: false, error: expect.stringMatching(/Acta no encontrada/) })
    expect(m.retirar).toHaveBeenCalledWith('pdf-subido-1', { soloSinVincular: true })
  })

  test('generarDocxF19Action: si falla registrarArchivoActaInicio tras subir el DOCX, retira el DOCX generado', async () => {
    m.registrarArchivoActaInicio.mockRejectedValue(Object.assign(new Error('[Request ID: abc] Server Error'), {
      data: { codigo: 400, mensaje: 'Complete exactamente dos organizadores antes de generar.' },
    }))
    await expect(generarDocxF19Action('ronda1')).resolves.toEqual({ ok: false, error: 'Complete exactamente dos organizadores antes de generar.' })
    expect(m.retirar).toHaveBeenCalledWith('docx-subido-1', { soloSinVincular: true })
  })

  test('generarDocxF19Action: en éxito no retira el DOCX', async () => {
    await generarDocxF19Action('ronda1')
    expect(m.retirar).not.toHaveBeenCalled()
  })
})

test('generar DOCX devuelve un respaldo cuando Convex envía un error opaco antes de subir', async () => {
  m.getActaInicio.mockRejectedValueOnce(new Error('[Request ID: abc] Server Error'))
  await expect(generarDocxF19Action('ronda1')).resolves.toEqual({ ok: false, error: 'No fue posible generar el DOCX del acta.' })
  expect(m.retirar).not.toHaveBeenCalled()
})
