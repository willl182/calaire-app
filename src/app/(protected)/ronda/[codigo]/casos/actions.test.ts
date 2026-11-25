import { beforeEach, describe, expect, test, vi } from 'vitest'

// F4 (#8): el caso se valida antes de subir a Drive; la carpeta usa `caso.codigo`;
// si el registro falla, el archivo se retira.

const m = vi.hoisted(() => ({
  caso: null as null | { admin: boolean; caso: { rondaId: string; estado: string; codigo: string } },
  subirArchivoServidor: vi.fn<(args: { destino: { ruta?: readonly string[] } }) => Promise<{ archivoId: string }>>(async () => ({ archivoId: 'arch-1' })),
  retirar: vi.fn<(id: string) => Promise<undefined>>(async () => undefined),
  addPtCaseDocument: vi.fn<(args: unknown) => Promise<string>>(async () => 'version-1'),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('@/server/files', () => ({ subirArchivoServidor: m.subirArchivoServidor, retirar: m.retirar }))
vi.mock('@/server/rondas', () => ({
  getRondaByCodigo: vi.fn(async () => ({ id: 'ronda-1', codigo: 'R-01' })),
  getRondaParticipantePT: vi.fn(async () => ({ id: 'rp-1' })),
  getPtCase: vi.fn(async () => {
    if (!m.caso) throw new Error('No tiene acceso a este caso.')
    return m.caso
  }),
  addPtCaseDocument: m.addPtCaseDocument,
  addPtCaseMessage: vi.fn(),
  createPtCase: vi.fn(),
  submitPtCase: vi.fn(),
}))

const { uploadCaseDocumentAction } = await import('./actions')

function datos(nombre = 'plan.pdf', tipo = 'application/pdf') {
  const f = new FormData()
  f.set('categoria', 'plan_accion')
  f.set('archivo', new File([new Uint8Array([1, 2, 3])], nombre, { type: tipo }))
  return f
}

beforeEach(() => {
  m.caso = { admin: false, caso: { rondaId: 'ronda-1', estado: 'abierto', codigo: 'CASO-2026-007' } }
  m.subirArchivoServidor.mockClear()
  m.retirar.mockClear()
  m.addPtCaseDocument.mockReset()
  m.addPtCaseDocument.mockResolvedValue('version-1')
})

describe('uploadCaseDocumentAction', () => {
  test('caso ajeno o inexistente: no toca Drive', async () => {
    m.caso = null
    await expect(uploadCaseDocumentAction('R-01', 'carpeta-basura', datos())).rejects.toThrow(/acceso/)
    expect(m.subirArchivoServidor).not.toHaveBeenCalled()
  })

  test('caso de otra ronda o cerrado: no toca Drive', async () => {
    m.caso = { admin: false, caso: { rondaId: 'otra', estado: 'abierto', codigo: 'X' } }
    await expect(uploadCaseDocumentAction('R-01', 'c1', datos())).rejects.toThrow(/acceso/)
    m.caso = { admin: false, caso: { rondaId: 'ronda-1', estado: 'cerrado', codigo: 'X' } }
    await expect(uploadCaseDocumentAction('R-01', 'c1', datos())).rejects.toThrow(/no admite documentos/)
    expect(m.subirArchivoServidor).not.toHaveBeenCalled()
  })

  test('caso válido: carpeta con el código del caso, no con el id recibido', async () => {
    await uploadCaseDocumentAction('R-01', 'id-del-cliente', datos())
    expect(m.subirArchivoServidor.mock.calls[0][0].destino.ruta).toEqual(['Rondas', 'R-01', 'Casos', 'CASO-2026-007'])
    expect(m.retirar).not.toHaveBeenCalled()
  })

  test('si el registro falla, retira el archivo subido', async () => {
    m.addPtCaseDocument.mockRejectedValue(new Error('El archivo no pertenece a este caso.'))
    await expect(uploadCaseDocumentAction('R-01', 'c1', datos())).rejects.toThrow(/no pertenece/)
    expect(m.retirar).toHaveBeenCalledWith('arch-1')
  })
})
