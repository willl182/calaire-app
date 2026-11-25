import { describe, expect, test, vi } from 'vitest'

// F4 (#7): las versiones oficiales aceptan Markdown y texto plano (tipo deducido por extensión).

const m = vi.hoisted(() => ({ subir: vi.fn<(args: { mimeType: string; tiposPermitidos?: readonly string[] }) => Promise<{ archivoId: string }>>(async () => ({ archivoId: 'arch-1' })), registrar: vi.fn<(args: unknown) => Promise<string>>(async () => 'v1') }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`) }) }))
vi.mock('@/server/auth', () => ({ requireAuth: vi.fn(async () => ({})), canEditSgcMaestro: () => true }))
vi.mock('@/server/archivos-rutas', () => ({ rutaTransversal: (...s: string[]) => ['Transversal', ...s] }))
vi.mock('@/server/files', () => ({ subirArchivoServidor: m.subir }))
vi.mock('@/server/sgc', () => ({ registrarVersionOficial: m.registrar }))

const { registrarVersionOficialAction } = await import('./actions')

describe('registrarVersionOficialAction', () => {
  test('.md sin tipo del navegador se sube como text/markdown con la lista de tipos SGC', async () => {
    const f = new FormData()
    f.set('documento_id', 'doc-1')
    f.set('estado', 'vigente')
    f.set('archivo', new File(['# Procedimiento'], 'P-PSEA-01.md', { type: '' }))
    await expect(registrarVersionOficialAction(f)).rejects.toThrow(/REDIRECT .*success/)
    const args = m.subir.mock.calls[0][0]
    expect(args.mimeType).toBe('text/markdown')
    expect(args.tiposPermitidos).toEqual(expect.arrayContaining(['text/markdown', 'text/plain']))
    expect(m.registrar).toHaveBeenCalledWith(expect.objectContaining({ contentType: 'text/markdown' }))
  })
})
