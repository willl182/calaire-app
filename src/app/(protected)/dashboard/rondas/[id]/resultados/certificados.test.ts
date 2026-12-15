import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, test, vi } from 'vitest'
import { redirect } from 'next/navigation'
import ResultadosPage from './page'
import { retryPtCertificatesAction } from './actions'

const { resumen, reintentar, revalidatePath } = vi.hoisted(() => ({
  resumen: vi.fn(),
  reintentar: vi.fn(),
  revalidatePath: vi.fn(),
}))

vi.mock('@/server/auth', () => ({
  requireAuth: async () => ({ user: { id: 'admin' } }),
  isAdmin: () => true,
}))
vi.mock('@/server/convex', () => ({ authedQuery: resumen, authedMutation: reintentar }))
vi.mock('@/server/rondas', () => ({
  getRonda: async () => ({ id: 'r1', codigo: 'R1' }),
  getPtEvaluationAdmin: async () => ({ estado: 'publicada', informeArchivoId: 'arch-informe', informeNombreArchivo: 'informe.pdf' }),
  listPTItems: async () => [],
  listPTSampleGroups: async () => [],
  listResultadosPTRonda: async () => [],
}))
vi.mock('@/server/archivos-rutas', () => ({}))
vi.mock('@/server/files', () => ({}))
vi.mock('../sgc/textos', () => ({ getNombresUsuarios: async () => ({}) }))
vi.mock('../RondaContextNav', () => ({ RondaContextNav: () => null }))
vi.mock('../RondaPageHeader', () => ({ RondaPageHeader: () => null }))
vi.mock('next/cache', () => ({ revalidatePath }))

beforeEach(() => {
  vi.clearAllMocks()
  // Segunda consulta de la página: lista de certificados descargables.
  resumen.mockResolvedValue([])
})

const pagina = async () => renderToStaticMarkup(await ResultadosPage({ params: Promise.resolve({ id: 'r1' }) }))

test('N9: muestra un aviso cuando falla la consulta de certificados', async () => {
  resumen.mockRejectedValueOnce(new Error('Servicio temporalmente indisponible'))
  expect(await pagina()).toContain('No fue posible consultar el estado de los informes de resultados.')
})

test('N9: muestra cuántos certificados están en generación aunque ninguno necesite reintento', async () => {
  resumen.mockResolvedValueOnce({ total: 4, generados: 2, generando: 2, reintentables: 0 })
  const html = await pagina()
  expect(html).toContain('2 en generación')
  expect(html).not.toContain('Reintentar informes')
})

test('lista los certificados generados con su botón de descarga', async () => {
  resumen
    .mockResolvedValueOnce({ total: 1, generados: 1, generando: 0, reintentables: 0 })
    .mockResolvedValueOnce([{ id: 'c1', archivoId: 'arch1', participantCode: 'ABC123', email: 'lab@x.co', referencia: false }])
  const html = await pagina()
  expect(html).toContain('Informes de resultados')
  expect(html).toContain('href="/api/archivos/arch1"')
  expect(html).toContain('Descargar informe general')
  expect(html).toContain('href="/api/archivos/arch-informe"')
})

test('N9: distingue un error con digest de una redirección propia de Next', async () => {
  const datos = new FormData()
  datos.set('ronda_id', 'r1')
  const error = Object.assign(new Error('Fallo de servicio'), { digest: 'SERVICIO' })
  reintentar.mockRejectedValueOnce(error)
  await expect(retryPtCertificatesAction(datos)).rejects.toMatchObject({
    digest: expect.stringContaining('?error=Fallo%20de%20servicio'),
  })

  // El control de flujo de Next también se conserva si viene envuelto en otro error.
  try {
    redirect('/login')
  } catch (cause) {
    reintentar.mockRejectedValueOnce(new Error('Respuesta de autenticación', { cause }))
    await expect(retryPtCertificatesAction(datos)).rejects.toBe(cause)
  }
})
