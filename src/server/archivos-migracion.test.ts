import { createHash } from 'node:crypto'
import { convexTest } from 'convex-test'
import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import schema from '../../convex/schema'
import type { Doc, Id } from '../../convex/_generated/dataModel'

// Migración contra Convex real (convex-test) y un Drive simulado con estado.

vi.mock('server-only', () => ({}))
vi.mock('@workos-inc/authkit-nextjs', () => ({ withAuth: vi.fn(async () => ({ accessToken: 'tok' })) }))

const modulos = import.meta.glob('../../convex/**/*.ts')
for (const k of Object.keys(modulos)) if (k.endsWith('.test.ts')) delete modulos[k]

let t: ReturnType<typeof convexTest<typeof schema.tables>>
let admin: ReturnType<typeof t.withIdentity>
/** Simula que la función de Next muere justo antes de esta mutación. */
let cortarEn: string | null = null

vi.mock('convex/nextjs', () => ({
  fetchQuery: vi.fn((ref: never, args: never) => (admin.query as (r: unknown, a: unknown) => Promise<unknown>)(ref, args)),
  fetchMutation: vi.fn((ref: never, args: never) => {
    if (cortarEn && getFunctionName(ref).endsWith(cortarEn)) return new Promise(() => undefined)
    return (admin.mutation as (r: unknown, a: unknown) => Promise<unknown>)(ref, args)
  }),
}))

type ArchivoDrive = { id: string; trashed: boolean; size: string; md5Checksum?: string; sha256Checksum?: string; parents?: string[]; appProperties?: Record<string, string> }
const driveArchivos = new Map<string, ArchivoDrive>()
const storage = new Map<string, () => Response>()
const SESION = 'https://www.googleapis.com/upload/drive/v3/files?upload_id=X'
let subidas = 0
let sesion: { appProperties: Record<string, string>; parents: string[] }
let alSubir: (() => void) | null = null

function resumenes(contenido: string | Uint8Array) {
  return { md5Checksum: createHash('md5').update(contenido).digest('hex'), sha256Checksum: createHash('sha256').update(contenido).digest('hex') }
}

async function fetchSimulado(url: string | URL, init?: RequestInit): Promise<Response> {
  const u = new URL(String(url))
  if (u.host === 'oauth2.googleapis.com') return Response.json({ access_token: 'at', expires_in: 3600 })
  if (u.searchParams.get('uploadType') === 'resumable') {
    sesion = JSON.parse(String(init?.body))
    return new Response(null, { headers: { location: SESION } })
  }
  if (String(url) === SESION) {
    const bytes = init?.body as Uint8Array
    const id = `drive-subido-${++subidas}`
    driveArchivos.set(id, { id, trashed: false, size: String(bytes.byteLength), ...resumenes(bytes), parents: sesion.parents, appProperties: sesion.appProperties })
    alSubir?.()
    return Response.json(driveArchivos.get(id))
  }
  const id = u.pathname.match(/\/drive\/v3\/files\/([^/]+)$/)?.[1]
  if (id) {
    const archivo = driveArchivos.get(id)
    if (!archivo) return new Response('{}', { status: 404 })
    if (init?.method === 'PATCH') {
      const { appProperties, ...resto } = JSON.parse(String(init.body))
      Object.assign(archivo, resto, { appProperties: { ...archivo.appProperties, ...appProperties } })
    }
    return Response.json(archivo)
  }
  if (u.pathname === '/drive/v3/files') {
    if (init?.method === 'POST') return Response.json({ id: 'carpeta-nueva' })
    const vinculo = u.searchParams.get('q')?.match(/value='([^']+)'/)?.[1]
    return Response.json({ files: vinculo ? [...driveArchivos.values()].filter((a) => !a.trashed && a.appProperties?.calaireArchivoId === vinculo) : [] })
  }
  return [...storage].find(([clave]) => String(url).includes(clave))?.[1]() ?? new Response('heredado')
}

const { copiarHeredadosADrive, depurarStorageHeredado, reconciliarVinculosDrive } = await import('./archivos-migracion')
const { limpiarCacheCarpetas } = await import('./files')

