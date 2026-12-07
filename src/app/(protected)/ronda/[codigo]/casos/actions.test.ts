import { beforeEach, describe, expect, test, vi } from 'vitest'

// F4 (#8 y punto 2): el caso se valida antes de tocar Drive; la carpeta usa `caso.codigo`;
// el registro toma los metadatos de Convex y retira el archivo si falla.

type Inicio = { destino: { ruta?: readonly string[] }; mimeType: string; tiposPermitidos?: readonly string[]; tamanoMaximo?: number }
const m = vi.hoisted(() => ({
  caso: null as null | { admin: boolean; caso: { rondaId: string; estado: string; codigo: string } },
  iniciarSubidaSegura: vi.fn<(args: Inicio) => Promise<{ uploadId: string; tamanoTrozo: number }>>(async () => ({ uploadId: 'up-1', tamanoTrozo: 4 })),
  infoArchivoSubido: vi.fn<(id: string) => Promise<{ archivoId: string; nombre: string; mimeType: string; tamano: number }>>(async (id) => ({ archivoId: id, nombre: 'plan.pdf', mimeType: 'application/pdf', tamano: 3 })),
  retirar: vi.fn<(id: string, opciones?: { soloSinVincular?: boolean }) => Promise<undefined>>(async () => undefined),
  addPtCaseDocument: vi.fn<(args: unknown) => Promise<string>>(async () => 'version-1'),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  redirect: vi.fn(),
}))
vi.mock('@/server/files', () => ({ iniciarSubidaSegura: m.iniciarSubidaSegura, infoArchivoSubido: m.infoArchivoSubido, retirar: m.retirar }))
vi.mock('@/server/rondas', () => ({
  getRondaByCodigo: vi.fn(async () => ({ id: 'ronda-1', codigo: 'R-01' })),
  getRondaParticipantePT: vi.fn(async () => ({ id: 'rp-1' })),
  getPtCase: vi.fn(async () => {
    if (!m.caso) throw new Error('No tiene acceso a este caso.')
    return m.caso
  }),
  addPtCaseDocument: m.addPtCaseDocument,
  addPtCaseMessage: vi.fn(),
  createPtCase: vi.fn(),
  submitPtCase: vi.fn(),
}))

const { iniciarSubidaCasoAction, uploadCaseDocumentAction } = await import('./actions')
const meta = { nombre: 'plan.pdf', mimeType: 'application/pdf', tamano: 3 }

function datos(archivoId = 'archivo1234567890', categoria = 'plan_accion') {
  const f = new FormData()
  f.set('categoria', categoria)
  f.set('archivo_id', archivoId)
  return f
}

beforeEach(() => {
  m.caso = { admin: false, caso: { rondaId: 'ronda-1', estado: 'abierto', codigo: 'CASO-2026-007' } }
  m.iniciarSubidaSegura.mockClear()
  m.retirar.mockClear()
  m.addPtCaseDocument.mockReset()
  m.addPtCaseDocument.mockResolvedValue('version-1')
})

describe('iniciarSubidaCasoAction', () => {
  test('caso ajeno, de otra ronda o cerrado: error sin tocar Drive', async () => {
    m.caso = null
    expect(await iniciarSubidaCasoAction('R-01', 'carpeta-basura', meta)).toEqual({ ok: false, error: 'No tiene acceso a este caso.' })
    m.caso = { admin: false, caso: { rondaId: 'otra', estado: 'abierto', codigo: 'X' } }
    expect(await iniciarSubidaCasoAction('R-01', 'c1', meta)).toEqual({ ok: false, error: 'No tiene acceso a este caso.' })
    m.caso = { admin: false, caso: { rondaId: 'ronda-1', estado: 'cerrado', codigo: 'X' } }
    expect(await iniciarSubidaCasoAction('R-01', 'c1', meta)).toEqual({ ok: false, error: 'El caso no admite documentos en este estado.' })
    expect(m.iniciarSubidaSegura).not.toHaveBeenCalled()
  })

  test('caso válido: carpeta con el código del caso, tipos y 15 MB decididos en el servidor', async () => {
    expect(await iniciarSubidaCasoAction('R-01', 'id-del-cliente', meta)).toEqual({ uploadId: 'up-1', tamanoTrozo: 4 })
    const args = m.iniciarSubidaSegura.mock.calls[0][0]
    expect(args.destino.ruta).toEqual(['Rondas', 'R-01', 'Casos', 'CASO-2026-007'])
    expect(args.tamanoMaximo).toBe(15 * 1024 * 1024)
    expect(args.tiposPermitidos).toContain('application/pdf')
  })
})

