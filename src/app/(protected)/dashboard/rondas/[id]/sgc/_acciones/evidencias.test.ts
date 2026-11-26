import { beforeEach, describe, expect, test, vi } from 'vitest'

// `redirect` de Next lanza NEXT_REDIRECT: si el `catch` no lo relanza, el éxito se vuelve error.
vi.mock('server-only', () => ({}))
const m = vi.hoisted(() => ({
  registrar: vi.fn<(args: unknown) => Promise<string>>(async () => 'version-1'),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/server/auth', () => ({ requireAuth: vi.fn(async () => ({ user: { id: 'u1' } })), isAdmin: () => true }))
vi.mock('@/server/archivos-rutas', () => ({ rutaDeRonda: vi.fn(async () => ['Rondas', 'R-1', 'SGC', 'Evidencias']) }))
vi.mock('@/server/files', () => ({
  iniciarSubidaSegura: vi.fn(),
  infoArchivoSubido: vi.fn(async (id: string) => ({ archivoId: id, nombre: 'acta.pdf', mimeType: 'application/pdf', tamano: 3 })),
}))
vi.mock('@/server/sgc', () => ({
  getEvidenciaVersionContext: vi.fn(),
  getSgcDownloadUrl: vi.fn(),
  guardarJustificacionSgc: vi.fn(),
  registrarEvidenciaVersion: m.registrar,
  retirarJustificacionSgc: vi.fn(),
  retirarEvidenciaVersion: vi.fn(),
}))

const { subirEvidenciaAction } = await import('./evidencias')

function datos() {
  const f = new FormData()
  f.set('ronda_id', 'ronda1')
  f.set('serie_id', 'serie1')
  f.set('archivo_id', 'archivo1234567890')
  return f
}

/** Ejecuta la acción y devuelve la URL a la que redirige (Next real). */
async function destino(accion: Promise<unknown>) {
  const error = await accion.then(() => null, (e: unknown) => e)
  const digest = (error as { digest?: string } | null)?.digest ?? ''
  expect(digest.startsWith('NEXT_REDIRECT')).toBe(true)
  return decodeURIComponent(digest.split(';')[2] ?? '')
}

beforeEach(() => {
  m.registrar.mockReset()
  m.registrar.mockResolvedValue('version-1')
})

describe('subirEvidenciaAction', () => {
  test('éxito: redirige con success (no con el NEXT_REDIRECT como error)', async () => {
    const url = await destino(subirEvidenciaAction(datos()))
    expect(url).toContain('/dashboard/rondas/ronda1/sgc?success=')
    expect(url).not.toContain('error=')
    expect(m.registrar).toHaveBeenCalledWith(expect.objectContaining({ serieId: 'serie1', archivoId: 'archivo1234567890' }))
  })

  test('fallo del registro: redirige con el mensaje de error', async () => {
    m.registrar.mockRejectedValue(new Error('Serie de evidencia no encontrada.'))
    const url = await destino(subirEvidenciaAction(datos()))
    expect(url).toContain('error=Serie+de+evidencia+no+encontrada.')
  })
})
