import { LIMITE_BYTES_EXPEDIENTE_ZIP } from '@/lib/archivos'
import { beforeEach, describe, expect, test, vi } from 'vitest'

// H2 (puntos 1 y 2): compensación en registrarFotoF21Action y generarExportacionesF21Action.
vi.mock('server-only', () => ({}))
const m = vi.hoisted(() => ({
  getRelacionInstrumentosRonda: vi.fn(async () => ({
    _id: 'rel-1',
    estado: 'validado',
    revision: 2,
    tecnicoNombre: 'Ana',
    coordinadorNombre: 'Luis',
    items: [
      { _id: 'it-1', fotoGeneralUrl: '/api/archivos/fg', fotoGeneralContentType: 'image/jpeg', fotoPlacaUrl: '/api/archivos/fp', fotoPlacaContentType: 'image/png' },
    ],
  })),
  resolverDescargaSgc: vi.fn(async () => ({
    archivoId: null, storageUrl: 'https://storage.test/foto-firmada', nombre: 'foto.jpg', mimeType: 'image/jpeg',
  })),
  leerContenidoDeUrl: vi.fn(async () => new Uint8Array([9, 9])),
  getPanelSgc: vi.fn(async () => ({ ronda: { codigo: 'R-21', nombre: 'Ronda 21' } })),
  registrarFotoInstrumentoRonda: vi.fn<(args: unknown) => Promise<null>>(async () => null),
  registrarExportacionesInstrumentos: vi.fn<(args: unknown) => Promise<null>>(async () => null),
  subirArchivoServidor: vi.fn<(args: { mimeType: string; nombre: string }) => Promise<{ archivoId: string; url: string; nombre: string; mimeType: string; tamano: number }>>(),
  retirarFotoInstrumentoRonda: vi.fn(),
  retirar: vi.fn<(id: string, opciones?: { soloSinVincular?: boolean }) => Promise<undefined>>(async () => undefined),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/server/auth', () => ({ requireAuth: vi.fn(async () => ({ user: { id: 'u1' } })), canEditSgcMaestro: () => true, isAdmin: () => true }))
vi.mock('@/server/archivos-rutas', () => ({ rutaDeRonda: vi.fn(async () => ['Rondas', 'R-21', 'SGC', 'F-PSEA-21']) }))
vi.mock('@/server/sgc/exports', () => ({
  crearInstrumentosPdf: vi.fn(async () => new Uint8Array([1, 2, 3])),
  crearInstrumentosXlsx: vi.fn(async () => new Uint8Array([4, 5, 6])),
}))
vi.mock('@/server/sgc/descargas', () => ({ resolverDescargaSgc: m.resolverDescargaSgc }))
vi.mock('@/server/files', () => ({
  iniciarSubidaSegura: vi.fn(),
  leerContenidoDeUrl: m.leerContenidoDeUrl,
  subirArchivoServidor: m.subirArchivoServidor,
  retirar: m.retirar,
}))
vi.mock('@/server/sgc', () => ({
  actualizarInstrumentoRonda: vi.fn(),
  crearInstrumentoRonda: vi.fn(),
  devolverRelacionInstrumentos: vi.fn(),
  eliminarInstrumentoRonda: vi.fn(),
  enviarRelacionInstrumentosAValidacion: vi.fn(),
  getPanelSgc: m.getPanelSgc,
  getRelacionInstrumentosRonda: m.getRelacionInstrumentosRonda,
  registrarExportacionesInstrumentos: m.registrarExportacionesInstrumentos,
  registrarFotoInstrumentoRonda: m.registrarFotoInstrumentoRonda,
  retirarFotoInstrumentoRonda: m.retirarFotoInstrumentoRonda,
  validarRelacionInstrumentos: vi.fn(),
}))

const { registrarFotoF21Action, generarExportacionesF21Action, retirarFotoF21Action } = await import('./actions')

beforeEach(() => {
  m.registrarFotoInstrumentoRonda.mockReset()
  m.registrarFotoInstrumentoRonda.mockResolvedValue(null)
  m.registrarExportacionesInstrumentos.mockReset()
  m.registrarExportacionesInstrumentos.mockResolvedValue(null)
  m.subirArchivoServidor.mockReset()
  m.subirArchivoServidor.mockImplementation(async (args) => {
    const id = args.mimeType === 'application/pdf' ? 'exp-pdf-1' : 'exp-xlsx-1'
    return { archivoId: id, url: `/api/archivos/${id}`, nombre: args.nombre, mimeType: args.mimeType, tamano: 3 }
  })
  m.retirar.mockReset()
  m.retirar.mockResolvedValue(undefined)
})

describe('F-PSEA-21 actions: compensación de archivos', () => {
  test('registrarFotoF21Action: si falla el registro, retira la foto sin vincular', async () => {
    m.registrarFotoInstrumentoRonda.mockRejectedValue(new Error('Instrumento no encontrado.'))
    await expect(
      registrarFotoF21Action('ronda1', {
        itemId: 'it-1',
        tipoFoto: 'general',
        archivoId: 'foto-subida-1',
        fileName: 'foto.jpg',
        contentType: 'image/jpeg',
        size: 100,
      }),
    ).resolves.toMatchObject({ ok: false, error: expect.stringMatching(/Instrumento no encontrado/) })
    expect(m.retirar).toHaveBeenCalledWith('foto-subida-1', { soloSinVincular: true })
  })

  test('generarExportacionesF21Action: si falla la subida del XLSX tras subir el PDF, retira el PDF huérfano', async () => {
    m.subirArchivoServidor.mockImplementation(async (args) => {
      if (args.mimeType === 'application/pdf') {
        return { archivoId: 'exp-pdf-1', url: '/api/archivos/exp-pdf-1', nombre: args.nombre, mimeType: args.mimeType, tamano: 3 }
      }
      throw new Error('Drive rechazó el XLSX')
    })
    await expect(generarExportacionesF21Action('ronda1')).resolves.toEqual({ ok: false, error: 'Drive rechazó el XLSX' })
    expect(m.retirar).toHaveBeenCalledTimes(1)
    expect(m.retirar).toHaveBeenCalledWith('exp-pdf-1', { soloSinVincular: true })
  })

  test('generarExportacionesF21Action: si falla el registro (p. ej. cambió la revisión), retira PDF y XLSX', async () => {
    m.registrarExportacionesInstrumentos.mockRejectedValue(new Error('La revision exportada no coincide con la revision vigente.'))
    await expect(generarExportacionesF21Action('ronda1')).resolves.toMatchObject({ ok: false, error: expect.stringMatching(/revision/) })
    expect(m.retirar).toHaveBeenCalledTimes(2)
    expect(m.retirar).toHaveBeenNthCalledWith(1, 'exp-pdf-1', { soloSinVincular: true })
    expect(m.retirar).toHaveBeenNthCalledWith(2, 'exp-xlsx-1', { soloSinVincular: true })
  })

  test('la exportación F21 resuelve las fotos heredadas en el servidor a partir del enlace local', async () => {
    const relacion = await m.getRelacionInstrumentosRonda()
    relacion.items[0].fotoGeneralUrl = '/api/sgc/archivos/foto/it-1/general'
    m.getRelacionInstrumentosRonda.mockResolvedValueOnce(relacion)
    await generarExportacionesF21Action('ronda1')
    expect(m.resolverDescargaSgc).toHaveBeenCalledWith('foto', 'it-1', 'general')
    expect(m.leerContenidoDeUrl).toHaveBeenCalledWith('https://storage.test/foto-firmada')
    expect(m.leerContenidoDeUrl).toHaveBeenCalledWith('/api/archivos/fp')
  })

  test('generarExportacionesF21Action: en éxito no retira ningún archivo', async () => {
    await generarExportacionesF21Action('ronda1')
    expect(m.retirar).not.toHaveBeenCalled()
  })
})

test('detiene las lecturas secuenciales al rebasar el presupuesto total de fotos', async () => {
  const relacion = await m.getRelacionInstrumentosRonda()
  m.getRelacionInstrumentosRonda.mockResolvedValueOnce(relacion)
  m.leerContenidoDeUrl.mockClear()
  const foto = new Uint8Array(10 * 1024 * 1024)
  const sobreLimite = Array.from({ length: 4 }, (_, i) => ({
    ...relacion.items[0], _id: `item-${i}`, fotoGeneralUrl: `/api/archivos/g-${i}`, fotoPlacaUrl: `/api/archivos/p-${i}`,
  }))
  relacion.items = sobreLimite
  let simultaneas = 0
  let maximo = 0
  m.leerContenidoDeUrl.mockImplementation(async () => {
    maximo = Math.max(maximo, ++simultaneas)
    await Promise.resolve()
    simultaneas -= 1
    return foto
  })
  try {
    await expect(generarExportacionesF21Action('ronda1')).resolves.toMatchObject({ ok: false, error: expect.stringMatching(/límite total de 50 MB/) })
    expect(maximo).toBe(1)
    expect(m.leerContenidoDeUrl).toHaveBeenCalledTimes(Math.floor(LIMITE_BYTES_EXPEDIENTE_ZIP / foto.byteLength) + 1)
    expect(m.subirArchivoServidor).not.toHaveBeenCalled()
  } finally {
    m.leerContenidoDeUrl.mockImplementation(async () => new Uint8Array([9, 9]))
  }
})

test('retirar foto devuelve el error de dominio sin intentar la papelera', async () => {
  m.retirarFotoInstrumentoRonda.mockRejectedValueOnce(Object.assign(new Error('[Request ID: abc] Server Error'), {
    data: { codigo: 404, mensaje: 'Instrumento no encontrado.' },
  }))
  await expect(retirarFotoF21Action('ronda1', 'it-1', 'general')).resolves.toEqual({ ok: false, error: 'Instrumento no encontrado.' })
  expect(m.retirar).not.toHaveBeenCalled()
})

test('registrar la misma foto en ambos campos conserva el mensaje estructurado', async () => {
  const mensaje = 'Cada tipo de foto requiere un archivo distinto.'
  m.registrarFotoInstrumentoRonda.mockRejectedValueOnce(Object.assign(new Error('[Request ID: abc] Server Error'), {
    data: { codigo: 409, mensaje },
  }))
  await expect(registrarFotoF21Action('ronda1', {
    itemId: 'it-1', tipoFoto: 'placa_serial', archivoId: 'foto-subida-1', fileName: 'foto.jpg', contentType: 'image/jpeg', size: 3,
  })).resolves.toEqual({ ok: false, error: mensaje })
})

test('generar exportaciones devuelve el rechazo anterior a cualquier subida', async () => {
  m.getRelacionInstrumentosRonda.mockResolvedValueOnce({ ...(await m.getRelacionInstrumentosRonda()), estado: 'borrador' })
  await expect(generarExportacionesF21Action('ronda1')).resolves.toMatchObject({ ok: false, error: expect.stringMatching(/Valide la relacion/) })
  expect(m.subirArchivoServidor).not.toHaveBeenCalled()
})