async function heredado(datos: Partial<Doc<'archivos'>> = {}) {
  return t.run(async (ctx) => ctx.db.insert('archivos', {
    proveedor: 'convex', storageId: await ctx.storage.store(new Blob(['heredado'])), nombre: 'h.pdf', mimeType: 'application/pdf',
    tamano: 8, visibilidad: 'interna', estado: 'activo', subidoPor: 's', subidoAt: 1, ...datos,
  }))
}
const leer = (id: Id<'archivos'>) => t.run((ctx) => ctx.db.get(id))

beforeEach(() => {
  t = convexTest(schema, modulos)
  admin = t.withIdentity({ subject: 'admin', role: 'admin' })
  driveArchivos.clear()
  storage.clear()
  subidas = 0
  cortarEn = null
  alSubir = null
  limpiarCacheCarpetas()
  vi.stubEnv('GOOGLE_DRIVE_AUTH_MODE', 'oauth')
  for (const n of ['OAUTH_CLIENT_ID', 'OAUTH_CLIENT_SECRET', 'OAUTH_REFRESH_TOKEN', 'ROOT_FOLDER_ID']) vi.stubEnv(`GOOGLE_DRIVE_${n}`, 'x')
  vi.stubGlobal('fetch', vi.fn(fetchSimulado))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('fase 2', () => {
  test('4a: cortada entre la subida y el marcado, el reintento tras el TTL adopta la copia y no sube otra', async () => {
    const id = await heredado()
    cortarEn = 'marcarCopiadoADrive'
    void copiarHeredadosADrive({ dryRun: false })
    await vi.waitFor(() => expect(driveArchivos.size).toBe(1))
    expect(await leer(id)).toMatchObject({ proveedor: 'convex', copiaReclamadaPor: expect.any(String) })

    cortarEn = null
    vi.setSystemTime(Date.now() + 11 * 60_000)
    expect(await copiarHeredadosADrive({ dryRun: false })).toMatchObject({ copiados: [id], fallidos: [], reconciliar: [] })
    expect(subidas).toBe(1)
    expect(await leer(id)).toMatchObject({ proveedor: 'drive', driveFileId: 'drive-subido-1', driveFolderId: 'carpeta-nueva' })
  })

  test('4a: con varias copias adopta una, descarta las iguales tras marcar y reporta las que no coinciden', async () => {
    const id = await heredado()
    const copia = (n: string, contenido: string) => driveArchivos.set(`drive-previa-${n}`, {
      id: `drive-previa-${n}`, trashed: false, size: '8', parents: ['carpeta-vieja'], appProperties: { calaireArchivoId: id }, ...resumenes(contenido),
    })
    copia('distinta', 'DISTINTO')
    copia('a', 'heredado')
    copia('b', 'heredado')
    const r = await copiarHeredadosADrive({ dryRun: false })
    expect(r.copiados).toEqual([id])
    expect(r.reconciliar).toEqual([{ archivoId: id, driveFileId: 'drive-previa-distinta', motivo: expect.stringMatching(/no coincide/) }])
    expect(subidas).toBe(0)
    expect(await leer(id)).toMatchObject({ driveFileId: 'drive-previa-a', driveFolderId: 'carpeta-vieja' })
    expect([...driveArchivos.values()].map((a) => a.trashed)).toEqual([false, false, true])
  })

  test('4a: si el marcado falla, ninguna copia previa va a la papelera', async () => {
    const id = await heredado()
    for (const n of ['a', 'b']) {
      driveArchivos.set(`drive-previa-${n}`, { id: `drive-previa-${n}`, trashed: false, size: '8', parents: ['c'], appProperties: { calaireArchivoId: id }, ...resumenes('heredado') })
    }
    const { fetchMutation } = await import('convex/nextjs')
    const normal = vi.mocked(fetchMutation).getMockImplementation()!
    vi.mocked(fetchMutation).mockImplementation((async (ref: never, args: never) => {
      if (getFunctionName(ref).endsWith('marcarCopiadoADrive')) throw new Error('caída')
      return normal(ref, args)
    }) as typeof normal)
    try {
      expect(await copiarHeredadosADrive({ dryRun: false })).toMatchObject({ copiados: [], fallidos: [{ archivoId: id }] })
    } finally {
      vi.mocked(fetchMutation).mockImplementation(normal)
    }
    expect([...driveArchivos.values()].some((a) => a.trashed)).toBe(false)
    expect(await leer(id)).toMatchObject({ proveedor: 'convex', copiaReclamadaPor: null })
  })

  test('4b: al agotar el presupuesto de tiempo devuelve el cursor del primer archivo sin procesar', async () => {
    const ids = []
    for (let i = 1; i <= 3; i++) ids.push(await heredado({ subidoAt: i }))
    vi.setSystemTime(Date.now())
    alSubir = () => vi.setSystemTime(Date.now() + 241_000)
    const r1 = await copiarHeredadosADrive({ dryRun: false })
    expect(r1).toMatchObject({ copiados: [ids[0]], detenidoPorTiempo: true, terminado: false, cursor: expect.any(String) })
    const r2 = await copiarHeredadosADrive({ dryRun: false, cursor: r1.cursor })
    expect(r2).toMatchObject({ copiados: [ids[1]], detenidoPorTiempo: true })
    const r3 = await copiarHeredadosADrive({ dryRun: false, cursor: r2.cursor })
    expect(r3).toMatchObject({ copiados: [ids[2]], detenidoPorTiempo: false, terminado: true, cursor: null })
  })

  test('4c: corta la lectura en cuanto el cuerpo supera el tamaño declarado', async () => {
    const id = await heredado()
    let trozos = 0
    let cancelado = false
    storage.set('/api/storage/', () => new Response(new ReadableStream({
      pull(c) { trozos += 1; c.enqueue(new Uint8Array(6)) },
      cancel() { cancelado = true },
    }, { highWaterMark: 0 })))
    const r = await copiarHeredadosADrive({ dryRun: false })
    expect(r.fallidos).toEqual([{ archivoId: id, error: 'El tamaño descargado no coincide.' }])
    expect({ cancelado, trozos }).toEqual({ cancelado: true, trozos: 2 })
    expect(subidas).toBe(0)
  })

  test('5: el ensayo en seco y el real excluyen los mismos archivos por el mismo motivo', async () => {
    const vacio = await heredado({ tamano: 0, subidoAt: 1 })
    const grande = await heredado({ tamano: 65 * 1024 * 1024, subidoAt: 2 })
    const bueno = await heredado({ subidoAt: 3 })
    const seco = await copiarHeredadosADrive()
    const real = await copiarHeredadosADrive({ dryRun: false })
    expect(seco.excluidos.map((e) => [e.archivoId, e.motivo])).toEqual([[vacio, 'vacio'], [grande, 'supera_limite_tamano']])
    expect(real.excluidos).toEqual(seco.excluidos)
    expect(seco.fueraDeAlcance).toEqual({ superaLimiteTamano: 1 })
    expect(seco.pendientes.map((p) => p.archivoId)).toEqual([bueno])
    expect(real).toMatchObject({ copiados: [bueno], fallidos: [], fueraDeAlcance: seco.fueraDeAlcance })
    // El tope es un parámetro: con uno mayor, el archivo grande entra en el plan.
    expect((await copiarHeredadosADrive({ maxBytesArchivo: 100 * 1024 * 1024 })).pendientes.map((p) => p.archivoId)).toEqual([grande])
  })
})

describe('fase 3', () => {
  test('1: en seco rechaza una copia con solo MD5 cuyo SHA-256 en Drive no es el del original', async () => {
    const md5 = 'a'.repeat(32)
    const id = await heredado({ proveedor: 'drive', driveFileId: 'drive-otro-1', copiadoADriveAt: 1, md5 })
    driveArchivos.set('drive-otro-1', { id: 'drive-otro-1', trashed: false, size: '8', md5Checksum: md5, sha256Checksum: 'b'.repeat(64), appProperties: { calaireArchivoId: id } })
    for (const dryRun of [true, false]) {
      expect(await depurarStorageHeredado({ dryRun })).toMatchObject({ borrados: [], gruposRechazados: [{ motivos: [{ archivoId: id, motivo: 'referencia_discordante' }] }] })
    }
    expect(await t.run(async (ctx) => ctx.db.system.get((await ctx.db.get(id))!.storageId!))).not.toBeNull()
  })

  test('3a: el cursor continúa con retirados y fallidos hasta terminar', async () => {
    const retirado = await heredado({ estado: 'retirado', retiradoAt: 1 })
    const fallido = await heredado({ estado: 'fallido', retiradoAt: 1 })
    const vistos: unknown[] = []
    let cursor: string | null = null
    for (let i = 0; i < 5; i++) {
      const r: Awaited<ReturnType<typeof depurarStorageHeredado>> = await depurarStorageHeredado({ dryRun: false, cursor })
      if ('originales' in r && r.originales) vistos.push(...r.originales.flatMap((o) => o.archivoIds))
      cursor = r.cursor
      if (r.terminado) break
    }
    expect(cursor).toBeNull()
    expect(vistos).toEqual([retirado, fallido])
    expect(await leer(fallido)).toMatchObject({ storageId: null, storageBorradoAt: expect.any(Number) })
  })
})

test('2: reconcilia solo vínculos ausentes y acreditables, en seco por defecto', async () => {
  const casos: Record<string, Id<'archivos'>> = {}
  async function caso(nombre: string, drive: Partial<ArchivoDrive> | null, datos: Partial<Doc<'archivos'>> = {}) {
    const id = `drive-${nombre}`
    casos[nombre] = await heredado({ proveedor: 'drive', storageId: null, driveFileId: id, driveFolderId: 'carpeta', nombre, ...datos })
    if (drive) driveArchivos.set(id, { id, trashed: false, size: '8', parents: ['carpeta'], ...drive })
  }
  await caso('acreditable', { appProperties: { otra: 'x' } })
  await caso('correcto', {})
  driveArchivos.get('drive-correcto')!.appProperties = { calaireArchivoId: casos.correcto }
  await caso('ajeno', { appProperties: { calaireArchivoId: 'otro' } })
  await caso('papelera', { trashed: true })
  await caso('inexistente', null)
  await caso('tamano', { size: '9' })
  await caso('carpeta', { parents: ['otra'] })
  await caso('compartido', {})
  await caso('copia', null, { driveFileId: 'drive-compartido' })
  await caso('sin-id', null, { driveFileId: null })

  const antes = JSON.stringify([...driveArchivos])
  const seco = await reconciliarVinculosDrive()
  expect(JSON.stringify([...driveArchivos])).toBe(antes)
  expect(seco).toMatchObject({ dryRun: true, correctos: 1, vinculados: [], terminado: true })
  expect(seco.porVincular).toEqual([{ archivoId: casos.acreditable, driveFileId: 'drive-acreditable', nombre: 'acreditable' }])
  const motivos = Object.fromEntries(seco.rechazados.map((r) => [r.nombre, r.motivo]))
  expect(motivos).toEqual({
    ajeno: 'vinculo_ajeno', papelera: 'en_papelera', inexistente: 'no_existe', tamano: 'tamano_distinto',
    carpeta: 'carpeta_distinta', compartido: 'binario_compartido', copia: 'binario_compartido', 'sin-id': 'sin_drive_file_id',
  })

  const real = await reconciliarVinculosDrive({ dryRun: false })
  expect(real.vinculados).toEqual([casos.acreditable])
  expect(Object.fromEntries(real.rechazados.map((r) => [r.nombre, r.motivo]))).toEqual(motivos)
  expect(driveArchivos.get('drive-acreditable')?.appProperties).toEqual({ otra: 'x', calaireArchivoId: casos.acreditable })
  expect(driveArchivos.get('drive-ajeno')?.appProperties).toEqual({ calaireArchivoId: 'otro' })
  expect(await reconciliarVinculosDrive({ dryRun: false })).toMatchObject({ correctos: 2, vinculados: [] })

  admin = t.withIdentity({ subject: 'sgc', role: 'admin_sgc' })
  await expect(reconciliarVinculosDrive()).rejects.toThrow()
})
