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

type ArchivoDrive = {
  id: string; trashed?: boolean; size: string; md5Checksum?: string; sha256Checksum?: string; parents?: string[]; appProperties?: Record<string, string>
  name?: string; createdTime?: string; version?: number
}
const driveArchivos = new Map<string, ArchivoDrive>()
const storage = new Map<string, (init?: RequestInit) => Response>()
/** Escrituras `PATCH` recibidas por archivo de Drive, en orden. */
let parches: Array<{ id: string; cuerpo: Record<string, unknown> }> = []
/** Se invoca tras cada `GET` de metadatos, antes de responder: simula escrituras concurrentes. */
let alLeer: ((id: string, lectura: number) => void) | null = null
let alParchear: ((id: string) => void) | null = null
let fallarPapelera = false
const lecturas = new Map<string, number>()
const SESION = 'https://www.googleapis.com/upload/drive/v3/files?upload_id=X'
let subidas = 0
let sesion: { appProperties: Record<string, string>; parents: string[] }
let alSubir: (() => void) | null = null
/** Sustituye la creación de carpetas en Drive (p. ej. una que no responde). */
let alCrearCarpeta: (() => Promise<Response>) | null = null

/** Escritura de otro proceso sobre las propiedades de un archivo de Drive: como Drive, sube la versión. */
function escrituraAjena(id: string, calaireArchivoId: string) {
  const archivo = driveArchivos.get(id)!
  archivo.appProperties = { ...archivo.appProperties, calaireArchivoId }
  archivo.version = (archivo.version ?? 1) + 1
}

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
      const cuerpo = JSON.parse(String(init.body))
      if (fallarPapelera && cuerpo.trashed) throw new DOMException('La petición expiró.', 'TimeoutError')
      parches.push({ id, cuerpo })
      const { appProperties, ...resto } = cuerpo
      Object.assign(archivo, resto, { appProperties: { ...archivo.appProperties, ...appProperties }, version: (archivo.version ?? 1) + 1 })
      const respuesta = Response.json(structuredClone(archivo))
      alParchear?.(id)
      return respuesta
    }
    const lectura = (lecturas.get(id) ?? 0) + 1
    lecturas.set(id, lectura)
    const respuesta = Response.json(structuredClone(archivo))
    alLeer?.(id, lectura)
    return respuesta
  }
  if (u.pathname === '/drive/v3/files') {
    if (init?.method === 'POST') return alCrearCarpeta ? alCrearCarpeta() : Response.json({ id: 'carpeta-nueva' })
    const vinculo = u.searchParams.get('q')?.match(/value='([^']+)'/)?.[1]
    return Response.json({ files: vinculo ? [...driveArchivos.values()].filter((a) => !a.trashed && a.appProperties?.calaireArchivoId === vinculo) : [] })
  }
  return [...storage].find(([clave]) => String(url).includes(clave))?.[1](init) ?? new Response('heredado')
}

const { copiarHeredadosADrive, depurarStorageHeredado, reconciliarVinculosDrive } = await import('./archivos-migracion')
const { limpiarCacheCarpetas } = await import('./files')

