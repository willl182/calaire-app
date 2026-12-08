import { beforeEach, describe, expect, test, vi } from 'vitest'

// F4 (#7 y punto 2) + H2 (punto 1): las versiones oficiales aceptan Markdown y texto plano
// y retiran el archivo huérfano si falla el registro.

type Inicio = { mimeType: string; tiposPermitidos?: readonly string[] }
const m = vi.hoisted(() => ({
  iniciar: vi.fn<(args: Inicio) => Promise<{ uploadId: string; tamanoTrozo: number }>>(async () => ({ uploadId: 'up', tamanoTrozo: 4 })),
  info: vi.fn<(id: string) => Promise<{ archivoId: string; nombre: string; mimeType: string; tamano: number }>>(async (id) => ({ archivoId: id, nombre: 'P-PSEA-01.md', mimeType: 'text/markdown', tamano: 15 })),
  registrar: vi.fn<(a: unknown) => Promise<string>>(async () => 'v1'),
  retirar: vi.fn<(id: string, opciones?: { soloSinVincular?: boolean }) => Promise<undefined>>(async () => undefined),
  upsert: vi.fn<(a: { familia: string; estado: string; codigo: string }) => Promise<string>>(async () => 'doc1'),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), redirect: vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`) }) }))
vi.mock('@/server/auth', () => ({ requireAuth: vi.fn(async () => ({})), canEditSgcMaestro: () => true }))
vi.mock('@/server/archivos-rutas', () => ({ rutaTransversal: (...s: string[]) => ['Transversal', ...s] }))
vi.mock('@/server/files', () => ({ iniciarSubidaSegura: m.iniciar, infoArchivoSubido: m.info, retirar: m.retirar }))
vi.mock('@/server/sgc', () => ({ registrarVersionOficial: m.registrar, upsertDocumentoMaestro: m.upsert }))

const { guardarDocumentoMaestroAction, iniciarSubidaVersionOficialAction, registrarVersionOficialAction } = await import('./actions')

beforeEach(() => {
  m.registrar.mockReset()
  m.registrar.mockResolvedValue('v1')
  m.retirar.mockReset()
  m.retirar.mockResolvedValue(undefined)
})

describe('versión oficial SGC', () => {
  test('.md sin tipo del navegador se inicia como text/markdown con la lista de tipos SGC', async () => {
    await iniciarSubidaVersionOficialAction({ nombre: 'P-PSEA-01.md', mimeType: '', tamano: 15 })
    const args = m.iniciar.mock.calls[0][0]
    expect(args.mimeType).toBe('text/markdown')
    expect(args.tiposPermitidos).toEqual(expect.arrayContaining(['text/markdown', 'text/plain']))
  })

  test('el registro usa nombre, tipo y tamaño del archivo en Convex y no retira en éxito', async () => {
    const f = new FormData()
    f.set('documento_id', 'doc-1')
    f.set('estado', 'vigente')
    f.set('archivo_id', 'archivo1234567890')
    await expect(registrarVersionOficialAction(f)).rejects.toThrow(/REDIRECT .*success/)
    expect(m.registrar).toHaveBeenCalledWith(expect.objectContaining({ archivoId: 'archivo1234567890', fileName: 'P-PSEA-01.md', contentType: 'text/markdown', size: 15 }))
    expect(m.retirar).not.toHaveBeenCalled()
  })

  test('fallo al registrar versión oficial: retira el archivo huérfano sin vincular', async () => {
    m.registrar.mockRejectedValue(Object.assign(new Error('[Request ID: abc] Server Error'), {
      data: { codigo: 404, mensaje: 'Documento no encontrado.' },
    }))
    const f = new FormData()
    f.set('documento_id', 'doc-1')
    f.set('estado', 'vigente')
    f.set('archivo_id', 'archivo1234567890')
    await expect(registrarVersionOficialAction(f)).rejects.toThrow(/REDIRECT .*error=Documento/)
    expect(m.retirar).toHaveBeenCalledWith('archivo1234567890', { soloSinVincular: true })
  })
})

describe('alta simplificada de documento maestro', () => {
  test.each([
    ['F-PSEA-19', 'F'],
    ['P-PSEA-01', 'P'],
    ['I-PSEA-02', 'I'],
    ['DG-01', 'DG'],
    ['MANUAL-X', 'OTRO'],
  ])('sin familia en el formulario, %s se clasifica como %s', async (codigo, familia) => {
    m.upsert.mockClear()
    const fd = new FormData()
    fd.set('codigo', codigo)
    fd.set('nombre', 'Documento')
    fd.set('estado', 'vigente')
    await expect(guardarDocumentoMaestroAction(fd)).rejects.toThrow('REDIRECT /dashboard/sgc/documentos/doc1?success=')
    expect(m.upsert).toHaveBeenCalledWith(expect.objectContaining({ codigo, familia, estado: 'vigente' }))
  })

  test('una familia explícita se respeta aunque el prefijo diga otra cosa', async () => {
    m.upsert.mockClear()
    const fd = new FormData()
    fd.set('codigo', 'F-PSEA-19')
    fd.set('nombre', 'Documento')
    fd.set('familia', 'OTRO')
    await expect(guardarDocumentoMaestroAction(fd)).rejects.toThrow('REDIRECT')
    expect(m.upsert).toHaveBeenCalledWith(expect.objectContaining({ familia: 'OTRO' }))
  })
})
