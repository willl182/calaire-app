import { describe, expect, test, vi } from 'vitest'

// F4 (#7 y punto 2): las versiones oficiales aceptan Markdown y texto plano (tipo
// deducido por extensión) y se registran con los metadatos de Convex.

type Inicio = { mimeType: string; tiposPermitidos?: readonly string[] }
const m = vi.hoisted(() => ({
  iniciar: vi.fn<(args: Inicio) => Promise<{ uploadId: string; tamanoTrozo: number }>>(async () => ({ uploadId: 'up', tamanoTrozo: 4 })),
  info: vi.fn<(id: string) => Promise<{ archivoId: string; nombre: string; mimeType: string; tamano: number }>>(async (id) => ({ archivoId: id, nombre: 'P-PSEA-01.md', mimeType: 'text/markdown', tamano: 15 })),
  registrar: vi.fn<(a: unknown) => Promise<string>>(async () => 'v1'),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`) }) }))
vi.mock('@/server/auth', () => ({ requireAuth: vi.fn(async () => ({})), canEditSgcMaestro: () => true }))
vi.mock('@/server/archivos-rutas', () => ({ rutaTransversal: (...s: string[]) => ['Transversal', ...s] }))
vi.mock('@/server/files', () => ({ iniciarSubidaSegura: m.iniciar, infoArchivoSubido: m.info }))
vi.mock('@/server/sgc', () => ({ registrarVersionOficial: m.registrar }))

const { iniciarSubidaVersionOficialAction, registrarVersionOficialAction } = await import('./actions')

describe('versión oficial SGC', () => {
  test('.md sin tipo del navegador se inicia como text/markdown con la lista de tipos SGC', async () => {
    await iniciarSubidaVersionOficialAction({ nombre: 'P-PSEA-01.md', mimeType: '', tamano: 15 })
    const args = m.iniciar.mock.calls[0][0]
    expect(args.mimeType).toBe('text/markdown')
    expect(args.tiposPermitidos).toEqual(expect.arrayContaining(['text/markdown', 'text/plain']))
  })

  test('el registro usa nombre, tipo y tamaño del archivo en Convex', async () => {
    const f = new FormData()
    f.set('documento_id', 'doc-1')
    f.set('estado', 'vigente')
    f.set('archivo_id', 'archivo1234567890')
    await expect(registrarVersionOficialAction(f)).rejects.toThrow(/REDIRECT .*success/)
    expect(m.registrar).toHaveBeenCalledWith(expect.objectContaining({ archivoId: 'archivo1234567890', fileName: 'P-PSEA-01.md', contentType: 'text/markdown', size: 15 }))
  })
})
