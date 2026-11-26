// @vitest-environment edge-runtime

import { convexTest } from 'convex-test'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { api, internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import schema from './schema'
import { GENERACION_TTL_MS } from './pt/certificates'
import { RECLAMO_COPIA_TTL_MS } from './archivos/index'

const SERVIDOR = process.env.ARCHIVOS_SERVER_SECRET!

// F3 / Hito 4: certificados, informe PT y migración de `_storage` (fases 1, 2 y 3).

const modules = import.meta.glob('./**/*.ts')
delete modules['./archivos-pt.test.ts']

const admin = { subject: 'admin-f3', email: 'admin@calaire.test', role: 'admin' }
const adminSgc = { subject: 'admin-sgc', email: 'sgc@calaire.test', role: 'admin_sgc' }

const driveEnv = {
  GOOGLE_DRIVE_AUTH_MODE: 'oauth',
  GOOGLE_DRIVE_OAUTH_CLIENT_ID: 'cid',
  GOOGLE_DRIVE_OAUTH_CLIENT_SECRET: 'sec',
  GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN: 'ref',
  GOOGLE_DRIVE_ROOT_FOLDER_ID: 'raiz',
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function preparar(estado: 'activa' | 'documentacion_pendiente' = 'documentacion_pendiente') {
  const t = convexTest(schema, modules)
  const ids = await t.run(async (ctx) => {
    const rondaId = await ctx.db.insert('rondas', { codigo: 'R-F3', nombre: 'Ronda F3', estado, createdAt: Date.now() })
    const base = { invitadoAt: Date.now(), participantProfile: 'member' as const }
    const rpA = await ctx.db.insert('rondaParticipantes', { ...base, rondaId, workosUserId: 'user-a', email: 'a@lab.test', participantCode: 'LAB-A' })
    const rpB = await ctx.db.insert('rondaParticipantes', { ...base, rondaId, workosUserId: 'user-b', email: 'b@lab.test', participantCode: 'LAB-B' })
    return { rondaId, rpA, rpB }
  })
  return {
    t,
    ...ids,
    admin: t.withIdentity(admin),
    adminSgc: t.withIdentity(adminSgc),
    userA: t.withIdentity({ subject: 'user-a' }),
    userB: t.withIdentity({ subject: 'user-b' }),
  }
}

const pdf = () => new Blob(['%PDF-1.4 prueba'], { type: 'application/pdf' })

describe('certificados en Drive', () => {
  test('markResultDrive crea el archivo del participante; solo él (y el equipo) lo descargan', async () => {
    const { t, rondaId, rpA, userA, userB, admin: a } = await preparar()
    const certificateId = await t.run((ctx) =>
      ctx.db.insert('ptCertificados', { rondaId, rondaParticipanteId: rpA, estado: 'generando', intentos: 1, intentoActivo: 1, generandoDesde: Date.now(), createdAt: 0, createdBy: 's', updatedAt: 0 }),
    )
    const pendiente = await t.mutation(internal.pt.certificates.crearArchivoCertificado, { certificateId, nombre: 'certificado.pdf', tamano: 100, driveFolderId: 'carp', intento: 1 })
    expect(pendiente).not.toBeNull()
    expect(await t.run((ctx) => ctx.db.get(pendiente!))).toMatchObject({ estado: 'pendiente', subidoPor: 'sistema' })
    const archivoId = await t.mutation(internal.pt.certificates.markResultDrive, { certificateId, archivoId: pendiente!, driveFileId: 'drive-cert-1', driveFolderId: 'carp', tamano: 100, intento: 1 })
    expect(await userA.query(api.pt.certificates.getMine, { rondaId })).toMatchObject({ estado: 'generado', url: `/api/archivos/${archivoId}` })
    expect(await userA.mutation(api.pt.certificates.getMineDownload, { rondaId })).toMatchObject({ url: `/api/archivos/${archivoId}` })
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: archivoId! })).toMatchObject({ proveedor: 'drive', driveFileId: 'drive-cert-1' })
    expect(await userB.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: archivoId! })).toBeNull()
    expect(await a.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: archivoId! })).not.toBeNull()
  })

  test('Hito 4 (#1): doble reintento rechaza el segundo y markGenerating bloquea concurrencia hasta caducar TTL', async () => {
    const { t, rondaId, rpA, admin: a } = await preparar()
    const certificateId = await t.run((ctx) =>
      ctx.db.insert('ptCertificados', { rondaId, rondaParticipanteId: rpA, estado: 'fallido', intentos: 1, error: 'previo', createdAt: 0, createdBy: 's', updatedAt: 0 }),
    )
    // Primer retry reserva intento 2 atómicamente; el segundo falla de inmediato.
    await a.mutation(api.pt.certificates.retry, { certificateId })
    await expect(a.mutation(api.pt.certificates.retry, { certificateId })).rejects.toThrow(/no está disponible/)
    const fila = await t.run((ctx) => ctx.db.get(certificateId))
    expect(fila).toMatchObject({ estado: 'generando', intentos: 2, intentoActivo: 2, error: null })

    // markGenerating sin intento rechaza mientras el intento 2 siga vigente.
    const ahora = fila!.generandoDesde!
    expect(await t.mutation(internal.pt.certificates.markGenerating, { certificateId, ahora: ahora + 1000 })).toBeNull()
    // markGenerating con intento antiguo (1) también rechaza.
    expect(await t.mutation(internal.pt.certificates.markGenerating, { certificateId, intento: 1, ahora: ahora + 1000 })).toBeNull()
    // Tras caducar el TTL de trabajos muertos, se permite reservar un nuevo intento (3).
    expect(await t.mutation(internal.pt.certificates.markGenerating, { certificateId, ahora: ahora + GENERACION_TTL_MS + 1 })).toBe(3)
    expect(await t.run((ctx) => ctx.db.get(certificateId))).toMatchObject({ estado: 'generando', intentos: 3, intentoActivo: 3 })
  })

  test('Hito 4 (#1): fallo tardío no pisa estado generado y un intento perdedor no deja archivo activo', async () => {
    const { t, rondaId, rpA } = await preparar()
    const certificateId = await t.run((ctx) =>
      ctx.db.insert('ptCertificados', { rondaId, rondaParticipanteId: rpA, estado: 'pendiente', intentos: 0, createdAt: 0, createdBy: 's', updatedAt: 0 }),
    )
    const i1 = await t.mutation(internal.pt.certificates.markGenerating, { certificateId, ahora: 1_000 })
    expect(i1).toBe(1)
    const arch1 = await t.mutation(internal.pt.certificates.crearArchivoCertificado, { certificateId, nombre: 'c1.pdf', tamano: 50, driveFolderId: 'carp', intento: 1 })

    // Supongamos que el intento 1 caducó y arrancó el intento 2 que termina ganando.
    const i2 = await t.mutation(internal.pt.certificates.markGenerating, { certificateId, ahora: 1_000 + GENERACION_TTL_MS + 10 })
    expect(i2).toBe(2)
    const arch2 = await t.mutation(internal.pt.certificates.crearArchivoCertificado, { certificateId, nombre: 'c2.pdf', tamano: 50, driveFolderId: 'carp', intento: 2 })
    const confirmado = await t.mutation(internal.pt.certificates.markResultDrive, { certificateId, archivoId: arch2!, driveFileId: 'drive-ganador-2', driveFolderId: 'carp', tamano: 50, intento: 2 })
    expect(confirmado).toBe(arch2)

    // Llega tarde el resultado del intento 1: se descarta y su archivo queda `retirado` con su driveFileId.
    const perdedor = await t.mutation(internal.pt.certificates.markResultDrive, { certificateId, archivoId: arch1!, driveFileId: 'drive-perdedor-1', driveFolderId: 'carp', tamano: 50, intento: 1 })
    expect(perdedor).toBeNull()
    expect(await t.run((ctx) => ctx.db.get(arch1!))).toMatchObject({ estado: 'retirado', driveFileId: 'drive-perdedor-1' })

    // Llega un fallo tardío (con intento 1 y sin intento): nunca pisa `generado`.
    expect(await t.mutation(internal.pt.certificates.markFailed, { certificateId, error: 'timeout tardío', intento: 1 })).toBe(false)
    expect(await t.mutation(internal.pt.certificates.markFailed, { certificateId, error: 'otro error tardío' })).toBe(false)
    expect(await t.run((ctx) => ctx.db.get(certificateId))).toMatchObject({ estado: 'generado', archivoId: arch2, error: null })
  })

  test('Hito 4 (#2): si el archivo pendiente fue marcado fallido antes de confirmar, el certificado pasa a fallido y el binario va a la papelera', async () => {
    for (const [k, val] of Object.entries(driveEnv)) vi.stubEnv(k, val)
    const { t, rondaId, rpA } = await preparar()
    const certificateId = await t.run((ctx) =>
      ctx.db.insert('ptCertificados', { rondaId, rondaParticipanteId: rpA, estado: 'pendiente', intentos: 0, createdAt: 0, createdBy: 's', updatedAt: 0 }),
    )
    await t.run((ctx) => ctx.db.patch(rondaId, { certificadosDriveFolderId: 'carpeta-cert-fija' }))

    const llamadasDrive: Array<{ url: string; method: string; body?: string }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      llamadasDrive.push({ url: u, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : undefined })
      if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'at' })
      if (u.includes('uploadType=multipart')) {
        // Simula que el cron de subidas abandonadas marcó `fallido` el archivo pendiente mientras se subía a Drive.
        await t.run(async (ctx) => {
          const pendientes = await ctx.db.query('archivos').collect()
          for (const a of pendientes) await ctx.db.patch(a._id, { estado: 'fallido' })
        })
        return Response.json({ id: 'drive-huerfano-123', size: '500' })
      }
      if (init?.method === 'PATCH' && u.includes('/files/drive-huerfano-123')) {
        return Response.json({ id: 'drive-huerfano-123' })
      }
      return new Response('no', { status: 404 })
    }))

    await t.action(internal.pt.certificate_generation.generate, { certificateId })

    const cert = await t.run((ctx) => ctx.db.get(certificateId))
    expect(cert).toMatchObject({ estado: 'fallido', intentoActivo: null })
    expect(cert?.error).toMatch(/registro pendiente del certificado ya no estaba disponible/i)
    // El binario recién subido se mandó a la papelera de Drive (PATCH trashed: true).
    const patch = llamadasDrive.find((l) => l.method === 'PATCH' && l.url.includes('/files/drive-huerfano-123'))
    expect(patch).toBeDefined()
    expect(JSON.parse(patch!.body!)).toEqual({ trashed: true })
  })

  test('Hito 4 (#3): prepareBatch resuelve la carpeta UNA sola vez, la guarda en la ronda y el lote no vuelve a buscar ni crear carpetas', async () => {
    for (const [k, val] of Object.entries(driveEnv)) vi.stubEnv(k, val)
    const { t, rondaId, rpA, rpB } = await preparar()
    const certA = await t.run((ctx) =>
      ctx.db.insert('ptCertificados', { rondaId, rondaParticipanteId: rpA, estado: 'pendiente', intentos: 0, createdAt: 0, createdBy: 's', updatedAt: 0 }),
    )
    const certB = await t.run((ctx) =>
      ctx.db.insert('ptCertificados', { rondaId, rondaParticipanteId: rpB, estado: 'pendiente', intentos: 0, createdAt: 0, createdBy: 's', updatedAt: 0 }),
    )

    let creacionesCarpeta = 0
    let busquedasCarpeta = 0
    let subidas = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'at' })
      if (u.includes('/drive/v3/files?') && (!init?.method || init.method === 'GET')) {
        busquedasCarpeta += 1
        return Response.json({ files: [] })
      }
      if (u.includes('/drive/v3/files?supportsAllDrives=true&fields=id') && init?.method === 'POST') {
        creacionesCarpeta += 1
        const nombre = JSON.parse(String(init.body)).name as string
        return Response.json({ id: `folder-${nombre}` })
      }
      if (u.includes('uploadType=multipart')) {
        subidas += 1
        return Response.json({ id: `drive-cert-lote-${subidas}`, size: '500' })
      }
      return new Response('no', { status: 404 })
    }))

    const folderId = await t.action(internal.pt.certificate_generation.prepareBatch, { rondaId, certificateIds: [certA, certB] })
    expect(folderId).toBe('folder-Certificados')
    expect((await t.run((ctx) => ctx.db.get(rondaId)))?.certificadosDriveFolderId).toBe('folder-Certificados')

    const creacionesTrasBatch = creacionesCarpeta
    const busquedasTrasBatch = busquedasCarpeta
    expect(creacionesTrasBatch).toBe(4) // Archivos de la aplicación / Rondas / R-F3 / Certificados

    // Ahora ejecutamos generate para ambos certificados con el folderId y el intento reservado.
    await t.action(internal.pt.certificate_generation.generate, { certificateId: certA, intento: 1, driveFolderId: folderId! })
    await t.action(internal.pt.certificate_generation.generate, { certificateId: certB, intento: 1, driveFolderId: folderId! })

    // Ninguna generación volvió a buscar ni crear carpetas en Drive.
    expect(creacionesCarpeta).toBe(creacionesTrasBatch)
    expect(busquedasCarpeta).toBe(busquedasTrasBatch)
    expect(subidas).toBe(2)
    expect(await t.run((ctx) => ctx.db.get(certA))).toMatchObject({ estado: 'generado' })
    expect(await t.run((ctx) => ctx.db.get(certB))).toMatchObject({ estado: 'generado' })
  })
})

