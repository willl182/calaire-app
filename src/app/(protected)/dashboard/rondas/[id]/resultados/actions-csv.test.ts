import { beforeEach, describe, expect, test, vi } from 'vitest'
import nextConfig from '../../../../../../../next.config'
import { TAMANO_MAXIMO_CSV_PUNTAJES } from '@/lib/archivos'

vi.mock('server-only', () => ({}))

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((dest: string) => {
    throw Object.assign(new Error(`REDIRECT:${dest}`), { digest: `NEXT_REDIRECT;${dest}` })
  }),
  revalidatePath: vi.fn(),
  requireAuth: vi.fn(async () => ({ user: { id: 'u1' }, roles: ['admin'] })),
  isAdmin: vi.fn(() => true),
  parsePtScoresCsv: vi.fn(),
}))

vi.mock('next/navigation', () => ({ redirect: mocks.redirect }))
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }))
vi.mock('@/server/auth', () => ({ requireAuth: mocks.requireAuth, isAdmin: mocks.isAdmin }))
vi.mock('@/server/rondas', () => ({
  importPtScoreDraft: vi.fn(),
  previewPtScoreImport: vi.fn(),
  publishPtResults: vi.fn(),
  registrarPtGeneralReport: vi.fn(),
}))
vi.mock('@/server/archivos-rutas', () => ({ rutaDeRonda: vi.fn() }))
vi.mock('@/server/files', () => ({ iniciarSubidaSegura: vi.fn(), infoArchivoSubido: vi.fn() }))
vi.mock('@/server/rondas/pt-scores-csv', () => ({ parsePtScoresCsv: mocks.parsePtScoresCsv }))

const { importPtScoresAction } = await import('./actions')

beforeEach(() => {
  mocks.redirect.mockClear()
  mocks.parsePtScoresCsv.mockReset()
})

describe('importPtScoresAction (límite alineado con next.config.ts)', () => {
  test('el límite del CSV deja margen bajo serverActions.bodySizeLimit (4mb) y rechaza CSV de 3,5 MB', async () => {
    const limiteConfig = String(nextConfig.experimental?.serverActions?.bodySizeLimit ?? '')
    const mb = Number(limiteConfig.match(/^(\d+)mb$/i)?.[1] ?? 0)
    expect(mb).toBe(4)
    expect(TAMANO_MAXIMO_CSV_PUNTAJES).toBeLessThan(mb * 1024 * 1024)

    const fd = new FormData()
    fd.set('ronda_id', 'ronda1')
    fd.set('csv', new File([new Uint8Array(Math.floor(3.5 * 1024 * 1024))], 'puntajes.csv', { type: 'text/csv' }))

    await expect(importPtScoresAction(fd)).rejects.toThrow(/REDIRECT:/)
    expect(mocks.parsePtScoresCsv).not.toHaveBeenCalled()
    expect(mocks.redirect).toHaveBeenCalledWith(
      expect.stringContaining(encodeURIComponent('El CSV excede el máximo de 3 MB.')),
    )
  })

  test('código muerto eliminado: uploadPtGeneralReport y urlDefinitivoArchivo ya no se exportan', async () => {
    const resultados = await import('@/server/rondas/resultados')
    const drive = await import('@/server/sgc/drive')
    expect('uploadPtGeneralReport' in resultados).toBe(false)
    expect('urlDefinitivoArchivo' in drive).toBe(false)
  })
})
