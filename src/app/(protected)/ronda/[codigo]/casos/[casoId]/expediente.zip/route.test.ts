import JSZip from 'jszip'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { LIMITE_BYTES_EXPEDIENTE_ZIP } from '@/lib/archivos'

vi.mock('server-only', () => ({}))

const mocks = vi.hoisted(() => {
  class ArchivoError extends Error {
    constructor(public readonly status: number, message: string) {
      super(message)
      this.name = 'ArchivoError'
    }
  }
  return {
    ArchivoError,
    getPtCaseArchive: vi.fn(),
    leerContenidoDeUrl: vi.fn(),
  }
})

vi.mock('@/server/rondas', () => ({ getPtCaseArchive: mocks.getPtCaseArchive }))
vi.mock('@/server/files', () => ({ ArchivoError: mocks.ArchivoError, leerContenidoDeUrl: mocks.leerContenidoDeUrl }))
vi.mock('@/server/files-http', () => ({
  respuestaError: (e: { status?: number; message: string }) => Response.json({ error: e.message }, { status: e.status ?? 500 }),
}))

const { GET } = await import('./route')

const params = { params: Promise.resolve({ casoId: 'caso1' }) }
const req = () => new Request('https://x.test/ronda/R-01/casos/caso1/expediente.zip')

function expedienteBase(versions: Array<{ nombreArchivo: string; version: number; url: string | null; size: number | null }>) {
  return {
    caso: { codigo: 'CASO-001', titulo: 'Desviacion', estado: 'cerrado', createdAt: 1700000000000, cerradoAt: 1700005000000 },
    documents: [{ categoria: 'plan_accion', versions }],
    messages: [{ createdAt: 1700001000000, autorTipo: 'participante', texto: 'Adjunto plan' }],
    verifications: [],
  }
}

beforeEach(() => {
  mocks.getPtCaseArchive.mockReset()
  mocks.leerContenidoDeUrl.mockReset()
})

describe('GET /ronda/[codigo]/casos/[casoId]/expediente.zip', () => {
  test('caso inexistente, sin permiso o no cerrado: 404 sin tocar el almacén', async () => {
    mocks.getPtCaseArchive.mockRejectedValue(new Error('Sin acceso'))
    const r = await GET(req(), params)
    expect(r.status).toBe(404)
    expect(await r.json()).toEqual({ error: 'not_found_or_forbidden' })
    expect(mocks.leerContenidoDeUrl).not.toHaveBeenCalled()
  })

  test('presupuesto agregado excedido según tamaños declarados: 413 claro sin descargar ningún binario', async () => {
    const mitadMasUno = Math.floor(LIMITE_BYTES_EXPEDIENTE_ZIP / 2) + 1
    mocks.getPtCaseArchive.mockResolvedValue(
      expedienteBase([
        { nombreArchivo: 'a.pdf', version: 1, url: '/api/archivos/arch0000000001', size: mitadMasUno },
        { nombreArchivo: 'b.pdf', version: 2, url: '/api/archivos/arch0000000002', size: mitadMasUno },
      ]),
    )
    const r = await GET(req(), params)
    expect(r.status).toBe(413)
    const body = (await r.json()) as { error: string }
    expect(body.error).toContain('50 MB')
    expect(mocks.leerContenidoDeUrl).not.toHaveBeenCalled()
  })

  test('presupuesto excedido al acumular bytes reales cuando size es null: 413 y detiene la lectura', async () => {
    mocks.getPtCaseArchive.mockResolvedValue(
      expedienteBase([
        { nombreArchivo: 'a.pdf', version: 1, url: '/api/archivos/arch0000000001', size: null },
        { nombreArchivo: 'b.pdf', version: 2, url: '/api/archivos/arch0000000002', size: null },
      ]),
    )
    mocks.leerContenidoDeUrl.mockResolvedValueOnce(new Uint8Array(LIMITE_BYTES_EXPEDIENTE_ZIP + 1))
    const r = await GET(req(), params)
    expect(r.status).toBe(413)
    expect(mocks.leerContenidoDeUrl).toHaveBeenCalledTimes(1)
  })

  test('fallo del almacén responde 502 (no 404)', async () => {
    mocks.getPtCaseArchive.mockResolvedValue(
      expedienteBase([{ nombreArchivo: 'plan.pdf', version: 1, url: '/api/archivos/arch0000000001', size: 128 }]),
    )
    mocks.leerContenidoDeUrl.mockRejectedValueOnce(new mocks.ArchivoError(502, 'No fue posible leer el archivo.'))
    const r1 = await GET(req(), params)
    expect(r1.status).toBe(502)

    mocks.leerContenidoDeUrl.mockRejectedValueOnce(new Error('ECONNRESET'))
    const r2 = await GET(req(), params)
    expect(r2.status).toBe(502)
  })

  test('dentro del presupuesto genera el ZIP válido con cabeceras y archivos esperados', async () => {
    mocks.getPtCaseArchive.mockResolvedValue(
      expedienteBase([{ nombreArchivo: 'plan accion.pdf', version: 1, url: '/api/archivos/arch0000000001', size: 4 }]),
    )
    mocks.leerContenidoDeUrl.mockResolvedValue(new Uint8Array([1, 2, 3, 4]))

    const r = await GET(req(), params)
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('application/zip')
    expect(r.headers.get('cache-control')).toBe('private, no-store')
    expect(r.headers.get('content-disposition')).toContain('CASO-001-expediente.zip')

    const zip = await JSZip.loadAsync(await r.arrayBuffer())
    expect(Object.keys(zip.files).sort()).toEqual([
      'plan_accion/',
      'plan_accion/v1-plan_accion.pdf',
      'referencias-verificacion.json',
      'resumen-y-bitacora.pdf',
    ])
  })
})
