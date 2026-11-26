import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@workos-inc/authkit-nextjs', () => ({ withAuth: vi.fn(async () => ({ accessToken: 'tok' })) }))
const estado = vi.hoisted(() => ({ llamadas: [] as Array<{ nombre: string; args: Record<string, unknown> }>, fallarRegistro: false }))
const { llamadas } = estado
const { subirBytesADrive, trashGoogleDriveFile } = vi.hoisted(() => ({
  subirBytesADrive: vi.fn<(args: unknown) => Promise<{ complete: true; fileId: string; size: number }>>(async () => ({ complete: true as const, fileId: 'drive-evidencia-01', size: 5 })),
  trashGoogleDriveFile: vi.fn<(id: string) => Promise<undefined>>(async () => undefined),
}))
vi.mock('./index', () => ({
  getConvex: () => ({
    mutation: vi.fn(async (ref: unknown, args: Record<string, unknown>) => {
      const nombre = getFunctionName(ref as never)
      estado.llamadas.push({ nombre, args })
      if (nombre === 'agent/index:crearArchivoEvidencia') return { archivoId: 'arch-ag', rondaCodigo: 'R-AG' }
      if (nombre === 'agent/index:registrarEvidenciaArchivo') {
        if (estado.fallarRegistro) throw new Error('Serie de evidencia no encontrada.')
        return 'version-1'
      }
      return null
    }),
    query: vi.fn(async (ref: unknown, args: Record<string, unknown>) => {
      estado.llamadas.push({ nombre: getFunctionName(ref as never), args })
      return null
    }),
  }),
}))
vi.mock('@/server/files', async (original) => ({
  ...(await original<typeof import('@/server/files')>()),
  carpetaArchivos: vi.fn(async () => 'carpeta-evidencias'),
  subirBytesADrive,
}))
vi.mock('@/server/google-drive', async (original) => ({ ...(await original<typeof import('@/server/google-drive')>()), trashGoogleDriveFile }))

const { rutaArchivoAgente, subirEvidenciaAgente, descargarEvidenciaAgente, MAXIMO_CUERPO_AGENTE } = await import('./archivos')

beforeEach(() => {
  llamadas.length = 0
  estado.fallarRegistro = false
  subirBytesADrive.mockClear()
  trashGoogleDriveFile.mockClear()
})
afterEach(() => vi.unstubAllEnvs())

const peticion = (cuerpo: BodyInit, cabeceras: Record<string, string> = {}) =>
  new Request('https://app.test/agent/v1/sgc/evidencias/serie-1/archivo', { method: 'POST', body: cuerpo, headers: { 'x-nombre-archivo': encodeURIComponent('Acta N.º 3.pdf'), 'content-type': 'application/pdf', ...cabeceras } })

describe('API de agentes: archivos', () => {
  test('reconoce solo las rutas binarias de evidencias', () => {
    expect(rutaArchivoAgente('POST', ['sgc', 'evidencias', 's1', 'archivo'])).toEqual({ tipo: 'subir', id: 's1' })
    expect(rutaArchivoAgente('GET', ['sgc', 'evidencias', 'v1', 'archivo'])).toEqual({ tipo: 'descargar', id: 'v1' })
    expect(rutaArchivoAgente('GET', ['sgc', 'evidencias', 'v1', 'download-url'])).toBeNull()
  })

  test('sube a Drive con el secreto de servidor y registra la versión', async () => {
    const r = await subirEvidenciaAgente('k'.repeat(40), 'serie-1', peticion(new Uint8Array([1, 2, 3, 4, 5])))
    expect(r.status).toBe(201)
    expect(await r.json()).toMatchObject({ evidenciaVersionId: 'version-1', nombre: 'Acta N.º 3.pdf', mimeType: 'application/pdf', tamano: 5 })
    // Nombre completo: las funciones se exportan en `convex/agent/index.ts`.
    expect(llamadas.map((l) => l.nombre)).toEqual(['agent/index:crearArchivoEvidencia', 'agent/index:registrarEvidenciaArchivo'])
    expect(llamadas.every((l) => l.args.servidor === process.env.ARCHIVOS_SERVER_SECRET && l.args.apiKey === 'k'.repeat(40))).toBe(true)
    expect(subirBytesADrive).toHaveBeenCalledWith(expect.objectContaining({ archivoId: 'arch-ag', carpeta: 'carpeta-evidencias' }))
  })

  test('cuerpo mayor que el límite: 413 sin tocar Convex ni Drive', async () => {
    const r = await subirEvidenciaAgente('k'.repeat(40), 'serie-1', peticion(new Uint8Array(MAXIMO_CUERPO_AGENTE + 1)))
    expect(r.status).toBe(413)
    expect(llamadas).toHaveLength(0)
    expect(subirBytesADrive).not.toHaveBeenCalled()
  })

  test('si el registro falla: descarta el pendiente y manda el binario a la papelera', async () => {
    estado.fallarRegistro = true
    const r = await subirEvidenciaAgente('k'.repeat(40), 'serie-1', peticion(new Uint8Array([1, 2, 3, 4, 5])))
    expect(r.status).toBe(400)
    expect(llamadas.map((l) => l.nombre)).toContain('agent/index:descartarArchivoEvidencia')
    expect(trashGoogleDriveFile).toHaveBeenCalledWith('drive-evidencia-01')
  })

  test('descarga: consulta `agent/index:accesoEvidencia`; sin acceso, 404', async () => {
    const r = await descargarEvidenciaAgente('k'.repeat(40), 'version-1', new Request('https://app.test/agent/v1/sgc/evidencias/version-1/archivo'))
    expect(llamadas.map((l) => l.nombre)).toEqual(['agent/index:accesoEvidencia'])
    expect(r.status).toBe(404)
  })

  test('sin nombre de archivo: 400', async () => {
    const r = await subirEvidenciaAgente('k'.repeat(40), 'serie-1', peticion(new Uint8Array([1]), { 'x-nombre-archivo': '' }))
    expect(r.status).toBe(400)
  })
})
