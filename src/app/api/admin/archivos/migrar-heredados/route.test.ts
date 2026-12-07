import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const m = vi.hoisted(() => ({
  usuario: { id: 'u1' } as { id: string } | null,
  role: 'admin',
  copiar: vi.fn<
    (o: { dryRun?: boolean; limite?: number; cursor?: string | null; maxBytes?: number }) => Promise<unknown>
  >(async () => ({ fase: 2, dryRun: true, resumen: {} })),
  depurar: vi.fn<
    (o: {
      dryRun?: boolean
      limite?: number
      cursor?: string | null
      antiguedadMinimaDias?: number
      reverificarSinResumen?: boolean
    }) => Promise<unknown>
  >(async () => ({ fase: 3, dryRun: true, resumen: {} })),
  vinculos: vi.fn<(o: object) => Promise<unknown>>(async () => ({ fase: 'vinculos' })),
  inventario: vi.fn<(o: object) => Promise<unknown>>(async () => ({ fase: 'inventario' })),
  borrar: vi.fn<(o: object) => Promise<unknown>>(async () => ({ fase: 'borrar_sin_referencia' })),
}))
vi.mock('@/server/auth', () => ({ getAuthUser: vi.fn(async () => m.usuario) }))
vi.mock('@workos-inc/authkit-nextjs', () => ({ withAuth: vi.fn(async () => ({ role: m.role })) }))
vi.mock('@/server/files', async () => {
  class ArchivoError extends Error {
    constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) { super(message) }
  }
  return { ArchivoError }
})
vi.mock('@/server/archivos-migracion', () => ({
  copiarHeredadosADrive: m.copiar,
  depurarStorageHeredado: m.depurar,
  reconciliarVinculosDrive: m.vinculos,
  inventariarStorage: m.inventario,
  borrarStorageSinReferencia: m.borrar,
}))
vi.mock('@/server/files-http', async () => ({
  respuestaError: (e: { status?: number; message: string }) => Response.json({ error: e.message }, { status: e.status ?? 500 }),
}))

const { POST } = await import('./route')
const peticion = (cuerpo: unknown, tipo = 'application/json', crudo = false) =>
  new Request('https://x.test/api/admin/archivos/migrar-heredados', {
    method: 'POST',
    body: crudo ? String(cuerpo) : JSON.stringify(cuerpo),
    headers: { 'content-type': tipo },
  })

beforeEach(() => {
  m.usuario = { id: 'u1' }
  m.role = 'admin'
  m.copiar.mockClear()
  m.depurar.mockClear()
  m.vinculos.mockClear()
  m.inventario.mockClear()
  m.borrar.mockClear()
})