describe('informe general PT en Drive', () => {
  test('interno hasta publicar los resultados', async () => {
    const { t, rondaId, userA, admin: a } = await preparar()
    await t.run((ctx) => ctx.db.insert('ptEvaluaciones', { rondaId, estado: 'borrador_validado', updatedAt: 0, updatedBy: 's' }))
    const archivoId = await a.mutation(api.archivos.index.crearArchivoPendiente, { servidor: SERVIDOR, nombre: 'informe.pdf', mimeType: 'application/pdf', tamano: 50, driveFolderId: 'c', visibilidad: 'interna', rondaId })
    await a.mutation(api.archivos.index.registrarSesionSubida, { servidor: SERVIDOR, archivoId, driveSesionUrl: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=s' })
    await a.mutation(api.archivos.index.confirmarArchivo, { servidor: SERVIDOR, archivoId, driveFileId: 'drive-informe-1', tamano: 50 })
    await a.mutation(api.pt.scores.registrarInformeGeneral, { rondaId, archivoId, nombreArchivo: 'informe.pdf', contentType: 'application/pdf', size: 50 })
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId })).toBeNull()
    await a.mutation(api.pt.scores.publicarResultados, { rondaId })
    expect(await userA.query(api.pt.scores.getMiInformeUrl, { rondaId })).toMatchObject({ url: `/api/archivos/${archivoId}` })
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId })).toMatchObject({ nombre: 'informe.pdf' })
  })
})

