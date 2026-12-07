import { beforeEach, describe, expect, test, vi } from 'vitest'

// H2 (punto 1): uploadPtReportAction retira el archivo sin vincular si falla la validación o el registro.
vi.mock('server-only', () => ({}))
const m = vi.hoisted(() => ({
  infoArchivoSubido: vi.fn<(id: string) => Promise<{ archivoId: string; nombre: string; mimeType: string; tamano: number }>>(
    async (id) => ({ archivoId: id, nombre: 'informe.pdf', mimeType: 'application/pdf', tamano: 50 }),
  ),
  registrarPtGeneralReport: vi.fn<(rondaId: string, archivo: unknown) => Promise<null>>(async () => null),
  retirar: vi.fn<(id: string, opciones?: { soloSinVincular?: boolean }) => Promise<undefined>>(async () => undefined),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/server/auth', () => ({ requireAuth: vi.fn(async () => ({ user: { id: 'admin-1' } })), isAdmin: () => true }))
vi.mock('@/server/archivos-rutas', () => ({ rutaDeRonda: vi.fn(async () => ['Rondas', 'R-1', 'Resultados PT']) }))
vi.mock('@/server/files', () => ({
  iniciarSubidaSegura: vi.fn(),
  infoArchivoSubido: m.infoArchivoSubido,
  retirar: m.retirar,
}))
vi.mock('@/server/rondas', () => ({
  importPtScoreDraft: vi.fn(),
  previewPtScoreImport: vi.fn(),
  publishPtResults: vi.fn(),
  registrarPtGeneralReport: m.registrarPtGeneralReport,
}))
vi.mock('@/server/rondas/pt-scores-csv', () => ({ parsePtScoresCsv: vi.fn() }))

const { importPtScoresAction, uploadPtReportAction } = await import('./actions')

async function destino(accion: Promise<unknown>) {
  const error = await accion.then(() => null, (e: unknown) => e)
  const digest = (error as { digest?: string } | null)?.digest ?? ''
  expect(digest.startsWith('NEXT_REDIRECT')).toBe(true)
  return decodeURIComponent(digest.split(';')[2] ?? '')
}

function datos(archivoId = 'archivoPt1234567') {
  const f = new FormData()
  f.set('ronda_id', 'ronda1')
  f.set('archivo_id', archivoId)
  return f
}

beforeEach(() => {
  m.infoArchivoSubido.mockReset()
  m.infoArchivoSubido.mockImplementation(async (id) => ({ archivoId: id, nombre: 'informe.pdf', mimeType: 'application/pdf', tamano: 50 }))
  m.registrarPtGeneralReport.mockReset()
  m.registrarPtGeneralReport.mockResolvedValue(null)
  m.retirar.mockReset()
  m.retirar.mockResolvedValue(undefined)
})

describe('uploadPtReportAction', () => {
  test('éxito: redirige con success sin retirar el informe', async () => {
    const url = await destino(uploadPtReportAction(datos()))
    expect(url).toContain('success=')
    expect(m.retirar).not.toHaveBeenCalled()
  })

  test('fallo al registrar el informe: retira el archivo sin vincular', async () => {
    m.registrarPtGeneralReport.mockRejectedValue(Object.assign(new Error('[Request ID: abc] Server Error'), {
      data: { codigo: 409, mensaje: 'Primero importe un borrador no publicado.' },
    }))
    const url = await destino(uploadPtReportAction(datos()))
    expect(url).toContain('error=Primero importe un borrador no publicado.')
    expect(m.retirar).toHaveBeenCalledWith('archivoPt1234567', { soloSinVincular: true })
  })

  test('archivo no PDF: retira el archivo sin vincular antes de redirigir con error', async () => {
    m.infoArchivoSubido.mockResolvedValue({ archivoId: 'archivoCsv123456', nombre: 'a.csv', mimeType: 'text/csv', tamano: 10 })
    const url = await destino(uploadPtReportAction(datos('archivoCsv123456')))
    expect(url).toContain('error=')
    expect(m.retirar).toHaveBeenCalledWith('archivoCsv123456', { soloSinVincular: true })
  })
})

test('importar puntajes de un CSV UTF-16 indica que debe guardarse como UTF-8', async () => {
  const datosCsv = datos()
  datosCsv.set('csv', new File([new Uint8Array([0xff, 0xfe, 0x61, 0x00])], 'puntajes.csv', { type: 'text/csv' }))
  const url = await destino(importPtScoresAction(datosCsv))
  expect(url).toContain('Guarde el archivo como UTF-8')
})