// F4 (punto 4) / Hito 4: punto de entrada de fase 2 (copiarHeredadosADrive) y fase 3 (depurarStorageHeredado).
describe('POST /api/admin/archivos/migrar-heredados', () => {
  test('fase 2 en seco por defecto, por lotes con cursor y tope opcional de maxBytes', async () => {
    expect((await POST(peticion({ limite: 5, cursor: 'c1' }))).status).toBe(200)
    expect(m.copiar).toHaveBeenCalledWith({ dryRun: true, limite: 5, cursor: 'c1' })
    await POST(peticion({ ejecutar: true, limite: 999, maxBytes: 1024 }))
    expect(m.copiar).toHaveBeenLastCalledWith({ dryRun: false, limite: 50, cursor: null, maxBytes: 1024 })
    await POST(peticion({ dryRun: false, maxBytes: 999_999_999 }))
    expect(m.copiar).toHaveBeenLastCalledWith({ dryRun: false, limite: 20, cursor: null, maxBytes: 200 * 1024 * 1024 })
  })

  test('fase 3: en seco por defecto (lote 10, máx 20), exige antiguedadMinimaDias >= 1 y soporta reverificarSinResumen', async () => {
    expect((await POST(peticion({ fase: 3 }))).status).toBe(200)
    expect(m.depurar).toHaveBeenCalledWith({ dryRun: true, limite: 10, cursor: null, antiguedadMinimaDias: 7 })
    expect(m.copiar).not.toHaveBeenCalled()

    // `ejecutar: true` NO debe activar borrado real en fase 3; exige `dryRun: false` explícito.
    await POST(peticion({ fase: 3, ejecutar: true, limite: 99 }))
    expect(m.depurar).toHaveBeenLastCalledWith({ dryRun: true, limite: 20, cursor: null, antiguedadMinimaDias: 7 })

    await POST(peticion({ fase: 3, dryRun: false, limite: 10, cursor: 'p2', antiguedadMinimaDias: 14 }))
    expect(m.depurar).toHaveBeenLastCalledWith({ dryRun: false, limite: 10, cursor: 'p2', antiguedadMinimaDias: 14 })

    // M3: reverificación explícita en seco por defecto y real solo con dryRun: false.
    await POST(peticion({ fase: 3, reverificarSinResumen: true }))
    expect(m.depurar).toHaveBeenLastCalledWith({
      dryRun: true,
      limite: 10,
      cursor: null,
      antiguedadMinimaDias: 7,
      reverificarSinResumen: true,
    })

    // M5: antiguedadMinimaDias debe ser >= 1 (0 y negativos se rechazan con 400).
    expect((await POST(peticion({ fase: 3, antiguedadMinimaDias: 0 }))).status).toBe(400)
    expect((await POST(peticion({ fase: 3, antiguedadMinimaDias: -1 }))).status).toBe(400)
    expect((await POST(peticion({ fase: 99 }))).status).toBe(400)
  })

  test('vínculos en seco por defecto; la aprobación explícita exige una lista acotada de ids', async () => {
    await POST(peticion({ fase: 'vinculos', ejecutar: true }))
    expect(m.vinculos).toHaveBeenLastCalledWith({ dryRun: true, limite: 20, cursor: null })
    await POST(peticion({ fase: 'vinculos', dryRun: false, limite: 999, cursor: 'c' }))
    expect(m.vinculos).toHaveBeenLastCalledWith({ dryRun: false, limite: 50, cursor: 'c' })
    const id = 'k57abcdefghijklmnop12345'
    await POST(peticion({ fase: 'vinculos', aprobados: [id, id] }))
    expect(m.vinculos).toHaveBeenLastCalledWith({ dryRun: true, aprobados: [id] })
    await POST(peticion({ fase: 'vinculos', dryRun: false, aprobados: [id] }))
    expect(m.vinculos).toHaveBeenLastCalledWith({ dryRun: false, aprobados: [id] })
    m.vinculos.mockClear()
    for (const aprobados of [[], 'x', [1], ['../x'], Array.from({ length: 21 }, (_, n) => `${id}${n}`)]) {
      expect((await POST(peticion({ fase: 'vinculos', dryRun: false, aprobados }))).status).toBe(400)
    }
    expect(m.vinculos).not.toHaveBeenCalled()
  })

  test('el inventario es de solo lectura; el borrado va aparte con ids aprobados y confirmación literal', async () => {
    await POST(peticion({ fase: 'inventario' }))
    expect(m.inventario).toHaveBeenLastCalledWith({ limite: 20, cursor: null })
    m.inventario.mockClear()
    expect((await POST(peticion({ fase: 'inventario', dryRun: false }))).status).toBe(400)
    expect((await POST(peticion({ fase: 'inventario', confirmacion: 'BORRAR_SIN_REFERENCIA' }))).status).toBe(400)
    expect(m.inventario).not.toHaveBeenCalled()

    const storageIds = ['kg2abcdefghijklmnop12345', 'kg2abcdefghijklmnop67890']
    await POST(peticion({ fase: 'borrar_sin_referencia', storageIds }))
    expect(m.borrar).toHaveBeenLastCalledWith({ storageIds, dryRun: true, antiguedadMinimaDias: 7 })
    m.borrar.mockClear()
    expect((await POST(peticion({ fase: 'borrar_sin_referencia', storageIds, dryRun: false }))).status).toBe(400)
    expect((await POST(peticion({ fase: 'borrar_sin_referencia', storageIds, dryRun: false, confirmacion: true }))).status).toBe(400)
    expect((await POST(peticion({ fase: 'borrar_sin_referencia', dryRun: false, confirmacion: 'BORRAR_SIN_REFERENCIA' }))).status).toBe(400)
    expect((await POST(peticion({ fase: 'borrar_sin_referencia', storageIds, antiguedadMinimaDias: 0 }))).status).toBe(400)
    expect(m.borrar).not.toHaveBeenCalled()
    await POST(peticion({ fase: 'borrar_sin_referencia', storageIds, dryRun: false, confirmacion: 'BORRAR_SIN_REFERENCIA', antiguedadMinimaDias: 30 }))
    expect(m.borrar).toHaveBeenLastCalledWith({ storageIds, dryRun: false, antiguedadMinimaDias: 30, confirmacion: 'BORRAR_SIN_REFERENCIA' })

    m.role = 'admin_sgc'
    for (const fase of ['vinculos', 'inventario', 'borrar_sin_referencia']) {
      expect((await POST(peticion({ fase, storageIds }))).status).toBe(403)
    }
  })

  test('menor: un cuerpo JSON malformado o que no es un objeto responde 400 sin ejecutar ninguna fase', async () => {
    for (const cuerpo of ['{"fase": 2', '', 'null', '[]', '"texto"', '42']) {
      const r = await POST(peticion(cuerpo, 'application/json', true))
      expect(r.status, cuerpo).toBe(400)
      expect(r.headers.get('cache-control')).toBe('no-store')
    }
    expect(m.copiar).not.toHaveBeenCalled()
    expect(m.depurar).not.toHaveBeenCalled()
  })

  test('N7: los identificadores de reconciliación se devuelven con Cache-Control no-store', async () => {
    const detalle = { archivoId: 'arch-1', storageId: 'storage-1', driveFileId: 'drive-1', motivo: 'en_papelera' }
    m.depurar.mockResolvedValueOnce({ fase: 3, rechazadosDrive: [detalle] })
    const depuracion = await POST(peticion({ fase: 3 }))
    expect(depuracion.headers.get('cache-control')).toBe('no-store')
    expect(await depuracion.json()).toMatchObject({ rechazadosDrive: [detalle] })
    expect((await POST(peticion({ fase: 2 }))).headers.get('cache-control')).toBe('no-store')
    m.role = 'admin_sgc'
    const denegada = await POST(peticion({ fase: 3 }))
    expect(denegada.status).toBe(403)
    expect(denegada.headers.get('cache-control')).toBe('no-store')
  })

  test('sin JSON (CSRF), sin sesión (401 JSON) o sin rol admin estricto (403 JSON): rechazado sin migrar', async () => {
    expect((await POST(peticion({}, 'application/x-www-form-urlencoded'))).status).toBe(415)

    m.usuario = null
    const sinSesion = await POST(peticion({}))
    expect(sinSesion.status).toBe(401)
    expect(sinSesion.headers.get('content-type')).toContain('application/json')
    expect(await sinSesion.json()).toEqual({ error: 'Inicie sesión para continuar.' })

    m.usuario = { id: 'u1' }
    for (const rol of ['participante', 'admin_sgc', 'coordinador_proceso', 'staff']) {
      m.role = rol
      const denegado = await POST(peticion({ ejecutar: true }))
      expect(denegado.status).toBe(403)
      expect(denegado.headers.get('content-type')).toContain('application/json')
    }
    expect(m.copiar).not.toHaveBeenCalled()
    expect(m.depurar).not.toHaveBeenCalled()
  })

  test.each(['/api/admin/archivos/:path*', '/api/sgc/:path*', '/api/fichas/:path*'])(
    'el proxy deja que el handler de %s responda 401 JSON',
    (ruta) => {
      const proxy = readFileSync(join(process.cwd(), 'src', 'proxy.ts'), 'utf8')
      expect(proxy.match(/unauthenticatedPaths:\s*\[([\s\S]*?)\]/)?.[1]).toContain(`'${ruta}'`)
    },
  )
})