describe('uploadCaseDocumentAction', () => {
  test('registra con los metadatos de Convex', async () => {
    await uploadCaseDocumentAction('R-01', 'c1', datos())
    expect(m.addPtCaseDocument).toHaveBeenCalledWith({ casoId: 'c1', categoria: 'plan_accion', archivoId: 'archivo1234567890', nombreArchivo: 'plan.pdf', contentType: 'application/pdf' })
    expect(m.retirar).not.toHaveBeenCalled()
  })

  test('categoría inválida con archivo ya confirmado: no registra y retira el archivo sin vincular', async () => {
    await expect(uploadCaseDocumentAction('R-01', 'c1', datos('archivo1234567890', 'inventada'))).resolves.toMatchObject({ ok: false, error: expect.stringMatching(/Categoría inválida/) })
    expect(m.addPtCaseDocument).not.toHaveBeenCalled()
    expect(m.retirar).toHaveBeenCalledWith('archivo1234567890', { soloSinVincular: true })
  })

  test('caso cerrado entre la subida y el envío: Convex decide si admite la versión y se compensa un rechazo', async () => {
    m.caso!.caso.estado = 'cerrado'
    const mensaje = 'El caso no admite documentos en este estado.'
    m.addPtCaseDocument.mockRejectedValueOnce(Object.assign(new Error('[Request ID: abc] Server Error'), { data: { codigo: 400, mensaje } }))
    await expect(uploadCaseDocumentAction('R-01', 'c1', datos())).resolves.toEqual({ ok: false, error: mensaje })
    expect(m.addPtCaseDocument).toHaveBeenCalledOnce()
    expect(m.retirar).toHaveBeenCalledWith('archivo1234567890', { soloSinVincular: true })
  })

  test('sin acceso al caso al enviar: retira el archivo propio sin vincular', async () => {
    m.caso = null
    await expect(uploadCaseDocumentAction('R-01', 'c1', datos())).resolves.toMatchObject({ ok: false, error: expect.stringMatching(/No tiene acceso/) })
    expect(m.retirar).toHaveBeenCalledWith('archivo1234567890', { soloSinVincular: true })
  })

  test('si el registro falla, retira el archivo subido', async () => {
    m.addPtCaseDocument.mockRejectedValue(new Error('El archivo no pertenece a este caso.'))
    await expect(uploadCaseDocumentAction('R-01', 'c1', datos())).resolves.toMatchObject({ ok: false, error: expect.stringMatching(/no pertenece/) })
    expect(m.retirar).toHaveBeenCalledWith('archivo1234567890', { soloSinVincular: true })
  })
})

test('el reintento del registro de un caso en revisión no retira el archivo', async () => {
  m.caso!.caso.estado = 'en_revision'
  await expect(uploadCaseDocumentAction('R-01', 'c1', datos())).resolves.toEqual({ ok: true })
  expect(m.addPtCaseDocument).toHaveBeenCalledOnce()
  expect(m.retirar).not.toHaveBeenCalled()
})

test('un conflicto estructurado de vínculo conserva el mensaje y evita intentar retirar el archivo', async () => {
  const mensaje = 'El archivo ya está registrado en una versión de otro documento o caso.'
  m.addPtCaseDocument.mockRejectedValueOnce(Object.assign(new Error('[Request ID: abc] Server Error'), { data: { codigo: 409, mensaje } }))
  await expect(uploadCaseDocumentAction('R-01', 'c1', datos())).resolves.toEqual({ ok: false, error: mensaje })
  expect(m.retirar).not.toHaveBeenCalled()
})

test('el registro relanza un redirect de Next antes de la compensación', async () => {
  const redirect = Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/sign-in;307;' })
  m.addPtCaseDocument.mockRejectedValueOnce(redirect)
  await expect(uploadCaseDocumentAction('R-01', 'c1', datos())).rejects.toBe(redirect)
  expect(m.retirar).not.toHaveBeenCalled()
})
