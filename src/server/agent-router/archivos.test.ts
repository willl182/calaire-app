import { ConvexError } from 'convex/values'
import { GoogleDriveHttpError } from '@/server/google-drive'
import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@workos-inc/authkit-nextjs', () => ({ withAuth: vi.fn(async () => ({ accessToken: 'tok' })) }))
const estado = vi.hoisted(() => ({
  llamadas: [] as Array<{ nombre: string; args: Record<string, unknown> }>,
  fallarRegistro: false,
  respuestaDescarte: { descartado: true, yaDescartado: false } as unknown,
  fallarDescarte: false,
  errorDescarga: null as Error | null,
}))
const { llamadas } = estado
const { subirBytesADrive, trashGoogleDriveFile } = vi.hoisted(() => ({
  subirBytesADrive: vi.fn<(args: unknown) => Promise<{ complete: true; fileId: string; size: number }>>(async () => ({ complete: true as const, fileId: 'drive-evidencia-01', size: 5 })),
  trashGoogleDriveFile: vi.fn<(id: string) => Promise<undefined>>(async () => undefined),
}))
vi.mock('./index', async (original) => ({
  ...(await original<typeof import('./index')>()),
  getConvex: () => ({
    mutation: vi.fn(async (ref: unknown, args: Record<string, unknown>) => {
      const nombre = getFunctionName(ref as never)
      estado.llamadas.push({ nombre, args })
      if (nombre === 'agent/index:crearArchivoEvidencia') return { archivoId: 'arch-ag', rondaCodigo: 'R-AG' }
      if (nombre === 'agent/index:registrarEvidenciaArchivo') {
        if (estado.fallarRegistro) throw new Error('[Request ID: abc] Server Error')
        return 'version-1'
      }
      if (nombre === 'agent/index:descartarArchivoEvidencia') {
        if (estado.fallarDescarte) throw new Error('Timeout de red')
        return estado.respuestaDescarte
      }
      return null
    }),
    query: vi.fn(async (ref: unknown, args: Record<string, unknown>) => {
      estado.llamadas.push({ nombre: getFunctionName(ref as never), args })
      if (estado.errorDescarga) throw estado.errorDescarga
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
  estado.fallarDescarte = false
  estado.errorDescarga = null
  estado.respuestaDescarte = { descartado: true, yaDescartado: false }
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
    const r = await subirEvidenciaAgente('k'.repeat(40), 'serie-1', peticion('%PDF-'))
    expect(r.status).toBe(201)
    expect(await r.json()).toMatchObject({ evidenciaVersionId: 'version-1', nombre: 'Acta N.º 3.pdf', mimeType: 'application/pdf', tamano: 5 })
    // Nombre completo: las funciones se exportan en `convex/agent/index.ts`.
    expect(llamadas.map((l) => l.nombre)).toEqual(['agent/index:crearArchivoEvidencia', 'agent/index:registrarEvidenciaArchivo'])
    expect(llamadas.every((l) => l.args.servidor === process.env.ARCHIVOS_SERVER_SECRET && l.args.apiKey === 'k'.repeat(40))).toBe(true)
    expect(subirBytesADrive).toHaveBeenCalledWith(expect.objectContaining({ archivoId: 'arch-ag', carpeta: 'carpeta-evidencias' }))
  })

  test('firma de PDF incorrecta: 415 antes de crear el pendiente', async () => {
    const r = await subirEvidenciaAgente('k'.repeat(40), 'serie-1', peticion('texto'))
    expect(r.status).toBe(415)
    expect(llamadas).toHaveLength(0)
    expect(subirBytesADrive).not.toHaveBeenCalled()
  })

  test('un plazo agotado en Drive devuelve 504 y descarta el pendiente', async () => {
    subirBytesADrive.mockRejectedValueOnce(new DOMException('plazo agotado', 'TimeoutError'))
    const r = await subirEvidenciaAgente('k'.repeat(40), 'serie-1', peticion('%PDF-'))
    expect(r.status).toBe(504)
    expect(llamadas.map((l) => l.nombre)).toContain('agent/index:descartarArchivoEvidencia')
  })

  test('cuerpo mayor que el límite: 413 sin tocar Convex ni Drive', async () => {
    const r = await subirEvidenciaAgente('k'.repeat(40), 'serie-1', peticion(new Uint8Array(MAXIMO_CUERPO_AGENTE + 1)))
    expect(r.status).toBe(413)
    expect(llamadas).toHaveLength(0)
    expect(subirBytesADrive).not.toHaveBeenCalled()
  })

  test('si el registro falla y el descarte se confirma: manda el binario a la papelera y confirma', async () => {
    estado.fallarRegistro = true
    const r = await subirEvidenciaAgente('k'.repeat(40), 'serie-1', peticion('%PDF-'))
    expect(r.status).toBe(500)
    expect(llamadas.map((l) => l.nombre)).toContain('agent/index:descartarArchivoEvidencia')
    expect(llamadas.map((l) => l.nombre)).toContain('agent/index:confirmarPapeleraEvidencia')
    expect(trashGoogleDriveFile).toHaveBeenCalledWith('drive-evidencia-01')
  })

  test('H2 punto 7: si registrarEvidenciaArchivo ya aplicó (descarte devuelve ya_activo), conserva el binario en Drive', async () => {
    estado.fallarRegistro = true
    estado.respuestaDescarte = { descartado: false, motivo: 'ya_activo' }
    const r = await subirEvidenciaAgente('k'.repeat(40), 'serie-1', peticion('%PDF-'))
    expect(r.status).toBe(500)
    expect(llamadas.map((l) => l.nombre)).toContain('agent/index:descartarArchivoEvidencia')
    expect(trashGoogleDriveFile).not.toHaveBeenCalled()
  })

  test('H2 punto 7: si descartarArchivoEvidencia falla o devuelve resultado incierto, no toca la papelera', async () => {
    estado.fallarRegistro = true
    estado.fallarDescarte = true
    await subirEvidenciaAgente('k'.repeat(40), 'serie-1', peticion('%PDF-'))
    expect(trashGoogleDriveFile).not.toHaveBeenCalled()

    estado.fallarDescarte = false
    estado.respuestaDescarte = null
    await subirEvidenciaAgente('k'.repeat(40), 'serie-1', peticion('%PDF-'))
    expect(trashGoogleDriveFile).not.toHaveBeenCalled()
  })

  test('descarga: consulta `agent/index:accesoEvidencia`; sin acceso, 404', async () => {
    const r = await descargarEvidenciaAgente('k'.repeat(40), 'version-1', new Request('https://app.test/agent/v1/sgc/evidencias/version-1/archivo'))
    expect(llamadas.map((l) => l.nombre)).toEqual(['agent/index:accesoEvidencia'])
    expect(r.status).toBe(404)
  })

  test('distingue los mensajes cuando falla guardar o leer desde Drive', async () => {
    const errorDrive = new GoogleDriveHttpError(502, 'fallo')
    subirBytesADrive.mockRejectedValueOnce(errorDrive)
    estado.errorDescarga = errorDrive
    const subida = await subirEvidenciaAgente('k'.repeat(40), 'serie-1', peticion('%PDF-'))
    const descarga = await descargarEvidenciaAgente('k'.repeat(40), 'version-1', new Request('https://app.test/archivo'))
    expect([subida.status, descarga.status]).toEqual([502, 502])
    expect(await subida.json()).toEqual({ error: 'No fue posible guardar el archivo. Intente de nuevo.' })
    expect(await descarga.json()).toEqual({ error: 'No fue posible leer el archivo. Intente de nuevo.' })
  })

  test('sin nombre de archivo: 400', async () => {
    const r = await subirEvidenciaAgente('k'.repeat(40), 'serie-1', peticion(new Uint8Array([1]), { 'x-nombre-archivo': '' }))
    expect(r.status).toBe(400)
  })
})

test('el agente conserva el estado HTTP de un ConvexError y reserva 500 para fallos opacos', async () => {
  const url = new Request('https://app.test/descarga')
  const error = new ConvexError({ codigo: 403, mensaje: 'Permiso requerido.' })
  error.message = '[Request ID: abc] Server Error'
  estado.errorDescarga = error
  const respuesta = await descargarEvidenciaAgente('k'.repeat(40), 'version-1', url)
  expect(respuesta.status).toBe(403)
  expect(await respuesta.json()).toEqual({ error: 'forbidden', message: 'Permiso requerido.' })
  estado.errorDescarga = new Error('[Request ID: abc] Server Error')
  expect((await descargarEvidenciaAgente('k'.repeat(40), 'version-1', url)).status).toBe(500)
})

test('una API key inválida en la ruta binaria conserva unauthorized y message', async () => {
  const error = new ConvexError({ codigo: 401, mensaje: 'API key invalida.' })
  error.message = '[Request ID: abc] Server Error'
  estado.errorDescarga = error
  const respuesta = await descargarEvidenciaAgente('key-invalida', 'version-1', new Request('https://app.test/descarga'))
  expect(respuesta.status).toBe(401)
  expect(await respuesta.json()).toEqual({ error: 'unauthorized', message: 'API key invalida.' })
})