async function heredado(datos: Partial<Doc<'archivos'>> = {}, contenido = 'heredado') {
  return t.run(async (ctx) => ctx.db.insert('archivos', {
    proveedor: 'convex', storageId: await ctx.storage.store(new Blob([contenido])), nombre: 'h.pdf', mimeType: 'application/pdf',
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
  alCrearCarpeta = null
  parches = []
  alLeer = null
  alParchear = null
  fallarPapelera = false
  lecturas.clear()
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
    await vi.waitFor(() => expect(driveArchivos.size).toBe(1), { timeout: 5_000 })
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

describe('vínculos (B4, N2)', () => {
  const casos: Record<string, Id<'archivos'>> = {}
  const SHA = resumenes('heredado').sha256Checksum
  /** Registro de Drive previo a F4 y su binario, con nombre, carpeta, tamaño y fecha coincidentes por defecto. */
  async function caso(nombre: string, drive: Partial<ArchivoDrive> | null, datos: Partial<Doc<'archivos'>> = {}) {
    const id = `drive-${nombre}`
    casos[nombre] = await heredado({ proveedor: 'drive', storageId: null, driveFileId: id, driveFolderId: 'carpeta', nombre, subidoAt: 1_000_000, confirmadoAt: 1_060_000, ...datos })
    if (drive) {
      driveArchivos.set(id, { id, trashed: false, size: '8', parents: ['carpeta'], name: nombre, createdTime: new Date(1_030_000).toISOString(), version: 1, ...drive })
    }
  }
  /** Caso con evidencia de contenido completa: el registro guarda el SHA-256 que Drive confirma. */
  const acreditado = (nombre: string, drive: Partial<ArchivoDrive> = {}, datos: Partial<Doc<'archivos'>> = {}) =>
    caso(nombre, { ...resumenes('heredado'), ...drive }, { sha256: SHA, ...datos })
  const motivos = (r: { rechazados: Array<{ nombre: string; motivo: string }> }) => Object.fromEntries(r.rechazados.map((x) => [x.nombre, x.motivo]))
  const revision = (r: { revisionManual: Array<{ nombre: string; motivo: string }> }) => Object.fromEntries(r.revisionManual.map((x) => [x.nombre, x.motivo]))
  /** Tuplas de aprobación tal como las ofrece el informe en seco. */
  async function tuplasDelInforme(...nombres: string[]) {
    const seco = await reconciliarVinculosDrive()
    return nombres.map((n) => seco.revisionManual.find((r) => r.nombre === n)!.aprobacion!)
  }

  test('fija solo lo acreditado por contenido; sin resumen guardado o con nombre, fecha, carpeta o resumen discordantes va a revisión manual sin PATCH', async () => {
    // N2: nombre, carpeta, tamaño y fecha coinciden, pero el registro no guarda resumen.
    await caso('sin-evidencia', { appProperties: { otra: 'x' }, ...resumenes('heredado') })
    await acreditado('con-resumen')
    await caso('correcto', {})
    driveArchivos.get('drive-correcto')!.appProperties = { calaireArchivoId: casos.correcto }
    await caso('ajeno', { appProperties: { calaireArchivoId: 'otro' } })
    await caso('papelera', { trashed: true })
    await caso('papelera-desconocida', { trashed: undefined })
    await caso('inexistente', null)
    await caso('tamano', { size: '9' })
    await acreditado('nombre', { name: 'otro.pdf' })
    await acreditado('fecha', { createdTime: new Date(1_060_000 + 11 * 60_000).toISOString() })
    await acreditado('sin-fecha', { createdTime: undefined })
    await acreditado('carpeta', { parents: ['otra'] })
    await caso('resumen', resumenes('OTROBYTE'), { sha256: SHA })
    await caso('compartido', {})
    await caso('copia', null, { driveFileId: 'drive-compartido' })
    // Un registro retirado con el mismo binario también impide acreditarlo.
    await caso('con-retirado', {})
    await caso('retirado', null, { driveFileId: 'drive-con-retirado', estado: 'retirado' })
    await caso('sin-id', null, { driveFileId: null })

    const antes = JSON.stringify([...driveArchivos])
    const seco = await reconciliarVinculosDrive()
    expect(JSON.stringify([...driveArchivos])).toBe(antes)
    expect(seco).toMatchObject({ dryRun: true, modo: 'automatico', correctos: 1, vinculados: [], terminado: true })
    expect(seco.porVincular.map((p) => p.nombre)).toEqual(['con-resumen'])
    const esperadosRechazo = {
      ajeno: 'vinculo_ajeno', papelera: 'en_papelera', 'papelera-desconocida': 'papelera_desconocida', inexistente: 'no_existe', tamano: 'tamano_distinto',
      compartido: 'binario_compartido', copia: 'binario_compartido', 'con-retirado': 'binario_compartido', 'sin-id': 'sin_drive_file_id',
    }
    const esperadosRevision = {
      'sin-evidencia': 'sin_evidencia_de_contenido',
      nombre: 'nombre_distinto', fecha: 'fecha_fuera_de_ventana', 'sin-fecha': 'sin_fecha_drive', carpeta: 'carpeta_distinta', resumen: 'resumen_distinto',
    }
    expect(motivos(seco)).toEqual(esperadosRechazo)
    expect(revision(seco)).toEqual(esperadosRevision)
    // El informe da a la persona lo necesario para decidir y la tupla ligada al binario revisado.
    const md5 = resumenes('heredado').md5Checksum
    expect(seco.revisionManual.find((r) => r.nombre === 'sin-evidencia')).toEqual({
      archivoId: casos['sin-evidencia'], driveFileId: 'drive-sin-evidencia', nombre: 'sin-evidencia',
      motivo: 'sin_evidencia_de_contenido', motivos: ['sin_evidencia_de_contenido'],
      registro: { nombre: 'sin-evidencia', tamano: 8, driveFolderId: 'carpeta', subidoAt: 1_000_000, confirmadoAt: 1_060_000, md5: null, sha256: null },
      drive: { nombre: 'sin-evidencia', tamano: 8, createdTime: new Date(1_030_000).toISOString(), carpetas: ['carpeta'], md5, sha256: SHA },
      aprobacion: { archivoId: casos['sin-evidencia'], driveFileId: 'drive-sin-evidencia', md5, sha256: SHA },
    })
    expect(seco.revisionManual.find((r) => r.nombre === 'nombre')?.motivos).toEqual(['nombre_distinto'])

    const real = await reconciliarVinculosDrive({ dryRun: false })
    expect(real.vinculados).toEqual([casos['con-resumen']])
    expect(motivos(real)).toEqual(esperadosRechazo)
    expect(revision(real)).toEqual(esperadosRevision)
    // Solo se escribió en el acreditado por contenido.
    expect(parches.map((p) => p.id)).toEqual(['drive-con-resumen'])
    expect(driveArchivos.get('drive-sin-evidencia')?.appProperties).toEqual({ otra: 'x' })
    expect(driveArchivos.get('drive-ajeno')?.appProperties).toEqual({ calaireArchivoId: 'otro' })
    // El reclamo de la ejecución se libera al terminar.
    expect((await leer(casos['con-resumen']))?.copiaReclamadaPor).toBeNull()
    expect(await reconciliarVinculosDrive({ dryRun: false })).toMatchObject({ correctos: 2, vinculados: [] })

    admin = t.withIdentity({ subject: 'sgc', role: 'admin_sgc' })
    await expect(reconciliarVinculosDrive()).rejects.toThrow()
  })

  test('la aprobación explícita exige la tupla del binario revisado y las condiciones duras', async () => {
    const bytes = resumenes('heredado')
    await caso('nombre', { name: 'otro.pdf', ...bytes })
    await caso('fecha', { createdTime: new Date(0).toISOString(), ...bytes })
    await caso('carpeta', { parents: ['otra'], ...bytes })
    await caso('sin-evidencia', bytes)
    await caso('cambiado', bytes)
    await caso('otro-id', bytes)
    const tuplas = await tuplasDelInforme('nombre', 'fecha', 'carpeta', 'sin-evidencia', 'cambiado', 'otro-id')
    expect(tuplas.every((x) => x.md5 === bytes.md5Checksum && x.sha256 === bytes.sha256Checksum)).toBe(true)
    // Tras la revisión, el binario de `cambiado` es otro; la tupla de `otro-id` apunta a otro archivo de Drive.
    Object.assign(driveArchivos.get('drive-cambiado')!, resumenes('OTROBYTE'))
    const [, , , , , otroId] = tuplas
    otroId!.driveFileId = 'drive-nombre'
    await caso('resumen', resumenes('OTROBYTE'), { sha256: SHA })
    await caso('papelera', { trashed: true, name: 'otro.pdf', ...bytes })
    await caso('papelera-desconocida', { trashed: undefined, ...bytes })
    await caso('ajeno', { appProperties: { calaireArchivoId: 'otro' }, ...bytes })
    await caso('retirado-propio', bytes, { estado: 'retirado' })
    await caso('sin-sha', { md5Checksum: bytes.md5Checksum })
    const tupla = (n: string, extra: object = {}) => ({ archivoId: casos[n]!, driveFileId: `drive-${n}`, md5: bytes.md5Checksum, sha256: bytes.sha256Checksum, ...extra })
    const aprobados = [
      ...tuplas,
      { archivoId: casos.resumen!, driveFileId: 'drive-resumen', md5: resumenes('OTROBYTE').md5Checksum, sha256: resumenes('OTROBYTE').sha256Checksum },
      tupla('papelera'), tupla('papelera-desconocida'), tupla('ajeno'), tupla('retirado-propio'),
      // Drive no devuelve SHA-256 pero la tupla sí lo trae: no describe el binario actual.
      tupla('sin-sha'),
    ]

    const seco = await reconciliarVinculosDrive({ aprobados })
    expect(seco).toMatchObject({ modo: 'aprobados', dryRun: true, vinculados: [], revisionManual: [] })
    expect(seco.porVincular.map((p) => p.nombre).sort()).toEqual(['carpeta', 'fecha', 'nombre', 'sin-evidencia'])
    expect(parches).toEqual([])

    const real = await reconciliarVinculosDrive({ dryRun: false, aprobados })
    expect(real.vinculados.sort()).toEqual([casos.nombre, casos.fecha, casos.carpeta, casos['sin-evidencia']].sort())
    expect(Object.fromEntries(real.rechazados.map((r) => [r.archivoId, r.motivo]))).toEqual({
      [casos.cambiado!]: 'aprobacion_resumen_distinto',
      [casos['otro-id']!]: 'aprobacion_drive_file_id_distinto',
      [casos.resumen!]: 'resumen_distinto',
      [casos.papelera!]: 'en_papelera',
      [casos['papelera-desconocida']!]: 'papelera_desconocida',
      [casos.ajeno!]: 'vinculo_ajeno',
      [casos['retirado-propio']!]: 'no_elegible',
      [casos['sin-sha']!]: 'aprobacion_resumen_distinto',
    })
    expect(parches.map((p) => p.id).sort()).toEqual(['drive-carpeta', 'drive-fecha', 'drive-nombre', 'drive-sin-evidencia'])
    expect(driveArchivos.get('drive-cambiado')?.appProperties).toBeUndefined()
    expect(driveArchivos.get('drive-otro-id')?.appProperties).toBeUndefined()

    await expect(reconciliarVinculosDrive({ aprobados: [tupla('nombre'), tupla('nombre', { md5: 'f'.repeat(32) })] })).rejects.toThrow(/datos distintos/)
  })

  test('una propiedad ajena escrita tras la primera lectura no se pisa', async () => {
    await acreditado('carrera')
    alLeer = (id, lectura) => {
      // Otra escritura fija un vínculo justo después de la primera lectura.
      if (id === 'drive-carrera' && lectura === 1) escrituraAjena(id, 'ajeno')
    }
    const r = await reconciliarVinculosDrive({ dryRun: false })
    expect(r).toMatchObject({ vinculados: [], rechazados: [{ nombre: 'carrera', motivo: 'vinculo_ajeno' }], conflicto: null })
    expect(parches).toEqual([])
    expect(driveArchivos.get('drive-carrera')?.appProperties).toEqual({ calaireArchivoId: 'ajeno' })
  })

  test('N2: una escritura ajena tras la segunda lectura (antes del PATCH) se detecta como conflicto y detiene el lote', async () => {
    await acreditado('pisado', {}, { subidoAt: 1_000_000 })
    await acreditado('siguiente', {}, { subidoAt: 1_000_001 })
    alLeer = (id, lectura) => {
      // Lectura 1: evaluación; lectura 2: relectura previa al PATCH. La ajena llega justo después.
      if (id === 'drive-pisado' && lectura === 2) escrituraAjena(id, 'ajeno')
    }
    const r = await reconciliarVinculosDrive({ dryRun: false, cursor: null })
    expect(r.conflicto).toEqual({
      archivoId: casos.pisado, driveFileId: 'drive-pisado', esperado: casos.pisado, encontrado: casos.pisado, versionAntes: 1, versionDespues: 3,
    })
    expect(r).toMatchObject({ detenidoPorConflicto: true, terminado: false, cursor: null, vinculados: [] })
    expect(motivos(r)).toEqual({ pisado: 'vinculo_en_conflicto', siguiente: 'lote_detenido' })
    // No se siguió con el lote: el siguiente no recibió ninguna escritura.
    expect(parches.map((p) => p.id)).toEqual(['drive-pisado'])
  })

  test('N2: una escritura ajena tras el PATCH se informa con ambos valores', async () => {
    await caso('posterior', resumenes('heredado'))
    const [tupla] = await tuplasDelInforme('posterior')
    alParchear = (id) => escrituraAjena(id, 'ajeno')
    const r2 = await reconciliarVinculosDrive({ dryRun: false, aprobados: [tupla!] })
    expect(r2).toMatchObject({
      vinculados: [], detenidoPorConflicto: true,
      rechazados: [{ archivoId: casos.posterior, motivo: 'vinculo_en_conflicto' }],
      conflicto: { esperado: casos.posterior, encontrado: 'ajeno' },
    })
  })

  test('N2: no escribe un archivo que otra ejecución de la fase tiene reclamado', async () => {
    await acreditado('reclamado')
    await t.run((ctx) => ctx.db.patch(casos.reclamado!, { copiaReclamadaAt: Date.now(), copiaReclamadaPor: 'vinculo:otra' }))
    const r = await reconciliarVinculosDrive({ dryRun: false })
    expect(motivos(r)).toEqual({ reclamado: 'en_curso_otra_ejecucion' })
    expect(parches).toEqual([])
    // Tras el TTL, el reclamo caducado ya no bloquea.
    vi.setSystemTime(Date.now() + 11 * 60_000)
    expect((await reconciliarVinculosDrive({ dryRun: false })).vinculados).toEqual([casos.reclamado])
  })

  test('no fija el vínculo si otro binario de Drive ya está ligado al registro', async () => {
    await acreditado('duplicado')
    driveArchivos.set('drive-otro-ligado', { id: 'drive-otro-ligado', trashed: false, size: '8', appProperties: { calaireArchivoId: casos.duplicado! } })
    const tupla = { archivoId: casos.duplicado!, driveFileId: 'drive-duplicado', md5: resumenes('heredado').md5Checksum, sha256: SHA }
    for (const opciones of [{ dryRun: false }, { dryRun: false, aprobados: [tupla] }]) {
      expect((await reconciliarVinculosDrive(opciones)).rechazados).toEqual([expect.objectContaining({ motivo: 'otro_binario_vinculado' })])
    }
    expect(parches).toEqual([])
  })
})

describe('fase 2: plazo común y descartes (I1, I2)', () => {
  const urlDe = (id: Id<'archivos'>) => t.run(async (ctx) => (await ctx.storage.getUrl((await ctx.db.get(id))!.storageId!))!)

  test('I1: no empieza un archivo si lo que queda del plazo no cubre su peor caso', async () => {
    const ids = [await heredado({ subidoAt: 1 }), await heredado({ subidoAt: 2 })]
    vi.setSystemTime(Date.now())
    // Quedan 15 s de los 240: menos que el peor caso mínimo (20 s) de un archivo.
    alSubir = () => vi.setSystemTime(Date.now() + 225_000)
    const r = await copiarHeredadosADrive({ dryRun: false })
    expect(r).toMatchObject({ copiados: [ids[0]], detenidoPorTiempo: true, interrumpido: null, terminado: false })
    const segundo = await leer(ids[1])
    expect(segundo?.proveedor).toBe('convex')
    expect(segundo?.copiaReclamadaAt).toBeUndefined() // ni siquiera se reclamó
  })

  test('I1: una descarga lenta cerca del corte se aborta, libera el reclamo y devuelve el cursor previo', async () => {
    const rapido = await heredado({ subidoAt: 1 })
    const lento = await heredado({ subidoAt: 2 }, 'lento-xx')
    let abortada = false
    storage.set(await urlDe(lento), (init) => new Response(new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('lent'))
        init?.signal?.addEventListener('abort', () => {
          abortada = true
          c.error(init.signal!.reason)
        })
      },
      pull: () => new Promise(() => undefined),
    })))
    const inicio = performance.now()
    const r = await copiarHeredadosADrive({ dryRun: false, presupuestoMs: 400, peorCasoMinimoMs: 50 })
    expect(performance.now() - inicio).toBeLessThan(5_000)
    expect(abortada).toBe(true)
    expect(r).toMatchObject({ copiados: [rapido], fallidos: [], interrumpido: lento, detenidoPorTiempo: true, terminado: false })
    expect(await leer(lento)).toMatchObject({ proveedor: 'convex', copiaReclamadaPor: null })
    expect(subidas).toBe(1)

    // El cursor devuelto vuelve a empezar justo en el archivo interrumpido.
    storage.clear()
    storage.set(await urlDe(lento), () => new Response('lento-xx'))
    const r2 = await copiarHeredadosADrive({ dryRun: false, cursor: r.cursor })
    expect(r2).toMatchObject({ copiados: [lento], terminado: true })
  })

  test('I2: si el descarte de una copia falla o expira, el reclamo no se libera y se reporta como descarte incierto', async () => {
    const id = await heredado()
    // Drive confirma otro resumen: la copia recién subida se descarta.
    alSubir = () => { [...driveArchivos.values()].at(-1)!.sha256Checksum = 'f'.repeat(64) }
    fallarPapelera = true
    const r = await copiarHeredadosADrive({ dryRun: false })
    expect(r.descarteIncierto).toEqual([{ archivoId: id, driveFileId: 'drive-subido-1' }])
    expect(r.resumen.descarteIncierto).toBe(1)
    expect(r.fallidos).toEqual([{ archivoId: id, error: expect.stringMatching(/SHA-256/) }])
    expect((await leer(id))?.copiaReclamadaPor).toMatch(/:descarte$/)
    // Antes del TTL ningún reintento adopta esa copia.
    alSubir = null
    fallarPapelera = false
    expect(await copiarHeredadosADrive({ dryRun: false })).toMatchObject({ omitidos: [id], copiados: [] })
  })

  test('I2: una copia previa que pasa a la papelera antes de marcarla no se adopta', async () => {
    const id = await heredado()
    driveArchivos.set('drive-previa-1', { id: 'drive-previa-1', trashed: false, size: '8', parents: ['c'], appProperties: { calaireArchivoId: id }, ...resumenes('heredado') })
    alLeer = (driveId, lectura) => { if (driveId === 'drive-previa-1' && lectura === 1) driveArchivos.get(driveId)!.trashed = true }
    const r = await copiarHeredadosADrive({ dryRun: false })
    expect(r).toMatchObject({ copiados: [], fallidos: [{ archivoId: id, error: expect.stringMatching(/papelera/) }] })
    expect(await leer(id)).toMatchObject({ proveedor: 'convex', copiaReclamadaPor: null })
    expect(subidas).toBe(0)
  })

  test('I2 de extremo a extremo: una copia adoptada que luego aparece en la papelera impide a la fase 3 borrar el original', async () => {
    const id = await heredado()
    driveArchivos.set('drive-previa-1', { id: 'drive-previa-1', trashed: false, size: '8', parents: ['c'], appProperties: { calaireArchivoId: id }, ...resumenes('heredado') })
    expect(await copiarHeredadosADrive({ dryRun: false })).toMatchObject({ copiados: [id] })
    driveArchivos.get('drive-previa-1')!.trashed = true
    vi.setSystemTime(Date.now() + 8 * 86_400_000)
    for (const dryRun of [true, false]) {
      const r = await depurarStorageHeredado({ dryRun })
      expect(r).toMatchObject({ borrados: [], rechazadosDrive: [{ archivoId: id, driveFileId: 'drive-previa-1', motivo: 'en_papelera' }] })
    }
    expect(await t.run(async (ctx) => ctx.db.system.get((await ctx.db.get(id))!.storageId!))).not.toBeNull()
  })

  test('N3: una carpeta de Drive que no responde dentro del plazo corta el lote, libera el reclamo y devuelve un cursor válido', async () => {
    const ids = [await heredado({ subidoAt: 1 }), await heredado({ subidoAt: 2 })]
    let peticionesCarpeta = 0
    alCrearCarpeta = () => {
      peticionesCarpeta += 1
      return new Promise<Response>(() => undefined)
    }
    const inicio = performance.now()
    const r = await copiarHeredadosADrive({ dryRun: false, presupuestoMs: 400, peorCasoMinimoMs: 50 })
    expect(performance.now() - inicio).toBeLessThan(5_000)
    expect(peticionesCarpeta).toBe(1)
    expect(r).toMatchObject({ copiados: [], fallidos: [], interrumpido: ids[0], detenidoPorTiempo: true, terminado: false, reclamosSinLiberar: [] })
    // Ninguna copia sin registrar y ningún reclamo pendiente.
    expect(subidas).toBe(0)
    expect(driveArchivos.size).toBe(0)
    for (const id of ids) expect(await leer(id)).toMatchObject({ proveedor: 'convex' })
    expect((await leer(ids[0]!))?.copiaReclamadaPor).toBeNull()

    limpiarCacheCarpetas()
    alCrearCarpeta = null
    const r2 = await copiarHeredadosADrive({ dryRun: false, cursor: r.cursor })
    expect(r2).toMatchObject({ copiados: ids, terminado: true })
  })

  test('N3: sin plazo para copiar ni el archivo más pequeño no recolecta el lote y conserva el cursor', async () => {
    await heredado()
    const r = await copiarHeredadosADrive({ dryRun: false, presupuestoMs: 10, peorCasoMinimoMs: 50 })
    expect(r).toMatchObject({ revisados: 0, copiados: [], detenidoPorTiempo: true, terminado: false, cursor: null })
    const seco = await copiarHeredadosADrive({ presupuestoMs: 10, peorCasoMinimoMs: 50 })
    expect(seco).toMatchObject({ revisados: 0, pendientes: [], detenidoPorTiempo: true, terminado: false })
  })

  test('N2: una copia previa con `trashed` ausente ni se adopta ni se sube otra', async () => {
    const id = await heredado()
    driveArchivos.set('drive-previa-1', { id: 'drive-previa-1', size: '8', parents: ['c'], appProperties: { calaireArchivoId: id }, ...resumenes('heredado') })
    const r = await copiarHeredadosADrive({ dryRun: false })
    expect(r).toMatchObject({ copiados: [], fallidos: [{ archivoId: id, error: expect.stringMatching(/papelera desconocido/) }] })
    expect(subidas).toBe(0)
    expect(await leer(id)).toMatchObject({ proveedor: 'convex', copiaReclamadaPor: null })
  })

  test('N2: la fase 3 no borra el original si Drive no informa `trashed` de la copia', async () => {
    const id = await heredado()
    driveArchivos.set('drive-previa-1', { id: 'drive-previa-1', trashed: false, size: '8', parents: ['c'], appProperties: { calaireArchivoId: id }, ...resumenes('heredado') })
    expect(await copiarHeredadosADrive({ dryRun: false })).toMatchObject({ copiados: [id] })
    delete driveArchivos.get('drive-previa-1')!.trashed
    vi.setSystemTime(Date.now() + 8 * 86_400_000)
    for (const dryRun of [true, false]) {
      const r = await depurarStorageHeredado({ dryRun })
      expect(r).toMatchObject({ borrados: [], rechazadosDrive: [{ archivoId: id, driveFileId: 'drive-previa-1', motivo: 'papelera_desconocida' }] })
    }
    expect(await t.run(async (ctx) => ctx.db.system.get((await ctx.db.get(id))!.storageId!))).not.toBeNull()
  })
})