describe('migrarStorageAArchivos', () => {
  async function sembrar(t: Awaited<ReturnType<typeof preparar>>['t'], rondaId: Id<'rondas'>, rpA: Id<'rondaParticipantes'>) {
    return t.run(async (ctx) => {
      const serieId = await ctx.db.insert('sgcEvidenciaSeries', { rondaId, formato: 'F-PSEA-20', seccion: null, nombre: 'F20', requerida: true, publicaParticipante: false, createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's' })
      const versiones = []
      for (let i = 1; i <= 3; i += 1) {
        const storageId = await ctx.storage.store(pdf())
        versiones.push(await ctx.db.insert('sgcEvidenciaVersiones', { serieId, rondaId, storageId, version: i, estado: 'reemplazada', fileName: `v${i}.pdf`, contentType: 'application/pdf', size: 15, createdAt: i, createdBy: 'staff@x', updatedAt: 0, updatedBy: 's' }))
      }
      const fichaId = await ctx.db.insert('fichasRegistro', { rondaParticipanteId: rpA, estacionamiento: false, decDatosCorrectos: false, decAceptaCondiciones: false, decCompromisos: false, decFirmaAutorizada: false, estado: 'borrador', createdAt: 0, updatedAt: 0 })
      const acompananteId = await ctx.db.insert('fichasAcompanantes', { fichaId, sortOrder: 1, nombreCompleto: 'Ana', documentoIdentidad: '1', rol: 'T', seguridadSocialArlStorageId: await ctx.storage.store(pdf()), seguridadSocialArlFileName: 'arl.pdf' })
      const borrado = await ctx.storage.store(pdf())
      await ctx.storage.delete(borrado)
      const huerfana = await ctx.db.insert('sgcEvidenciaVersiones', { serieId, rondaId, storageId: borrado, version: 9, estado: 'retirada', fileName: 'x.pdf', contentType: 'application/pdf', size: 1, createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's' })
      return { versiones, fichaId, acompananteId, huerfana }
    })
  }

  test('dryRun por defecto: plan sin escrituras y resumen por tabla', async () => {
    const { t, rondaId, rpA } = await preparar()
    const { huerfana } = await sembrar(t, rondaId, rpA)
    const r = await t.mutation(internal.migrations.migrarStorageAArchivos, { tabla: 'sgcEvidenciaVersiones' })
    // F4 (#13): en seco ya se informa el binario faltante y no entra en el plan.
    expect(r).toMatchObject({ dryRun: true, pendientes: 3, bytes: 45, migrados: 0, terminado: true, sinBinario: [`${huerfana}.storageId`] })
    expect(r.resumen.porTabla.sgcEvidenciaVersiones).toEqual({ revisadas: 4, pendientes: 3, bytes: 45, migrados: 0, sinBinario: 1 })
    expect(r.plan.map((p) => p.nombre)).toEqual(['v1.pdf', 'v2.pdf', 'v3.pdf'])
    expect(await t.run((ctx) => ctx.db.query('archivos').collect())).toHaveLength(0)
  })

  test('Hito 4 (#4, #5, #10): inventario completo (ptEvaluaciones.csvStorageId y ptInformes.storageId), ensayo global por tabla e inferencia MIME', async () => {
    const { t, rondaId, rpA, userA, userB } = await preparar()
    const ids = await t.run(async (ctx) => {
      // Blobs sin contentType para probar inferencia por extensión del nombre (#5).
      const csvSinMime = await ctx.storage.store(new Blob(['a,b\n1,2']))
      const pdfSinMime = await ctx.storage.store(new Blob(['%PDF-1.4 informe'], { type: 'application/octet-stream' }))
      const pdfPrivado = await ctx.storage.store(new Blob(['%PDF-1.4 borrador']))
      const evalId = await ctx.db.insert('ptEvaluaciones', { rondaId, estado: 'publicada', csvStorageId: csvSinMime, updatedAt: 0, updatedBy: 's' })
      const informePubId = await ctx.db.insert('ptInformes', { rondaId, rondaParticipanteId: rpA, storageId: pdfSinMime, nombreArchivo: 'reporte-a.pdf', publicado: true, createdAt: 0, createdBy: 's' })
      const informePrivId = await ctx.db.insert('ptInformes', { rondaId, rondaParticipanteId: rpA, storageId: pdfPrivado, nombreArchivo: 'borrador.pdf', publicado: false, createdAt: 0, createdBy: 's' })
      return { evalId, informePubId, informePrivId }
    })

    // Ensayo global `tabla: 'todas'` agrega por tabla sin escribir nada (#10).
    const globalSeco = await t.mutation(internal.migrations.migrarStorageAArchivos, { tabla: 'todas' })
    expect(globalSeco).toMatchObject({ tabla: 'todas', dryRun: true, pendientes: 3, migrados: 0, terminado: true })
    expect(globalSeco.resumen.porTabla.ptEvaluaciones).toMatchObject({ pendientes: 1 })
    expect(globalSeco.resumen.porTabla.ptInformes).toMatchObject({ pendientes: 2 })
    expect(await t.run((ctx) => ctx.db.query('archivos').collect())).toHaveLength(0)
    await expect(t.mutation(internal.migrations.migrarStorageAArchivos, { tabla: 'todas', dryRun: false })).rejects.toThrow(/tabla por tabla/)

    // Fase 1 real sobre ptEvaluaciones y ptInformes.
    await t.mutation(internal.migrations.migrarStorageAArchivos, { tabla: 'ptEvaluaciones', dryRun: false })
    await t.mutation(internal.migrations.migrarStorageAArchivos, { tabla: 'ptInformes', dryRun: false })

    const ev = await t.run((ctx) => ctx.db.get(ids.evalId))
    expect(ev?.csvArchivoId).toBeTruthy()
    const csvArch = await t.run((ctx) => ctx.db.get(ev!.csvArchivoId!))
    expect(csvArch).toMatchObject({ mimeType: 'text/csv', visibilidad: 'interna', proveedor: 'convex' })
    // El CSV interno nunca es visible al participante aunque la evaluación esté publicada.
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: ev!.csvArchivoId! })).toBeNull()

    const infPub = await t.run((ctx) => ctx.db.get(ids.informePubId))
    const infPriv = await t.run((ctx) => ctx.db.get(ids.informePrivId))
    expect(await t.run((ctx) => ctx.db.get(infPub!.archivoId!))).toMatchObject({ mimeType: 'application/pdf', visibilidad: 'participante' })
    expect(await t.run((ctx) => ctx.db.get(infPriv!.archivoId!))).toMatchObject({ mimeType: 'application/pdf', visibilidad: 'interna' })
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: infPub!.archivoId! })).not.toBeNull()
    expect(await userB.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: infPub!.archivoId! })).toBeNull()
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: infPriv!.archivoId! })).toBeNull()
  })

  test('por lotes con cursor, idempotente y sin tocar binarios faltantes', async () => {
    const { t, rondaId, rpA, userA } = await preparar()
    const { versiones, huerfana } = await sembrar(t, rondaId, rpA)
    let cursor: string | null = null
    let migrados = 0
    let lotes = 0
    const sinBinario: string[] = []
    do {
      const r: { migrados: number; cursor: string | null; sinBinario: string[] } = await t.mutation(internal.migrations.migrarStorageAArchivos, { tabla: 'sgcEvidenciaVersiones', dryRun: false, cursor, limite: 2 })
      migrados += r.migrados
      sinBinario.push(...r.sinBinario)
      cursor = r.cursor
      lotes += 1
    } while (cursor)
    expect(lotes).toBe(2)
    expect(migrados).toBe(3)
    expect(sinBinario).toEqual([`${huerfana}.storageId`])

    const v1 = await t.run((ctx) => ctx.db.get(versiones[0]))
    expect(v1?.archivoId).toBeTruthy()
    expect(v1?.storageId).toBeTruthy() // se conserva para rollback
    const archivo = await t.run((ctx) => ctx.db.get(v1!.archivoId!))
    expect(archivo).toMatchObject({ proveedor: 'convex', storageId: v1!.storageId, visibilidad: 'interna', estado: 'activo', entidadTipo: 'sgcEvidenciaVersiones', tamano: 15, mimeType: 'application/pdf' })
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: v1!.archivoId! })).toBeNull()

    const otra = await t.mutation(internal.migrations.migrarStorageAArchivos, { tabla: 'sgcEvidenciaVersiones', dryRun: false })
    expect(otra).toMatchObject({ migrados: 0 })
    expect(await t.run((ctx) => ctx.db.query('archivos').collect())).toHaveLength(3)
  })

  test('ARL heredado: queda visible solo para su participante', async () => {
    const { t, rondaId, rpA, userA, userB } = await preparar()
    const { acompananteId, fichaId } = await sembrar(t, rondaId, rpA)
    await t.mutation(internal.migrations.migrarStorageAArchivos, { tabla: 'fichasAcompanantes', dryRun: false })
    const fila = await t.run((ctx) => ctx.db.get(acompananteId))
    const archivoId = fila!.seguridadSocialArlArchivoId!
    expect(await t.run((ctx) => ctx.db.get(archivoId))).toMatchObject({ visibilidad: 'participante', rondaParticipanteId: rpA, entidadTipo: 'fichasRegistro', entidadId: fichaId })
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId })).toMatchObject({ proveedor: 'convex' })
    expect(await userB.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId })).toBeNull()
  })

  test('tabla no migrable y límite inválido', async () => {
    const { t } = await preparar()
    await expect(t.mutation(internal.migrations.migrarStorageAArchivos, { tabla: 'rondas' })).rejects.toThrow(/no migrable/)
    await expect(t.mutation(internal.migrations.migrarStorageAArchivos, { tabla: 'ptCertificados', limite: 1000 })).rejects.toThrow(/limite/)
  })

  test('fase 2: reclamo atómico, validación de driveFileId/tamaño, rondaCodigo y paginación por bytes', async () => {
    const { t, rondaId, rpA, userA, admin: a } = await preparar()
    await sembrar(t, rondaId, rpA)
    await t.mutation(internal.migrations.migrarStorageAArchivos, { tabla: 'sgcEvidenciaVersiones', dryRun: false })
    const lote = await a.query(api.archivos.index.heredadosPendientesDeCopia, { servidor: SERVIDOR })
    expect(lote.pendientes).toHaveLength(3)
    expect(lote.pendientes[0].rondaCodigo).toBe('R-F3')
    await expect(userA.query(api.archivos.index.heredadosPendientesDeCopia, { servidor: SERVIDOR })).rejects.toThrow()

    const { archivoId } = lote.pendientes[0]
    // Reclamo atómico (#6): solo una ejecución lo obtiene hasta expirar TTL.
    expect(await a.mutation(api.archivos.index.reclamarCopiaADrive, { servidor: SERVIDOR, archivoId, ejecucionId: 'ej-1', ahora: 1_000 })).toEqual({ reclamado: true, motivo: null })
    expect(await a.mutation(api.archivos.index.reclamarCopiaADrive, { servidor: SERVIDOR, archivoId, ejecucionId: 'ej-2', ahora: 2_000 })).toEqual({ reclamado: false, motivo: 'en_curso' })
    // Tras expirar TTL otra ejecución puede reclamar.
    expect(await a.mutation(api.archivos.index.reclamarCopiaADrive, { servidor: SERVIDOR, archivoId, ejecucionId: 'ej-2', ahora: 1_000 + RECLAMO_COPIA_TTL_MS + 1 })).toEqual({ reclamado: true, motivo: null })

    // Validaciones en marcarCopiadoADrive (#6): formato driveFileId, ejecucionId, tamaño.
    await expect(a.mutation(api.archivos.index.marcarCopiadoADrive, { servidor: SERVIDOR, archivoId, driveFileId: 'corto', driveFolderId: 'c', tamano: 15, ejecucionId: 'ej-2' })).rejects.toThrow(/Drive no válido/)
    await expect(a.mutation(api.archivos.index.marcarCopiadoADrive, { servidor: SERVIDOR, archivoId, driveFileId: 'drive-archivo-d', driveFolderId: 'c', tamano: 15, ejecucionId: 'ej-1' })).rejects.toThrow(/no pertenece/)
    await expect(a.mutation(api.archivos.index.marcarCopiadoADrive, { servidor: SERVIDOR, archivoId, driveFileId: 'drive-archivo-d', driveFolderId: 'c', tamano: 999, ejecucionId: 'ej-2' })).rejects.toThrow(/no coincide/)

    await a.mutation(api.archivos.index.marcarCopiadoADrive, { servidor: SERVIDOR, archivoId, driveFileId: 'drive-archivo-d', driveFolderId: 'c', tamano: 15, ejecucionId: 'ej-2', md5: 'a'.repeat(32), sha256: 'b'.repeat(64) })
    // Ya no es `convex`: un segundo marcado falla.
    await expect(a.mutation(api.archivos.index.marcarCopiadoADrive, { servidor: SERVIDOR, archivoId, driveFileId: 'drive-archivo-d2', driveFolderId: 'c', tamano: 15 })).rejects.toThrow(/no está pendiente/)

    // Paginación limitada por `maxBytes` (#8): quedan 2 de 15 bytes -> con maxBytes=20 devuelve 1 por página.
    const vistos: string[] = []
    let cursor: string | null = null
    let paginas = 0
    do {
      const r: { pendientes: Array<{ archivoId: string }>; cursor: string | null; detenidoPorBytes: boolean } = await a.query(
        api.archivos.index.heredadosPendientesDeCopia,
        { servidor: SERVIDOR, limite: 10, maxBytes: 20, cursor },
      )
      vistos.push(...r.pendientes.map((p) => p.archivoId))
      if (paginas === 0) expect(r.detenidoPorBytes).toBe(true)
      cursor = r.cursor
      paginas += 1
    } while (cursor)
    expect(paginas).toBe(2)
    expect(new Set(vistos).size).toBe(2)
    expect(await t.run((ctx) => ctx.db.get(archivoId))).toMatchObject({
      proveedor: 'drive',
      driveFileId: 'drive-archivo-d',
      md5: 'a'.repeat(32),
      sha256: 'b'.repeat(64),
      copiaReclamadaPor: null,
    })
  })

  test('Hito 4 (#11): fase 3 en seco y real borra solo originales verificados, maduros y sin único origen ajeno', async () => {
    const { t, rondaId, rpA, admin: a, adminSgc: sgc, userA } = await preparar()
    const ahora = 20 * 24 * 60 * 60 * 1000 // día 20
    const diezDiasAtras = ahora - 10 * 24 * 60 * 60 * 1000
    const dosDiasAtras = ahora - 2 * 24 * 60 * 60 * 1000

    const datos = await t.run(async (ctx) => {
      const sElegible = await ctx.storage.store(pdf())
      const sReciente = await ctx.storage.store(pdf())
      const sSinHash = await ctx.storage.store(pdf())
      const sCompartido = await ctx.storage.store(pdf())

      const certElegible = await ctx.db.insert('ptCertificados', { rondaId, rondaParticipanteId: rpA, estado: 'generado', storageId: sElegible, intentos: 1, createdAt: 0, createdBy: 's', updatedAt: 0 })
      const archElegible = await ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-elegible-1', driveFolderId: 'c', storageId: sElegible,
        nombre: 'ok.pdf', mimeType: 'application/pdf', tamano: 15, rondaId, entidadTipo: 'ptCertificados', entidadId: certElegible,
        visibilidad: 'participante', rondaParticipanteId: rpA, estado: 'activo', subidoPor: 's', subidoAt: 1,
        copiadoADriveAt: diezDiasAtras, md5: '1'.repeat(32), sha256: '2'.repeat(64),
      })
      await ctx.db.patch(certElegible, { archivoId: archElegible })

      // Reciente (< 7 días): debe omitirse.
      const archReciente = await ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-reciente-2', driveFolderId: 'c', storageId: sReciente,
        nombre: 'reciente.pdf', mimeType: 'application/pdf', tamano: 15, rondaId, entidadTipo: 'sgcEvidenciaVersiones', entidadId: 'x',
        visibilidad: 'interna', rondaParticipanteId: null, estado: 'activo', subidoPor: 's', subidoAt: 2,
        copiadoADriveAt: dosDiasAtras, md5: '3'.repeat(32),
      })

      // Sin verificación de resumen: debe omitirse.
      const archSinHash = await ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-sinhash-3', driveFolderId: 'c', storageId: sSinHash,
        nombre: 'sinhash.pdf', mimeType: 'application/pdf', tamano: 15, rondaId, entidadTipo: 'sgcEvidenciaVersiones', entidadId: 'y',
        visibilidad: 'interna', rondaParticipanteId: null, estado: 'activo', subidoPor: 's', subidoAt: 3,
        copiadoADriveAt: diezDiasAtras,
      })

      // Compartido con un registro de dominio que todavía NO tiene `archivoId` (único origen): debe omitirse.
      const archCompartido = await ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-compart-4', driveFolderId: 'c', storageId: sCompartido,
        nombre: 'comp.pdf', mimeType: 'application/pdf', tamano: 15, rondaId, entidadTipo: 'ptInformes', entidadId: 'z',
        visibilidad: 'interna', rondaParticipanteId: null, estado: 'activo', subidoPor: 's', subidoAt: 4,
        copiadoADriveAt: diezDiasAtras, sha256: '4'.repeat(64),
      })
      await ctx.db.insert('ptInformes', { rondaId, rondaParticipanteId: null, storageId: sCompartido, nombreArchivo: 'huerfano.pdf', publicado: false, createdAt: 0, createdBy: 's' })

      return { sElegible, sReciente, sSinHash, sCompartido, certElegible, archElegible, archReciente, archSinHash, archCompartido }
    })

    // Rol `admin_sgc` rechazado (solo `admin` estricto).
    await expect(sgc.mutation(api.archivos.index.depurarStorageMigrado, { servidor: SERVIDOR, ahora })).rejects.toThrow(/rol admin/)

    // En seco (por defecto): no borra nada y reporta elegible + motivos de omisión.
    const seco = await a.mutation(api.archivos.index.depurarStorageMigrado, { servidor: SERVIDOR, ahora })
    expect(seco).toMatchObject({
      fase: 3,
      dryRun: true,
      borrados: [],
      omitidos: {
        sinVerificacion: 1,
        antiguedadInsuficiente: 1,
        referenciadoComoUnicoOrigen: 1,
        sinBinarioStorage: 0,
      },
      resumen: { elegibles: 1, borrados: 0, bytesRecuperables: 15, omitidos: 3 },
    })
    expect(seco.elegibles.map((e) => e.archivoId)).toEqual([datos.archElegible])
    expect(await t.run((ctx) => ctx.db.system.get(datos.sElegible))).not.toBeNull()

    // Ejecución real (`dryRun: false` explícito): borra solo sElegible y mantiene la lectura vía Drive.
    const real = await a.mutation(api.archivos.index.depurarStorageMigrado, { servidor: SERVIDOR, dryRun: false, ahora })
    expect(real).toMatchObject({
      fase: 3,
      dryRun: false,
      borrados: [datos.archElegible],
      resumen: { elegibles: 1, borrados: 1, bytesRecuperables: 15, omitidos: 3 },
    })

    // sElegible borrado en `_storage`, constancia en `archivos.storageBorradoAt`, y dominio coherente sin puntero roto.
    expect(await t.run((ctx) => ctx.db.system.get(datos.sElegible))).toBeNull()
    expect(await t.run((ctx) => ctx.db.get(datos.archElegible))).toMatchObject({ storageBorradoAt: ahora, proveedor: 'drive' })
    expect(await t.run((ctx) => ctx.db.get(datos.certElegible))).toMatchObject({ archivoId: datos.archElegible, storageId: null })
    // El participante sigue leyendo su certificado por Drive (`/api/archivos/<id>`).
    expect(await userA.query(api.pt.certificates.getMine, { rondaId })).toMatchObject({ estado: 'generado', url: `/api/archivos/${datos.archElegible}` })

    // Los omitidos conservan intacto su binario en `_storage`.
    expect(await t.run((ctx) => ctx.db.system.get(datos.sReciente))).not.toBeNull()
    expect(await t.run((ctx) => ctx.db.system.get(datos.sSinHash))).not.toBeNull()
    expect(await t.run((ctx) => ctx.db.system.get(datos.sCompartido))).not.toBeNull()
  })
})
