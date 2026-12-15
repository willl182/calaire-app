import { expect, test, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ cargar: vi.fn(), retirar: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('../_acciones/comunes', () => ({ requireAdmin: vi.fn(), pageUrl: () => '/sgc' }))
vi.mock('@/server/archivos-rutas', () => ({ rutaDeRonda: vi.fn() }))
vi.mock('@/server/files', () => ({ iniciarSubidaSegura: vi.fn() }))
vi.mock('@/server/archivos-compensacion', () => ({ retirarArchivoHuerfano: mocks.retirar }))
vi.mock('@/server/sgc', () => ({ cargarActa: mocks.cargar }))
const { cargarActaAction } = await import('./actions')

test.each(['docx', 'pdf'] as const)('retira el %s sin vincular si falla la publicación', async (tipo) => {
  mocks.cargar.mockRejectedValueOnce(new Error('Acta no encontrada.'))
  const archivo = { nombre: 'acta.' + tipo, archivoId: 'a1', tamano: 10, mimeType: tipo === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }
  expect(await cargarActaAction('r1', tipo, archivo)).toMatchObject({ ok: false })
  expect(mocks.retirar).toHaveBeenCalledWith('a1', 'f-psea-19/' + tipo)
})
