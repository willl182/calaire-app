// @vitest-environment edge-runtime

import { convexTest } from 'convex-test'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { api, internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import schema from './schema'
import { GENERACION_TTL_MS, TAMANO_LOTE_CERTIFICADOS } from './pt/certificates'
import { decidirAccionTrasErrorConfirmacion } from './pt/certificate_generation'
import { RECLAMO_COPIA_TTL_MS } from './archivos/index'
import { analizarEnlaceStorage, consultasDominioArchivo, consultasDominioStorage, LIMITE_FILAS_ENLACES_POR_TABLA, relacionEnlaceStorage } from './archivos/migracion'
import { normalizarSha256 } from '../src/lib/archivos-migracion'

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
  vi.useRealTimers()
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
const SHA256_PDF = '5ebec4c47b5e04b49c995e8c4b523dfa7c413381c119c101c377d57b92040493'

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
    expect(await userA.query(api.pt.certificates.getMine, { rondaId })).toMatchObject({ estado: 'generado', url: '/ronda/R-F3/resultados/certificado' })
    expect(await userA.mutation(api.pt.certificates.getMineDownload, { rondaId, servidor: SERVIDOR })).toMatchObject({ url: `/api/archivos/${archivoId}` })
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: archivoId! })).toMatchObject({ proveedor: 'drive', driveFileId: 'drive-cert-1' })
    expect(await userB.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: archivoId! })).toBeNull()
    expect(await a.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: archivoId! })).not.toBeNull()
  })

  test('el certificado heredado anuncia la ruta de la app y solo el servidor resuelve Storage', async () => {
    const { t, rondaId, rpA, userA, userB } = await preparar()
    const codigo = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(pdf())
      await ctx.db.insert('ptCertificados', {
        rondaId, rondaParticipanteId: rpA, estado: 'generado', storageId, intentos: 1, createdAt: 0, createdBy: 's', updatedAt: 0,
      })
      return (await ctx.db.get(rondaId))!.codigo
    })
    const fn = api.pt.certificates.getMineDownload
    expect(await userA.query(api.pt.certificates.getMine, { rondaId })).toMatchObject({
      estado: 'generado', url: `/ronda/${codigo}/resultados/certificado`,
    })
    await expect(userA.mutation(fn, { rondaId, servidor: '' })).rejects.toThrow(/reservada al servidor/)
    expect(await userB.mutation(fn, { rondaId, servidor: SERVIDOR })).toBeNull()
    expect(await userA.mutation(fn, { rondaId, servidor: SERVIDOR })).toMatchObject({ url: expect.stringMatching(/^https?:/) })
  })

  test('los rangos de continuación no escriben otra auditoría de descarga', async () => {
    const { t, rondaId, rpA, userA } = await preparar()
    await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(pdf())
      await ctx.db.insert('ptCertificados', {
        rondaId, rondaParticipanteId: rpA, estado: 'generado', storageId,
        intentos: 1, createdAt: 0, createdBy: 's', updatedAt: 0,
      })
    })
    const args = { rondaId, servidor: SERVIDOR }
    const primera = await userA.mutation(api.pt.certificates.getMineDownload, { ...args, auditar: true })
    expect(primera).not.toBeNull()
    expect(await userA.mutation(api.pt.certificates.getMineDownload, { ...args, auditar: false })).toEqual(primera)
    const audit = await t.run((ctx) => ctx.db.query('sgcAuditLog').collect())
    expect(audit.filter((ev) => ev.evento === 'pt.certificado.descargado')).toHaveLength(1)
  })

  test.each(['intento perdedor', 'respuesta de subida perdida'] as const)('conserva la tarea de papelera de un certificado descartado: %s', async (motivo) => {
    for (const [k, val] of Object.entries(driveEnv)) vi.stubEnv(k, val)
    const { t, rondaId, rpA } = await preparar()
    const certificateId = await t.run(async (ctx) => {
      await ctx.db.patch(rondaId, { certificadosDriveFolderId: 'carpeta-fija' })
      return ctx.db.insert('ptCertificados', {
        rondaId, rondaParticipanteId: rpA, estado: 'pendiente', intentos: 0, createdAt: 0, createdBy: 's', updatedAt: 0,
      })
    })
    let ganador: Id<'archivos'> | null = null
    const papelera = vi.fn(() => new Response('fallo temporal', { status: 500 }))
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'at' })
      if (u.includes('uploadType=multipart')) {
        if (motivo === 'respuesta de subida perdida') throw new Error('se perdió la respuesta')
        const cert = await t.run((ctx) => ctx.db.get(certificateId))
        const intento = await t.mutation(internal.pt.certificates.markGenerating, {
          certificateId, ahora: cert!.generandoDesde! + GENERACION_TTL_MS + 1,
        })
        ganador = await t.mutation(internal.pt.certificates.crearArchivoCertificado, {
          certificateId, nombre: 'ganador.pdf', tamano: 500, driveFolderId: 'carpeta-fija', intento: intento!,
        })
        await t.mutation(internal.pt.certificates.markResultDrive, {
          certificateId, archivoId: ganador!, driveFileId: 'drive-ganador', driveFolderId: 'carpeta-fija', tamano: 500, intento: intento!,
        })
        return Response.json({ id: 'drive-perdedor', size: '500' })
      }
      if (init?.method === 'PATCH') return papelera()
      if (u.includes('/drive/v3/files?')) return Response.json({ files: [{ id: 'drive-sin-respuesta' }] })
      return new Response('inesperado', { status: 404 })
    }))

    await t.action(internal.pt.certificate_generation.generate, { certificateId })
    const ahora = Date.now() + 60 * 60 * 1000
    const { pendientes } = await t.query(internal.archivos.limpieza.listarPapeleraPendiente, { ahora })
    expect(pendientes).toEqual([{ _id: expect.any(String), driveFileId: ganador ? 'drive-perdedor' : null }])
    expect(await t.run((ctx) => ctx.db.get(pendientes[0]._id))).toMatchObject({ estado: 'retirado', papeleraIntentos: 0 })
    await t.action(internal.archivos.papelera.procesarPapeleraPendiente, { ahora })
    expect(papelera).toHaveBeenCalledTimes(ganador ? 2 : 1)
    expect(await t.run((ctx) => ctx.db.get(pendientes[0]._id))).toMatchObject({ papeleraPendiente: true, papeleraIntentos: 1 })
    if (ganador) {
      expect(await t.run((ctx) => ctx.db.get(ganador!))).toMatchObject({ estado: 'activo', driveFileId: 'drive-ganador' })
      expect(await t.run((ctx) => ctx.db.get(certificateId))).toMatchObject({ estado: 'generado', archivoId: ganador })
    } else {
      expect(await t.run((ctx) => ctx.db.get(certificateId))).toMatchObject({ estado: 'fallido' })
    }
  }, 30_000)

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
    expect(await t.query(internal.archivos.limpieza.listarPapeleraPendiente, { ahora: Date.now() })).toEqual({ pendientes: [], cursor: null })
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
    await expect(a.mutation(api.pt.scores.registrarInformeGeneral, {
      rondaId, archivoId, nombreArchivo: 'informe.pdf', contentType: 'application/pdf', size: 49,
    })).rejects.toMatchObject({ data: { codigo: 400, mensaje: 'El tamaño del archivo no coincide con el declarado.' } })
    await a.mutation(api.pt.scores.registrarInformeGeneral, { rondaId, archivoId, nombreArchivo: 'informe.pdf', contentType: 'application/pdf', size: 50 })
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId })).toBeNull()
    await a.mutation(api.pt.scores.publicarResultados, { rondaId })
    expect(await userA.query(api.pt.scores.getMiInformeUrl, { servidor: SERVIDOR, rondaId })).toMatchObject({ url: `/api/archivos/${archivoId}` })
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId })).toMatchObject({ nombre: 'informe.pdf' })
  })

  test('H2 (punto 3): reemplazar el informe general retira el archivo anterior con papelera pendiente', async () => {
    const { t, rondaId, userA, admin: a } = await preparar()
    await t.run((ctx) => ctx.db.insert('ptEvaluaciones', { rondaId, estado: 'borrador_validado', updatedAt: 0, updatedBy: 's' }))

    const subirInforme = async (nombre: string, driveFileId: string) => {
      const id = await a.mutation(api.archivos.index.crearArchivoPendiente, { servidor: SERVIDOR, nombre, mimeType: 'application/pdf', tamano: 50, driveFolderId: 'c', visibilidad: 'interna', rondaId })
      await a.mutation(api.archivos.index.registrarSesionSubida, { servidor: SERVIDOR, archivoId: id, driveSesionUrl: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=s' })
      await a.mutation(api.archivos.index.confirmarArchivo, { servidor: SERVIDOR, archivoId: id, driveFileId, tamano: 50 })
      return id
    }

    const informe1 = await subirInforme('informe-v1.pdf', 'drive-inf-1')
    const informe2 = await subirInforme('informe-v2.pdf', 'drive-inf-2')
    await a.mutation(api.pt.scores.registrarInformeGeneral, { rondaId, archivoId: informe1, nombreArchivo: 'informe-v1.pdf', contentType: 'application/pdf', size: 50 })
    await a.mutation(api.pt.scores.registrarInformeGeneral, { rondaId, archivoId: informe2, nombreArchivo: 'informe-v2.pdf', contentType: 'application/pdf', size: 50 })

    expect(await t.run((ctx) => ctx.db.get(informe1))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })
    expect(await t.run((ctx) => ctx.db.get(informe2))).toMatchObject({ estado: 'activo' })
    await a.mutation(api.pt.scores.publicarResultados, { rondaId })
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: informe1 })).toBeNull()
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: informe2 })).toMatchObject({ nombre: 'informe-v2.pdf' })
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
    vi.setSystemTime(1_000)
    expect(await a.mutation(api.archivos.index.reclamarCopiaADrive, { servidor: SERVIDOR, archivoId, ejecucionId: 'ej-1' })).toEqual({ reclamado: true, motivo: null })
    vi.setSystemTime(2_000)
    expect(await a.mutation(api.archivos.index.reclamarCopiaADrive, { servidor: SERVIDOR, archivoId, ejecucionId: 'ej-2' })).toEqual({ reclamado: false, motivo: 'en_curso' })
    // Tras expirar TTL otra ejecución puede reclamar.
    vi.setSystemTime(1_000 + RECLAMO_COPIA_TTL_MS + 1)
    expect(await a.mutation(api.archivos.index.reclamarCopiaADrive, { servidor: SERVIDOR, archivoId, ejecucionId: 'ej-2' })).toEqual({ reclamado: true, motivo: null })

    // Validaciones en marcarCopiadoADrive (#6): formato driveFileId, ejecucionId, tamaño.
    await expect(a.mutation(api.archivos.index.marcarCopiadoADrive, { servidor: SERVIDOR, archivoId, driveFileId: 'corto', driveFolderId: 'c', tamano: 15, ejecucionId: 'ej-2' })).rejects.toThrow(/Drive no válido/)
    await expect(a.mutation(api.archivos.index.marcarCopiadoADrive, { servidor: SERVIDOR, archivoId, driveFileId: 'drive-archivo-d', driveFolderId: 'c', tamano: 15, ejecucionId: 'ej-1' })).rejects.toThrow(/no pertenece/)
    await expect(a.mutation(api.archivos.index.marcarCopiadoADrive, { servidor: SERVIDOR, archivoId, driveFileId: 'drive-archivo-d', driveFolderId: 'c', tamano: 999, ejecucionId: 'ej-2' })).rejects.toThrow(/no coincide/)

    await a.mutation(api.archivos.index.marcarCopiadoADrive, { servidor: SERVIDOR, archivoId, driveFileId: 'drive-archivo-d', driveFolderId: 'c', tamano: 15, ejecucionId: 'ej-2', md5: 'a'.repeat(32), sha256: 'b'.repeat(64) })
    // Ya no es `convex`: un segundo marcado falla (con ejecucionId obligatorio, M1).
    await expect(a.mutation(api.archivos.index.marcarCopiadoADrive, { servidor: SERVIDOR, archivoId, driveFileId: 'drive-archivo-d2', driveFolderId: 'c', tamano: 15, ejecucionId: 'ej-2' })).rejects.toThrow(/no está pendiente/)

    // Paginación opaca con `.paginate()` (I1): quedan 2 -> con limite=1 devuelve 1 por página.
    const vistos: string[] = []
    let cursor: string | null = null
    let paginas = 0
    do {
      const r: { pendientes: Array<{ archivoId: string }>; cursor: string | null } = await a.query(
        api.archivos.index.heredadosPendientesDeCopia,
        { servidor: SERVIDOR, limite: 1, cursor },
      )
      vistos.push(...r.pendientes.map((p) => p.archivoId))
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

  test('M1 / M7: reclamo atómico concurrente real en Convex y rechazo de marcarCopiadoADrive sin reclamo', async () => {
    const { t, rondaId, rpA, admin: a } = await preparar()
    await sembrar(t, rondaId, rpA)
    await t.mutation(internal.migrations.migrarStorageAArchivos, { tabla: 'sgcEvidenciaVersiones', dryRun: false })
    const lote = await a.query(api.archivos.index.heredadosPendientesDeCopia, { servidor: SERVIDOR })
    const archivoId = lote.pendientes[0].archivoId

    // Sin reclamo previo, marcarCopiadoADrive falla siempre (ejecucionId obligatorio).
    await expect(
      a.mutation(api.archivos.index.marcarCopiadoADrive, {
        servidor: SERVIDOR, archivoId, driveFileId: 'drive-sin-reclamo-1', driveFolderId: 'c', tamano: 15, ejecucionId: 'ej-sin-reclamo',
      }),
    ).rejects.toThrow(/no pertenece/)

    // Dos ejecuciones reclaman concurrentemente contra Convex real: solo una gana.
    const [r1, r2] = await Promise.all([
      a.mutation(api.archivos.index.reclamarCopiaADrive, { servidor: SERVIDOR, archivoId, ejecucionId: 'ej-A' }),
      a.mutation(api.archivos.index.reclamarCopiaADrive, { servidor: SERVIDOR, archivoId, ejecucionId: 'ej-B' }),
    ])
    expect([r1.reclamado, r2.reclamado].filter(Boolean)).toHaveLength(1)
    const ganadora = r1.reclamado ? 'ej-A' : 'ej-B'
    const perdedora = r1.reclamado ? 'ej-B' : 'ej-A'

    await expect(
      a.mutation(api.archivos.index.marcarCopiadoADrive, {
        servidor: SERVIDOR, archivoId, driveFileId: 'drive-perdedor-1', driveFolderId: 'c', tamano: 15, ejecucionId: perdedora,
      }),
    ).rejects.toThrow(/no pertenece/)

    await a.mutation(api.archivos.index.marcarCopiadoADrive, {
      servidor: SERVIDOR, archivoId, driveFileId: 'drive-ganador-1', driveFolderId: 'c', tamano: 15, ejecucionId: ganadora, md5: 'a'.repeat(32),
    })
    expect(await a.query(api.archivos.index.estadoArchivoMigracion, { servidor: SERVIDOR, archivoId })).toMatchObject({
      estado: 'activo',
      proveedor: 'drive',
      driveFileId: 'drive-ganador-1',
    })
  })

  test('I1: >200 filas empatadas en subidoAt se recorren todas exactamente una vez en seco y en real', async () => {
    const { t, rondaId, admin: a } = await preparar()
    const subidoEmpatado = 1_700_000_000_000
    const total = 220

    const creados = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(pdf())
      const ids: Array<Id<'archivos'>> = []
      for (let i = 0; i < total; i += 1) {
        ids.push(
          await ctx.db.insert('archivos', {
            proveedor: 'convex',
            driveFileId: null,
            driveFolderId: null,
            storageId,
            nombre: `empate-${i}.pdf`,
            mimeType: 'application/pdf',
            tamano: 15,
            rondaId,
            entidadTipo: 'sgcEvidenciaVersiones',
            entidadId: `e-${i}`,
            visibilidad: 'interna',
            rondaParticipanteId: null,
            estado: 'activo',
            subidoPor: 'migracion',
            subidoAt: subidoEmpatado,
          }),
        )
      }
      return ids
    })

    // En seco: sin mutar registros, todas las 220 filas empatadas se visitan exactamente una vez.
    const vistosSeco: string[] = []
    let cursorSeco: string | null = null
    let paginasSeco = 0
    do {
      const res: { pendientes: Array<{ archivoId: Id<'archivos'> }>; cursor: string | null } = await a.query(
        api.archivos.index.heredadosPendientesDeCopia,
        { servidor: SERVIDOR, limite: 25, cursor: cursorSeco },
      )
      vistosSeco.push(...res.pendientes.map((p) => p.archivoId))
      cursorSeco = res.cursor
      paginasSeco += 1
    } while (cursorSeco)
    expect(paginasSeco).toBeGreaterThanOrEqual(9)
    expect(vistosSeco).toHaveLength(total)
    expect(new Set(vistosSeco).size).toBe(total)
    expect(new Set(vistosSeco)).toEqual(new Set(creados))

    // En real: mutando cada página a proveedor=drive a medida que se avanza con el cursor.
    const vistosReal: string[] = []
    let cursorReal: string | null = null
    do {
      const res: { pendientes: Array<{ archivoId: Id<'archivos'> }>; cursor: string | null } = await a.query(
        api.archivos.index.heredadosPendientesDeCopia,
        { servidor: SERVIDOR, limite: 25, cursor: cursorReal },
      )
      for (const item of res.pendientes) {
        const ej = `ej-${vistosReal.length}`
        const rec = await a.mutation(api.archivos.index.reclamarCopiaADrive, { servidor: SERVIDOR, archivoId: item.archivoId, ejecucionId: ej })
        expect(rec.reclamado).toBe(true)
        await a.mutation(api.archivos.index.marcarCopiadoADrive, {
          servidor: SERVIDOR,
          archivoId: item.archivoId,
          driveFileId: `drive-empate-${String(vistosReal.length).padStart(4, '0')}`,
          driveFolderId: 'carp',
          tamano: 15,
          ejecucionId: ej,
          md5: 'a'.repeat(32),
        })
        vistosReal.push(item.archivoId)
      }
      cursorReal = res.cursor
    } while (cursorReal)
    expect(vistosReal).toHaveLength(total)
    expect(new Set(vistosReal).size).toBe(total)

    const restantes = await a.query(api.archivos.index.heredadosPendientesDeCopia, { servidor: SERVIDOR, limite: 50 })
    expect(restantes.pendientes).toHaveLength(0)
  })

  test('B1 / M4 / M5: fase 3 exige comprobante verificado, rechaza antiguedad 0, desduplica storageId compartido y conserva lectura Drive', async () => {
    const { t, rondaId, rpA, admin: a, adminSgc: sgc, userA } = await preparar()
    const ahora = 20 * 24 * 60 * 60 * 1000 // día 20
    vi.setSystemTime(ahora)
    const diezDiasAtras = ahora - 10 * 24 * 60 * 60 * 1000
    const dosDiasAtras = ahora - 2 * 24 * 60 * 60 * 1000

    const datos = await t.run(async (ctx) => {
      const sElegible = await ctx.storage.store(pdf())
      const sReciente = await ctx.storage.store(pdf())
      const sSinHash = await ctx.storage.store(pdf())
      const sCompartido = await ctx.storage.store(pdf())
      const sDuplicado = await ctx.storage.store(pdf())

      const certElegible = await ctx.db.insert('ptCertificados', { rondaId, rondaParticipanteId: rpA, estado: 'generado', storageId: sElegible, intentos: 1, createdAt: 0, createdBy: 's', updatedAt: 0 })
      const archElegible = await ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-elegible-1', driveFolderId: 'c', storageId: sElegible,
        nombre: 'ok.pdf', mimeType: 'application/pdf', tamano: 15, rondaId, entidadTipo: 'ptCertificados', entidadId: certElegible,
        visibilidad: 'participante', rondaParticipanteId: rpA, estado: 'activo', subidoPor: 's', subidoAt: 1,
        copiadoADriveAt: diezDiasAtras, md5: '1'.repeat(32), sha256: SHA256_PDF,
      })
      await ctx.db.patch(certElegible, { archivoId: archElegible })

      // Reciente (< 7 días): debe omitirse.
      const archReciente = await ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-reciente-2', driveFolderId: 'c', storageId: sReciente,
        nombre: 'reciente.pdf', mimeType: 'application/pdf', tamano: 15, rondaId, entidadTipo: 'sgcEvidenciaVersiones', entidadId: 'x',
        visibilidad: 'interna', rondaParticipanteId: null, estado: 'activo', subidoPor: 's', subidoAt: 2,
        copiadoADriveAt: dosDiasAtras, md5: '3'.repeat(32),
      })

      // Sin verificación de resumen (pre-Hito-4): debe omitirse y contarse en fueraDeAlcance.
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
        copiadoADriveAt: diezDiasAtras, sha256: SHA256_PDF,
      })
      await ctx.db.insert('ptInformes', { rondaId, rondaParticipanteId: null, storageId: sCompartido, nombreArchivo: 'huerfano.pdf', publicado: false, createdAt: 0, createdBy: 's' })

      // Dos registros verificados que comparten el mismo storageId (M4: bytesRecuperables desduplicado).
      const archDup1 = await ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-dup-5', driveFolderId: 'c', storageId: sDuplicado,
        nombre: 'dup1.pdf', mimeType: 'application/pdf', tamano: 15, rondaId, entidadTipo: 'registrosSgc', entidadId: 'd1',
        visibilidad: 'interna', rondaParticipanteId: null, estado: 'activo', subidoPor: 's', subidoAt: 5,
        copiadoADriveAt: diezDiasAtras, md5: '5'.repeat(32),
      })
      const archDup2 = await ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-dup-6', driveFolderId: 'c', storageId: sDuplicado,
        nombre: 'dup2.pdf', mimeType: 'application/pdf', tamano: 15, rondaId, entidadTipo: 'registrosSgc', entidadId: 'd2',
        visibilidad: 'interna', rondaParticipanteId: null, estado: 'activo', subidoPor: 's', subidoAt: 6,
        copiadoADriveAt: diezDiasAtras, md5: '5'.repeat(32),
      })

      return { sElegible, sReciente, sSinHash, sCompartido, sDuplicado, certElegible, archElegible, archReciente, archSinHash, archCompartido, archDup1, archDup2 }
    })

    // Rol `admin_sgc` rechazado en ambos pasos (solo `admin` estricto).
    await expect(sgc.query(api.archivos.index.candidatosDepuracionStorage, { servidor: SERVIDOR })).rejects.toThrow(/rol admin|Permisos insuficientes/)
    await expect(sgc.mutation(api.archivos.index.depurarStorageMigrado, { servidor: SERVIDOR, verificados: [] })).rejects.toThrow(/rol admin|Permisos insuficientes/)

    // M5: antiguedadMinimaDias < 1 rechazado en ambos pasos.
    await expect(a.query(api.archivos.index.candidatosDepuracionStorage, { servidor: SERVIDOR, antiguedadMinimaDias: 0 })).rejects.toThrow(/mayor o igual a 1/)
    await expect(a.mutation(api.archivos.index.depurarStorageMigrado, { servidor: SERVIDOR, antiguedadMinimaDias: 0, verificados: [] })).rejects.toThrow(/mayor o igual a 1/)

    // Paso 1: consulta de candidatos (sin borrar nada).
    const paso1 = await a.query(api.archivos.index.candidatosDepuracionStorage, { servidor: SERVIDOR })
    expect(paso1).toMatchObject({
      omitidos: {
        sinVerificacion: 1,
        antiguedadInsuficiente: 1,
        referenciadoComoUnicoOrigen: 1,
        sinBinarioStorage: 0,
      },
      fueraDeAlcance: { sinVerificacionPreHito4: 1, superaLimiteTamano: 0 },
    })
    expect(paso1.candidatos.map((c) => c.archivoId)).toEqual([datos.archElegible, datos.archDup1, datos.archDup2])
    expect(await t.run((ctx) => ctx.db.system.get(datos.sElegible))).not.toBeNull()

    // B1: la mutación de borrado rechaza un comprobante manipulado (resumen distinto) y NO borra `_storage`.
    const intentoInvalido = await a.mutation(api.archivos.index.depurarStorageMigrado, {
      servidor: SERVIDOR,
      verificados: [
        {
          archivoId: datos.archElegible,
          driveFileId: 'drive-elegible-1',
          tamanoVerificado: 15,
          md5Verificado: 'f'.repeat(32),
          sha256Verificado: null,
          appPropertyArchivoId: datos.archElegible,
        },
      ],
    })
    expect(intentoInvalido.borrados).toEqual([])
    expect(intentoInvalido.rechazadosRevalidacion).toEqual([{ archivoId: datos.archElegible, motivo: 'comprobante_invalido' }])
    expect(await t.run((ctx) => ctx.db.system.get(datos.sElegible))).not.toBeNull()

    // Paso 3: ejecución real con comprobantes verificados válidos.
    const real = await a.mutation(api.archivos.index.depurarStorageMigrado, {
      servidor: SERVIDOR,
      verificados: [
        {
          archivoId: datos.archElegible,
          driveFileId: 'drive-elegible-1',
          tamanoVerificado: 15,
          md5Verificado: '1'.repeat(32),
          sha256Verificado: SHA256_PDF,
          appPropertyArchivoId: datos.archElegible,
        },
        {
          archivoId: datos.archDup1,
          driveFileId: 'drive-dup-5',
          tamanoVerificado: 15,
          md5Verificado: '5'.repeat(32),
          sha256Verificado: SHA256_PDF,
          appPropertyArchivoId: datos.archDup1,
        },
        {
          archivoId: datos.archDup2,
          driveFileId: 'drive-dup-6',
          tamanoVerificado: 15,
          md5Verificado: '5'.repeat(32),
          sha256Verificado: SHA256_PDF,
          appPropertyArchivoId: datos.archDup2,
        },
      ],
    })
    expect(real.borrados).toEqual([datos.archElegible, datos.archDup1, datos.archDup2])
    // M4: sElegible (15) + sDuplicado contado UNA sola vez (15) = 30, no 45.
    expect(real.bytesRecuperables).toBe(30)

    // sElegible borrado en `_storage`, constancia en `archivos.storageBorradoAt`, y dominio coherente sin puntero roto.
    expect(await t.run((ctx) => ctx.db.system.get(datos.sElegible))).toBeNull()
    expect(await t.run((ctx) => ctx.db.system.get(datos.sDuplicado))).toBeNull()
    expect(await t.run((ctx) => ctx.db.get(datos.archElegible))).toMatchObject({ storageBorradoAt: ahora, proveedor: 'drive' })
    expect(await t.run((ctx) => ctx.db.get(datos.certElegible))).toMatchObject({ archivoId: datos.archElegible, storageId: null })
    // El enlace del participante se conserva y el servidor resuelve la referencia a Drive.
    expect(await userA.query(api.pt.certificates.getMine, { rondaId })).toMatchObject({ estado: 'generado', url: '/ronda/R-F3/resultados/certificado' })
    expect(await userA.mutation(api.pt.certificates.getMineDownload, { rondaId, servidor: SERVIDOR })).toMatchObject({ url: `/api/archivos/${datos.archElegible}` })

    // Los omitidos conservan intacto su binario en `_storage`.
    expect(await t.run((ctx) => ctx.db.system.get(datos.sReciente))).not.toBeNull()
    expect(await t.run((ctx) => ctx.db.system.get(datos.sSinHash))).not.toBeNull()
    expect(await t.run((ctx) => ctx.db.system.get(datos.sCompartido))).not.toBeNull()

    // M3: registrarVerificacionDrive regulariza archSinHash sin borrar su _storage.
    await a.mutation(api.archivos.index.registrarVerificacionDrive, {
      servidor: SERVIDOR,
      archivoId: datos.archSinHash,
      driveFileId: 'drive-sinhash-3',
      tamanoVerificado: 15,
      md5: '9'.repeat(32),
      sha256: SHA256_PDF,
    })
    expect(await t.run((ctx) => ctx.db.get(datos.archSinHash))).toMatchObject({
      md5: '9'.repeat(32), sha256: SHA256_PDF, copiadoADriveAt: ahora,
    })
    const dia = 86_400_000
    const consultar = (momento: number) => {
      vi.setSystemTime(momento)
      return a.query(api.archivos.index.candidatosDepuracionStorage, { servidor: SERVIDOR, antiguedadMinimaDias: 1 })
    }
    expect((await consultar(ahora + dia - 1)).candidatos.some((c) => c.archivoId === datos.archSinHash)).toBe(false)
    expect((await consultar(ahora + dia)).candidatos.some((c) => c.archivoId === datos.archSinHash)).toBe(true)
    expect(await t.run((ctx) => ctx.db.system.get(datos.sSinHash))).not.toBeNull()
  })

  test('N1: exige un comprobante propio para ambos archivos del binario y para el tercero enlazado desde dominio', async () => {
    const { t, rondaId, admin: a } = await preparar()
    const ahora = 10 * 86_400_000
    vi.setSystemTime(ahora)
    const md5 = '1'.repeat(32)
    const { storageId, comprobantes, informeId, inactivos } = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(pdf())
      const comprobantes = []
      for (const n of [1, 2, 3]) {
        const driveFileId = `drive-n1-archivo-${n}`
        const archivoId = await ctx.db.insert('archivos', {
          proveedor: 'drive', driveFileId, storageId: n === 3 ? null : storageId,
          nombre: `n1-${n}.pdf`, mimeType: 'application/pdf', tamano: 15, rondaId,
          visibilidad: 'interna', estado: 'activo', subidoPor: 's', subidoAt: n, copiadoADriveAt: 1, md5,
        })
        comprobantes.push({ archivoId, driveFileId, tamanoVerificado: 15, md5Verificado: md5, sha256Verificado: SHA256_PDF, appPropertyArchivoId: archivoId })
      }
      const informeId = await ctx.db.insert('ptInformes', {
        rondaId, rondaParticipanteId: null, storageId, archivoId: comprobantes[2].archivoId, nombreArchivo: 'n1.pdf',
        publicado: false, createdAt: 1, createdBy: 's',
      })
      const inactivos = []
      for (const estado of ['retirado', 'fallido'] as const) {
        inactivos.push(await ctx.db.insert('archivos', {
          proveedor: 'convex', storageId, nombre: 'viejo.pdf', mimeType: 'application/pdf',
          tamano: 15, rondaId, visibilidad: 'interna', estado, subidoPor: 's', subidoAt: 0, retiradoAt: 1,
        }))
      }
      return { storageId, comprobantes, informeId, inactivos }
    })
    const [primero, segundo, tercero] = comprobantes
    const consulta = await a.query(api.archivos.index.candidatosDepuracionStorage, { servidor: SERVIDOR, limite: 1 })
    expect(consulta.candidatos).toHaveLength(1)
    expect(consulta.candidatos[0].archivosRequeridos.map((m) => m.archivoId)).toEqual(
      expect.arrayContaining(comprobantes.map((c) => c.archivoId)),
    )

    for (const verificados of [[primero, tercero], [primero, segundo], [primero, segundo, { ...tercero, md5Verificado: '2'.repeat(32) }]]) {
      const real = await a.mutation(api.archivos.index.depurarStorageMigrado, { servidor: SERVIDOR, verificados })
      expect(real.borrados).toEqual([])
      expect(real.rechazadosRevalidacion).toContainEqual({ archivoId: primero.archivoId, motivo: 'compartido_sin_comprobante' })
      expect(await t.run((ctx) => ctx.db.system.get(storageId))).not.toBeNull()
    }

    const real = await a.mutation(api.archivos.index.depurarStorageMigrado, { servidor: SERVIDOR, verificados: comprobantes })
    expect(real.borrados).toEqual([primero.archivoId, segundo.archivoId])
    expect(real.bytesRecuperables).toBe(15)
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).toBeNull()
    expect((await t.run((ctx) => ctx.db.get(tercero.archivoId)))?.storageBorradoAt).toBeUndefined()
    expect(await t.run((ctx) => ctx.db.get(informeId))).toMatchObject({ storageId: null, archivoId: tercero.archivoId })
    for (const archivoId of inactivos) {
      expect(await t.run((ctx) => ctx.db.get(archivoId))).toMatchObject({ storageId: null, storageBorradoAt: ahora })
    }
  })

  test('un tamaño discrepante se cuenta por separado y conserva el binario', async () => {
    const { t, admin: a } = await preparar()
    const ahora = 10 * 86_400_000
    vi.setSystemTime(ahora)
    const md5 = '1'.repeat(32)
    const driveFileId = 'drive-tamano-distinto'
    const { archivoId, storageId } = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(pdf())
      const archivoId = await ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId, storageId, nombre: 'distinto.pdf', mimeType: 'application/pdf',
        tamano: 16, visibilidad: 'interna', estado: 'activo', subidoPor: 's', subidoAt: 0, copiadoADriveAt: 1, md5,
      })
      return { archivoId, storageId }
    })
    const args = { servidor: SERVIDOR }
    const seco = await a.query(api.archivos.index.candidatosDepuracionStorage, args)
    expect(seco.omitidos).toMatchObject({ tamanoDistinto: 1, referenciadoComoUnicoOrigen: 0 })
    expect(seco.candidatos).toEqual([])
    const real = await a.mutation(api.archivos.index.depurarStorageMigrado, {
      ...args, verificados: [{ archivoId, driveFileId, tamanoVerificado: 16, md5Verificado: md5, appPropertyArchivoId: archivoId }],
    })
    expect(real.omitidos).toMatchObject({ tamanoDistinto: 1, referenciadoComoUnicoOrigen: 0 })
    expect(real.rechazadosRevalidacion).toEqual([{ archivoId, motivo: 'tamano_distinto' }])
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).not.toBeNull()
  })

  test('N6: escanea hasta 200 filas nativas por página sin consumir el cupo de candidatos ni saltar heredados', async () => {
    const { t, admin: a } = await preparar()
    const heredados = await t.run(async (ctx) => {
      const archivo = {
        proveedor: 'drive' as const, driveFileId: 'drive-n6-archivo', nombre: 'n6.pdf',
        mimeType: 'application/pdf', tamano: 15, visibilidad: 'interna' as const,
        estado: 'activo' as const, subidoPor: 's', copiadoADriveAt: 1, md5: '1'.repeat(32),
      }
      const ids = []
      for (let i = 0; i <= 206; i++) {
        if (i === 30 || i === 160 || i === 206) {
          ids.push(await ctx.db.insert('archivos', { ...archivo, storageId: await ctx.storage.store(pdf()), subidoAt: i }))
        } else {
          await ctx.db.insert('archivos', { ...archivo, storageId: i % 2 ? null : undefined, subidoAt: i })
        }
      }
      return ids
    })
    vi.setSystemTime(10 * 86_400_000)
    const consultar = (cursor: string | null) => a.query(api.archivos.index.candidatosDepuracionStorage, {
      servidor: SERVIDOR, limite: 3, cursor,
    })
    const primera = await consultar(null)
    expect(primera).toMatchObject({ candidatos: [], terminado: false })
    expect(primera.cursor).toMatch(/^split:/)
    const encontrados = []
    let pagina = primera
    for (let i = 0; i < 5 && !pagina.terminado; i++) {
      pagina = await consultar(pagina.cursor)
      encontrados.push(...pagina.candidatos.map((c) => c.archivoId))
    }
    expect(pagina.terminado).toBe(true)
    expect(encontrados).toEqual(heredados)
  })

  test('B3: búsqueda indexada detecta referencias más allá de 2000 filas, en sgcDriveRecursos.definitivo.storageId, con archivoId no verificado y falla cerrado sobre >50 refs', async () => {
    const { t, rondaId, admin: a } = await preparar()
    const ahora = 20 * 24 * 60 * 60 * 1000
    vi.setSystemTime(ahora)
    const diezDiasAtras = ahora - 10 * 24 * 60 * 60 * 1000

    const datos = await t.run(async (ctx) => {
      const sMasAllaDe2000 = await ctx.storage.store(pdf())
      const sActaRecurso = await ctx.storage.store(pdf())
      const sHermanoNoVerificado = await ctx.storage.store(pdf())
      const sSobrecargado = await ctx.storage.store(pdf())

      // 2005 filas de relleno en ptInformes antes de la fila que referencia sMasAllaDe2000.
      for (let i = 0; i < 2005; i += 1) {
        await ctx.db.insert('ptInformes', { rondaId, rondaParticipanteId: null, storageId: null, nombreArchivo: `r-${i}.pdf`, publicado: false, createdAt: i, createdBy: 's' })
      }
      await ctx.db.insert('ptInformes', { rondaId, rondaParticipanteId: null, storageId: sMasAllaDe2000, nombreArchivo: 'tardia.pdf', publicado: false, createdAt: 9999, createdBy: 's' })
      const arch2000 = await ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-2000-file-1', driveFolderId: 'c', storageId: sMasAllaDe2000,
        nombre: 'tardia.pdf', mimeType: 'application/pdf', tamano: 15, rondaId, entidadTipo: 'ptInformes', entidadId: 'x',
        visibilidad: 'interna', rondaParticipanteId: null, estado: 'activo', subidoPor: 's', subidoAt: 1,
        copiadoADriveAt: diezDiasAtras, md5: '1'.repeat(32),
      })

      // Caso real de convex/sgc/actaInicio.ts: sgcDriveRecursos.definitivo.storageId sin archivoId.
      await ctx.db.insert('sgcDriveRecursos', {
        rondaId,
        proveedor: 'google_drive',
        tipo: 'documento',
        codigo: 'F-PSEA-19',
        nombre: 'Acta de inicio',
        driveFileId: 'drive-editable-1',
        webUrl: 'https://drive.google.com/open?id=1',
        publicaParticipante: false,
        definitivo: { storageId: sActaRecurso, fileName: 'acta.pdf', contentType: 'application/pdf', size: 15, tipo: 'pdf' },
        estado: 'diligenciado',
        createdAt: 0,
        createdBy: 's',
        updatedAt: 0,
        updatedBy: 's',
      })
      const archActa = await ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-acta-file-2', driveFolderId: 'c', storageId: sActaRecurso,
        nombre: 'acta.pdf', mimeType: 'application/pdf', tamano: 15, rondaId, entidadTipo: 'sgcActasInicio', entidadId: 'a',
        visibilidad: 'interna', rondaParticipanteId: null, estado: 'activo', subidoPor: 's', subidoAt: 2,
        copiadoADriveAt: diezDiasAtras, md5: '2'.repeat(32),
      })

      // Hermano archivoId presente pero apuntando a un archivo `convex` (no drive verificado).
      const archNoVerificado = await ctx.db.insert('archivos', {
        proveedor: 'convex', driveFileId: null, driveFolderId: null, storageId: null,
        nombre: 'hermano.pdf', mimeType: 'application/pdf', tamano: 15, rondaId, entidadTipo: 'ptInformes', entidadId: 'h',
        visibilidad: 'interna', rondaParticipanteId: null, estado: 'activo', subidoPor: 's', subidoAt: 3,
      })
      await ctx.db.insert('ptInformes', { rondaId, rondaParticipanteId: null, storageId: sHermanoNoVerificado, archivoId: archNoVerificado, nombreArchivo: 'h.pdf', publicado: false, createdAt: 0, createdBy: 's' })
      const archHermano = await ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-herm-file-3', driveFolderId: 'c', storageId: sHermanoNoVerificado,
        nombre: 'h.pdf', mimeType: 'application/pdf', tamano: 15, rondaId, entidadTipo: 'ptInformes', entidadId: 'h2',
        visibilidad: 'interna', rondaParticipanteId: null, estado: 'activo', subidoPor: 's', subidoAt: 4,
        copiadoADriveAt: diezDiasAtras, md5: '3'.repeat(32),
      })

      // >50 filas en ptInformes referenciando el mismo storageId (todas incluso con archivoId verificado): falla cerrado.
      const archSobre = await ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-sobre-file-4', driveFolderId: 'c', storageId: sSobrecargado,
        nombre: 'sobre.pdf', mimeType: 'application/pdf', tamano: 15, rondaId, entidadTipo: 'ptInformes', entidadId: 's0',
        visibilidad: 'interna', rondaParticipanteId: null, estado: 'activo', subidoPor: 's', subidoAt: 5,
        copiadoADriveAt: diezDiasAtras, md5: '4'.repeat(32),
      })
      for (let i = 0; i < 51; i += 1) {
        await ctx.db.insert('ptInformes', { rondaId, rondaParticipanteId: null, storageId: sSobrecargado, archivoId: archSobre, nombreArchivo: `m-${i}.pdf`, publicado: false, createdAt: i, createdBy: 's' })
      }

      return { sMasAllaDe2000, sActaRecurso, sHermanoNoVerificado, sSobrecargado, arch2000, archActa, archHermano, archSobre }
    })

    const paso1 = await a.query(api.archivos.index.candidatosDepuracionStorage, { servidor: SERVIDOR, limite: 20 })
    expect(paso1.candidatos).toEqual([])
    expect(paso1.omitidos.referenciadoComoUnicoOrigen).toBe(4)
    expect(paso1.bloqueadosDominio).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ archivoId: datos.arch2000, motivo: 'dominio_sin_archivo_verificado:ptInformes' }),
        expect.objectContaining({ archivoId: datos.archActa, motivo: 'dominio_sin_archivo_verificado:sgcDriveRecursos' }),
        expect.objectContaining({ archivoId: datos.archHermano, motivo: 'dominio_sin_archivo_verificado:ptInformes' }),
        expect.objectContaining({ archivoId: datos.archSobre, motivo: 'busqueda_incompleta:ptInformes' }),
      ]),
    )

    // Incluso pasando comprobantes válidos directo a depurarStorageMigrado, la revalidación bloquea los 4.
    const real = await a.mutation(api.archivos.index.depurarStorageMigrado, {
      servidor: SERVIDOR,
      verificados: [
        { archivoId: datos.arch2000, driveFileId: 'drive-2000-file-1', tamanoVerificado: 15, md5Verificado: '1'.repeat(32), sha256Verificado: null, appPropertyArchivoId: datos.arch2000 },
        { archivoId: datos.archActa, driveFileId: 'drive-acta-file-2', tamanoVerificado: 15, md5Verificado: '2'.repeat(32), sha256Verificado: null, appPropertyArchivoId: datos.archActa },
        { archivoId: datos.archHermano, driveFileId: 'drive-herm-file-3', tamanoVerificado: 15, md5Verificado: '3'.repeat(32), sha256Verificado: null, appPropertyArchivoId: datos.archHermano },
        { archivoId: datos.archSobre, driveFileId: 'drive-sobre-file-4', tamanoVerificado: 15, md5Verificado: '4'.repeat(32), sha256Verificado: null, appPropertyArchivoId: datos.archSobre },
      ],
    })
    expect(real.borrados).toEqual([])
    expect(real.rechazadosRevalidacion).toHaveLength(4)
    expect(await t.run((ctx) => ctx.db.system.get(datos.sMasAllaDe2000))).not.toBeNull()
    expect(await t.run((ctx) => ctx.db.system.get(datos.sActaRecurso))).not.toBeNull()
    expect(await t.run((ctx) => ctx.db.system.get(datos.sHermanoNoVerificado))).not.toBeNull()
    expect(await t.run((ctx) => ctx.db.system.get(datos.sSobrecargado))).not.toBeNull()
  })

  test('M6: inventario global tabla=todas es paginable por completo entre tablas sin truncar silenciosamente', async () => {
    const { t, rondaId } = await preparar()
    await t.run(async (ctx) => {
      const serieId = await ctx.db.insert('sgcEvidenciaSeries', { rondaId, formato: 'F-PSEA-20', seccion: null, nombre: 'F20', requerida: true, publicaParticipante: false, createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's' })
      for (let i = 1; i <= 5; i += 1) {
        await ctx.db.insert('sgcEvidenciaVersiones', { serieId, rondaId, storageId: await ctx.storage.store(pdf()), version: i, estado: 'vigente', fileName: `ev-${i}.pdf`, contentType: 'application/pdf', size: 15, createdAt: i, createdBy: 's', updatedAt: 0, updatedBy: 's' })
      }
      for (let i = 1; i <= 4; i += 1) {
        await ctx.db.insert('ptInformes', { rondaId, rondaParticipanteId: null, storageId: await ctx.storage.store(pdf()), nombreArchivo: `inf-${i}.pdf`, publicado: false, createdAt: i, createdBy: 's' })
      }
    })

    let cursor: string | null = null
    let totalPendientes = 0
    let paginas = 0
    let vioParcial = false
    do {
      const r: {
        pendientes: number
        cursor: string | null
        terminado: boolean
        parcial?: boolean
        tablasIncompletas?: string[]
        instruccionesContinuacion?: string | null
      } = await t.mutation(internal.migrations.migrarStorageAArchivos, { tabla: 'todas', limite: 2, cursor })
      totalPendientes += r.pendientes
      if (!r.terminado) {
        vioParcial = true
        expect(r.parcial).toBe(true)
        expect(r.cursor).toBeTruthy()
        expect(r.tablasIncompletas?.length).toBeGreaterThan(0)
        expect(r.instruccionesContinuacion).toBeTruthy()
      } else {
        expect(r.parcial).toBe(false)
        expect(r.cursor).toBeNull()
      }
      cursor = r.cursor
      paginas += 1
    } while (cursor)

    expect(vioParcial).toBe(true)
    expect(paginas).toBeGreaterThanOrEqual(4)
    expect(totalPendientes).toBe(9)
  })
})

describe('Hito 4 — correcciones B2, I3 e I4 en certificados PT', () => {
  test('B2: ante error tras markResultDrive, relee el estado antes de mandar a la papelera', async () => {
    expect(
      await decidirAccionTrasErrorConfirmacion({
        driveFileId: 'drive-ok-1',
        releerEstado: async () => ({ archivoEstado: 'activo', archivoDriveFileId: 'drive-ok-1' }),
      }),
    ).toBe('ya_confirmado')

    expect(
      await decidirAccionTrasErrorConfirmacion({
        driveFileId: 'drive-ok-1',
        releerEstado: async () => ({ archivoEstado: 'pendiente', archivoDriveFileId: null }),
      }),
    ).toBe('papelera')

    expect(
      await decidirAccionTrasErrorConfirmacion({
        driveFileId: 'drive-ok-1',
        releerEstado: async () => {
          throw new Error('timeout de red')
        },
      }),
    ).toBe('incierto')
  })

  test('I3: si la carpeta de certificados cacheada devuelve 404 al subir, la invalida, resuelve de nuevo una vez y completa la subida', async () => {
    for (const [k, val] of Object.entries(driveEnv)) vi.stubEnv(k, val)
    const { t, rondaId, rpA } = await preparar()
    await t.run((ctx) => ctx.db.patch(rondaId, { certificadosDriveFolderId: 'carpeta-borrada-404' }))
    const certId = await t.run((ctx) =>
      ctx.db.insert('ptCertificados', { rondaId, rondaParticipanteId: rpA, estado: 'pendiente', intentos: 0, createdAt: 0, createdBy: 's', updatedAt: 0 }),
    )

    let subidas404 = 0
    let subidasOk = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'at' })
      if (u.includes('/drive/v3/files?') && (!init?.method || init.method === 'GET')) return Response.json({ files: [] })
      if (u.includes('/drive/v3/files?supportsAllDrives=true&fields=id') && init?.method === 'POST') {
        const nombre = JSON.parse(String(init.body)).name as string
        return Response.json({ id: `nueva-${nombre}` })
      }
      if (u.includes('uploadType=multipart')) {
        const bodyText = await (init?.body as Blob).text()
        if (bodyText.includes('carpeta-borrada-404')) {
          subidas404 += 1
          return Response.json({ error: { message: 'File not found: carpeta-borrada-404' } }, { status: 404 })
        }
        subidasOk += 1
        return Response.json({ id: 'drive-cert-recuperado-1', size: '500', trashed: false })
      }
      return new Response('no', { status: 404 })
    }))

    await t.action(internal.pt.certificate_generation.generate, { certificateId: certId, driveFolderId: 'carpeta-borrada-404' })
    expect(subidas404).toBe(1)
    expect(subidasOk).toBe(1)
    expect((await t.run((ctx) => ctx.db.get(rondaId)))?.certificadosDriveFolderId).toBe('nueva-Certificados')
    const cert = await t.run((ctx) => ctx.db.get(certId))
    expect(cert?.estado).toBe('generado')
    expect(await t.run((ctx) => ctx.db.get(cert!.archivoId!))).toMatchObject({
      estado: 'activo',
      driveFileId: 'drive-cert-recuperado-1',
      driveFolderId: 'nueva-Certificados',
    })
  })

  test.each([200, 500])('I3: si Drive devuelve trashed=true, descarta la copia y reintenta aunque la papelera responda %s', async (status) => {
    for (const [k, val] of Object.entries(driveEnv)) vi.stubEnv(k, val)
    const { t, rondaId, rpA } = await preparar()
    await t.run((ctx) => ctx.db.patch(rondaId, { certificadosDriveFolderId: 'carpeta-en-papelera' }))
    const certId = await t.run((ctx) =>
      ctx.db.insert('ptCertificados', { rondaId, rondaParticipanteId: rpA, estado: 'pendiente', intentos: 0, createdAt: 0, createdBy: 's', updatedAt: 0 }),
    )

    const trashedIds: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'at' })
      if (u.includes('/drive/v3/files?') && (!init?.method || init.method === 'GET')) return Response.json({ files: [] })
      if (u.includes('/drive/v3/files?supportsAllDrives=true&fields=id') && init?.method === 'POST') {
        const nombre = JSON.parse(String(init.body)).name as string
        return Response.json({ id: `limpia-${nombre}` })
      }
      if (init?.method === 'PATCH') {
        trashedIds.push(u)
        return Response.json({ id: 'ok' }, { status })
      }
      if (u.includes('uploadType=multipart')) {
        const bodyText = await (init?.body as Blob).text()
        if (bodyText.includes('carpeta-en-papelera')) {
          return Response.json({ id: 'drive-en-papelera-1', size: '500', trashed: true })
        }
        return Response.json({ id: 'drive-cert-limpio-2', size: '500', trashed: false })
      }
      return new Response('no', { status: 404 })
    }))

    await t.action(internal.pt.certificate_generation.generate, { certificateId: certId, driveFolderId: 'carpeta-en-papelera' })
    expect(trashedIds.some((u) => u.includes('drive-en-papelera-1'))).toBe(true)
    expect((await t.run((ctx) => ctx.db.get(rondaId)))?.certificadosDriveFolderId).toBe('limpia-Certificados')
    const cert = await t.run((ctx) => ctx.db.get(certId))
    expect(cert).toMatchObject({ estado: 'generado' })
    expect(await t.run((ctx) => ctx.db.get(cert!.archivoId!))).toMatchObject({ driveFileId: 'drive-cert-limpio-2', estado: 'activo' })
    const { pendientes } = await t.query(internal.archivos.limpieza.listarPapeleraPendiente, { ahora: Date.now() })
    expect(pendientes).toEqual(status === 200 ? [] : [expect.objectContaining({ driveFileId: 'drive-en-papelera-1' })])
  })

  test.each(['publicación', 'reintento', 'lote', 'error de carpeta'])('N5: %s continúa después del primer lote de certificados', async (entrada) => {
    vi.useFakeTimers()
    try {
      const { t, rondaId, rpA, admin: a } = await preparar()
      const ahora = 100_000
      const ids = await t.run(async (ctx) => {
        await ctx.db.patch(rondaId, { certificadosDriveFolderId: 'carpeta-ronda' })
        const ids = []
        for (let i = 0; i < TAMANO_LOTE_CERTIFICADOS + 2; i++) {
          ids.push(await ctx.db.insert('ptCertificados', {
            rondaId, rondaParticipanteId: rpA, estado: 'pendiente', intentos: 0, createdAt: 0, createdBy: 's', updatedAt: 0,
          }))
        }
        return ids
      })

      const errorCarpeta = entrada === 'error de carpeta' ? 'Carpeta inaccesible' : undefined
      if (entrada === 'publicación') {
        expect(await t.mutation(internal.pt.scores.prepareCertificates, { rondaId, actor: 'admin', ahora })).toEqual({ programados: ids.length })
      } else if (entrada === 'reintento') {
        expect(await a.mutation(api.pt.certificates.retryRoundCertificates, { rondaId, ahora })).toEqual({ reprogramados: ids.length })
      } else {
        const resultado = await t.mutation(internal.pt.certificates.scheduleCertificatesBatch, {
          certificateIds: ids, driveFolderId: 'carpeta-ronda', ahora, ...(errorCarpeta ? { errorCarpeta } : {}),
        })
        expect(resultado).toEqual({
          programados: errorCarpeta ? 0 : TAMANO_LOTE_CERTIFICADOS,
          fallidos: errorCarpeta ? TAMANO_LOTE_CERTIFICADOS : 0,
        })
      }

      const estado = errorCarpeta ? { estado: 'fallido', error: errorCarpeta } : { estado: 'generando', intentoActivo: 1 }
      expect(await t.run((ctx) => ctx.db.get(ids[TAMANO_LOTE_CERTIFICADOS - 1]))).toMatchObject(estado)
      expect(await t.run((ctx) => ctx.db.get(ids[TAMANO_LOTE_CERTIFICADOS]))).toMatchObject({ estado: 'pendiente' })
      const jobs = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())
      expect(jobs).toHaveLength(errorCarpeta ? 1 : TAMANO_LOTE_CERTIFICADOS + 1)
      const continuacion = jobs.find((job) => job.name.endsWith(':scheduleCertificatesBatch'))
      expect(continuacion?.args).toEqual([{
        certificateIds: ids.slice(TAMANO_LOTE_CERTIFICADOS), ahora, driveFolderId: 'carpeta-ronda', ...(errorCarpeta ? { errorCarpeta } : {}),
      }])
      // Ejecuta la continuación registrada sin disparar acciones de generación contra Drive.
      await t.mutation(internal.pt.certificates.scheduleCertificatesBatch, continuacion!.args[0])
      expect(await t.run((ctx) => ctx.db.get(ids.at(-1)!))).toMatchObject(estado)
    } finally {
      vi.useRealTimers()
    }
  })

  test('I4: prepareCertificates y retryRoundCertificates reprograman fallidos y generando caducados sin tocar generados ni vigentes', async () => {
    const { t, rondaId, rpA, rpB, admin: a, userA } = await preparar()
    const base = 100_000
    const ahora = base + GENERACION_TTL_MS + 5_000

    const ids = await t.run(async (ctx) => {
      await ctx.db.patch(rondaId, { certificadosDriveFolderId: 'carpeta-ronda-ok' })
      const rpC = await ctx.db.insert('rondaParticipantes', { rondaId, workosUserId: 'user-c', email: 'c@lab.test', invitadoAt: 0, participantProfile: 'member', participantCode: 'LAB-C' })
      const rpD = await ctx.db.insert('rondaParticipantes', { rondaId, workosUserId: 'user-d', email: 'd@lab.test', invitadoAt: 0, participantProfile: 'member', participantCode: 'LAB-D' })
      const itemId = await ctx.db.insert('rondaPtItems', { rondaId, contaminante: 'CO', runCode: 'R1', levelLabel: 'N1', sortOrder: 1, createdAt: 0 })
      const groupId = await ctx.db.insert('rondaPtSampleGroups', { rondaId, sampleGroup: 'G1', sortOrder: 1, createdAt: 0 })
      for (const rp of [rpA, rpB, rpC, rpD]) {
        await ctx.db.insert('enviosPt', { rondaId, rondaParticipanteId: rp, ptItemId: itemId, sampleGroupId: groupId, meanValue: 1, sdValue: 0, draftSavedAt: 0, finalSubmittedAt: 1, updatedAt: 1 })
      }
      const cGenerado = await ctx.db.insert('ptCertificados', { rondaId, rondaParticipanteId: rpA, estado: 'generado', intentos: 1, createdAt: 0, createdBy: 's', updatedAt: base })
      const cFallido = await ctx.db.insert('ptCertificados', { rondaId, rondaParticipanteId: rpB, estado: 'fallido', error: '404', intentos: 1, createdAt: 0, createdBy: 's', updatedAt: base })
      const cCaducado = await ctx.db.insert('ptCertificados', { rondaId, rondaParticipanteId: rpC, estado: 'generando', intentos: 1, intentoActivo: 1, generandoDesde: base, createdAt: 0, createdBy: 's', updatedAt: base })
      const cVigente = await ctx.db.insert('ptCertificados', { rondaId, rondaParticipanteId: rpD, estado: 'generando', intentos: 1, intentoActivo: 1, generandoDesde: ahora - 1_000, createdAt: 0, createdBy: 's', updatedAt: ahora - 1_000 })
      return { cGenerado, cFallido, cCaducado, cVigente }
    })

    // Resumen de administración cuenta exactamente fallidos y atascados (caducados).
    await expect(userA.query(api.pt.certificates.getRoundCertificatesSummary, { rondaId, ahora })).rejects.toThrow()
    expect(await a.query(api.pt.certificates.getRoundCertificatesSummary, { rondaId, ahora })).toEqual({
      total: 4,
      generados: 1,
      pendientes: 0,
      generando: 1,
      fallidos: 1,
      atascados: 1,
      reintentables: 2,
    })

    // prepareCertificates reprograma fallido y generando caducado reservando nuevo intento.
    const rPrep = await t.mutation(internal.pt.scores.prepareCertificates, { rondaId, actor: 'admin', ahora })
    expect(rPrep).toEqual({ programados: 2 })
    expect(await t.run((ctx) => ctx.db.get(ids.cGenerado))).toMatchObject({ estado: 'generado', intentos: 1 })
    expect(await t.run((ctx) => ctx.db.get(ids.cVigente))).toMatchObject({ estado: 'generando', intentos: 1, intentoActivo: 1 })
    expect(await t.run((ctx) => ctx.db.get(ids.cFallido))).toMatchObject({ estado: 'generando', intentos: 2, intentoActivo: 2, error: null })
    expect(await t.run((ctx) => ctx.db.get(ids.cCaducado))).toMatchObject({ estado: 'generando', intentos: 2, intentoActivo: 2, error: null })

    // Volvemos a marcar uno como fallido y probamos la mutación admin retryRoundCertificates (I4 UI).
    await t.run((ctx) => ctx.db.patch(ids.cFallido, { estado: 'fallido', intentoActivo: null, error: 'error transitorio' }))
    await expect(userA.mutation(api.pt.certificates.retryRoundCertificates, { rondaId, ahora })).rejects.toThrow()
    const rRetry = await a.mutation(api.pt.certificates.retryRoundCertificates, { rondaId, ahora })
    expect(rRetry).toEqual({ reprogramados: 1 })
    expect(await t.run((ctx) => ctx.db.get(ids.cFallido))).toMatchObject({ estado: 'generando', intentos: 3, intentoActivo: 3, error: null })
  })
})

describe('ronda 3 — borrado de `_storage`', () => {
  const DIA = 86_400_000
  const md5 = '1'.repeat(32)
  const idx = api.archivos.index

  async function grupoDeTres(sha256Tercero: string | null) {
    const base = await preparar()
    vi.setSystemTime(20 * DIA)
    const datos = await base.t.run(async (ctx) => {
      const storageId = await ctx.storage.store(pdf())
      const comprobantes = []
      for (const n of [1, 2, 3]) {
        const driveFileId = `drive-grupo-${n}-abc`
        const sha256 = n === 3 ? sha256Tercero : SHA256_PDF
        const archivoId = await ctx.db.insert('archivos', {
          proveedor: 'drive', driveFileId, storageId: n === 3 ? null : storageId, nombre: `g${n}.pdf`,
          mimeType: 'application/pdf', tamano: 15, visibilidad: 'interna', estado: 'activo', subidoPor: 's',
          subidoAt: n, copiadoADriveAt: 1, md5, sha256,
        })
        comprobantes.push({ archivoId, driveFileId, tamanoVerificado: 15, md5Verificado: md5, sha256Verificado: sha256, appPropertyArchivoId: archivoId })
      }
      // La fila de dominio asocia el original a un archivo que no lo tiene como origen.
      await ctx.db.insert('ptInformes', {
        rondaId: base.rondaId, rondaParticipanteId: null, storageId, archivoId: comprobantes[2].archivoId,
        nombreArchivo: 'g.pdf', publicado: false, createdAt: 1, createdBy: 's',
      })
      return { storageId, comprobantes }
    })
    return { ...base, ...datos }
  }

  test('1: no borra el original si una copia con comprobante válido contiene otros bytes del mismo tamaño', async () => {
    const { t, admin: a, storageId, comprobantes } = await grupoDeTres('d'.repeat(64))
    const discordante = comprobantes[2].archivoId
    const seco = await a.query(idx.candidatosDepuracionStorage, { servidor: SERVIDOR })
    expect(seco.candidatos).toEqual([])
    expect(seco.omitidos.referenciaDiscordante).toBe(2)
    expect(seco.bloqueadosDominio[0]).toMatchObject({ storageId, motivo: 'referencia_discordante', archivoDiscordante: discordante })
    const real = await a.mutation(idx.depurarStorageMigrado, { servidor: SERVIDOR, verificados: comprobantes })
    expect(real.borrados).toEqual([])
    expect(real.rechazadosRevalidacion).toContainEqual({ archivoId: comprobantes[0].archivoId, motivo: 'referencia_discordante' })
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).not.toBeNull()
  })

  test('1: una copia con solo MD5 exige el SHA-256 de Drive en la misma llamada; todas coincidentes se borran una vez', async () => {
    const { t, admin: a, storageId, comprobantes } = await grupoDeTres(null)
    const borrar = () => a.mutation(idx.depurarStorageMigrado, { servidor: SERVIDOR, verificados: comprobantes })
    expect((await borrar()).rechazadosRevalidacion[0].motivo).toBe('sha256_sin_verificar')
    comprobantes[2].sha256Verificado = 'e'.repeat(64)
    expect((await borrar()).rechazadosRevalidacion[0].motivo).toBe('referencia_discordante')
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).not.toBeNull()
    comprobantes[2].sha256Verificado = SHA256_PDF
    expect(await borrar()).toMatchObject({ borrados: [comprobantes[0].archivoId, comprobantes[1].archivoId], bytesRecuperables: 15 })
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).toBeNull()
  })

  test('1: normaliza el SHA-256 de `_storage` en hexadecimal o base64 y rechaza otros formatos', () => {
    const base64 = btoa(String.fromCharCode(...SHA256_PDF.match(/../g)!.map((h) => parseInt(h, 16))))
    expect(normalizarSha256(base64)).toBe(SHA256_PDF)
    expect(normalizarSha256(SHA256_PDF.toUpperCase())).toBe(SHA256_PDF)
    for (const malo of [null, '', 'abc', 'z'.repeat(64)]) expect(normalizarSha256(malo)).toBeNull()
  })

  test('3a: borra originales de retirados solo si nadie depende, con antigüedad mínima y en seco por defecto', async () => {
    const { t, rondaId, admin: a, adminSgc } = await preparar()
    vi.setSystemTime(20 * DIA)
    const ids = await t.run(async (ctx) => {
      const crear = async (nombre: string, retiradoAt: number | undefined, proveedor: 'drive' | 'convex' = 'drive') => {
        const storageId = await ctx.storage.store(pdf())
        const archivoId = await ctx.db.insert('archivos', {
          proveedor, storageId, nombre, mimeType: 'application/pdf', tamano: 15,
          visibilidad: 'interna', estado: 'retirado', subidoPor: 's', subidoAt: 1, ...(retiradoAt ? { retiradoAt } : {}),
        })
        return { storageId, archivoId }
      }
      const libre = await crear('libre', DIA)
      const libreConvex = await crear('libre-convex', DIA, 'convex')
      const reciente = await crear('reciente', 19 * DIA)
      const sinFecha = await crear('sin-fecha', undefined)
      const conDominio = await crear('dominio', DIA)
      await ctx.db.insert('ptInformes', { rondaId, rondaParticipanteId: null, storageId: conDominio.storageId, nombreArchivo: 'x', publicado: false, createdAt: 1, createdBy: 's' })
      const conActivo = await crear('activo', DIA)
      await ctx.db.insert('archivos', {
        proveedor: 'convex', storageId: conActivo.storageId, nombre: 'vigente', mimeType: 'application/pdf', tamano: 15,
        visibilidad: 'interna', estado: 'activo', subidoPor: 's', subidoAt: 1,
      })
      return { libre, libreConvex, reciente, sinFecha, conDominio, conActivo }
    })
    const args = { servidor: SERVIDOR, estado: 'retirado' as const }
    await expect(adminSgc.mutation(idx.depurarStorageInactivo, args)).rejects.toThrow(/rol admin|Permisos insuficientes/)
    const seco = await a.mutation(idx.depurarStorageInactivo, args)
    expect(seco.originales.map((o) => o.storageId)).toEqual([ids.libre.storageId, ids.libreConvex.storageId])
    expect(seco.bloqueados.map((b) => b.motivo)).toEqual([
      'antiguedad_insuficiente', 'antiguedad_insuficiente', 'referenciado_por_dominio:ptInformes.storageId', 'compartido_con_archivo_vigente',
    ])
    expect(await t.run((ctx) => ctx.db.system.get(ids.libre.storageId))).not.toBeNull()

    const real = await a.mutation(idx.depurarStorageInactivo, { ...args, dryRun: false })
    expect(real.originales).toEqual(seco.originales)
    for (const [nombre, { storageId }] of Object.entries(ids)) {
      expect((await t.run((ctx) => ctx.db.system.get(storageId))) === null, nombre).toBe(nombre.startsWith('libre'))
    }
    expect(await t.run((ctx) => ctx.db.get(ids.libre.archivoId))).toMatchObject({ storageId: null, storageBorradoAt: 20 * DIA })
  })

  test.each(['registrar', 'actualizar'])('3b: al %s el acta, el PDF firmado heredado conserva su registro y el inventario no lo borra', async (accion) => {
    const { t, rondaId, admin: a } = await preparar()
    const { storageId, actaId, nuevo } = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(pdf())
      const actaId = await ctx.db.insert('sgcActasInicio', {
        rondaId, fecha: '2026-01-01', lugar: 'x', textoInicio: 'x', estado: 'pdf_firmado_cargado', versionBaseId: null,
        docxStorageId: null, docxFileName: null, pdfStorageId: storageId, pdfFileName: 'firmada.pdf', publicaParticipante: false,
        createdAt: 1, createdBy: 's', updatedAt: 1, updatedBy: 's',
      })
      for (const sortOrder of [0, 1]) {
        await ctx.db.insert('sgcActaInicioFirmantes', { actaId, tipo: 'organizador', rondaParticipanteId: null, nombre: 'n', entidad: 'e', sortOrder })
      }
      const nuevo = await ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-acta-nueva', nombre: 'nueva.pdf', mimeType: 'application/pdf', tamano: 20,
        visibilidad: 'interna', estado: 'activo', subidoPor: admin.subject, subidoAt: 1,
      })
      return { storageId, actaId, nuevo }
    })
    if (accion === 'registrar') {
      await a.mutation(api.sgc.index.registrarPdfFirmadoActaInicio, { actaId, archivoId: nuevo, fileName: 'nueva.pdf', contentType: 'application/pdf', size: 20 })
    } else {
      const organizadores = [1, 2].map((n) => ({ nombre: `n${n}`, entidad: 'e' }))
      await a.mutation(api.sgc.index.actualizarActaInicio, { actaId, fecha: '2026-01-02', lugar: 'y', textoInicio: 'y', organizadores })
    }
    expect((await t.run((ctx) => ctx.db.get(actaId)))?.pdfStorageId).toBeNull()
    const registros = await t.run((ctx) => ctx.db.query('archivos').withIndex('by_storageId', (q) => q.eq('storageId', storageId)).collect())
    expect(registros).toMatchObject([{ proveedor: 'convex', estado: 'activo', nombre: 'firmada.pdf', entidadTipo: 'sgcActasInicio', entidadId: actaId, visibilidad: 'interna' }])
    vi.setSystemTime(Date.now() + 30 * DIA)
    expect((await a.query(idx.inventarioStorage, { servidor: SERVIDOR })).sinReferencia).toEqual([])
    const borrado = await a.mutation(idx.borrarStorageSinReferencia, { servidor: SERVIDOR, storageIds: [storageId], dryRun: false, confirmacion: 'BORRAR_SIN_REFERENCIA' })
    expect(borrado.resultados).toEqual([{ storageId, resultado: 'rechazado', motivo: expect.stringMatching(/^referenciado_por_archivo:/) }])
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).not.toBeNull()
  })

  /** Contenido distinto por binario: convex-test deriva la URL de Storage del SHA-256. */
  const binario = (n: string) => new Blob([`%PDF-1.4 ${n}`], { type: 'application/pdf' })
  const recurso = (rondaId: Id<'rondas'>, extra: Record<string, unknown>) => ({
    rondaId, proveedor: 'google_drive' as const, tipo: 'documento' as const, codigo: 'F-PSEA-19', nombre: 'Acta',
    publicaParticipante: false, estado: 'diligenciado' as const, createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's', ...extra,
  })

  test('B2: el inventario es de solo lectura y el borrado exige ids aprobados, confirmación y revalidación', async () => {
    vi.setSystemTime(DIA) // antes de preparar: `_creationTime` nunca retrocede
    const { t, rondaId, admin: a, adminSgc } = await preparar()
    const { suelto, firmado, deArchivo, deDominio } = await t.run(async (ctx) => {
      const [suelto, firmado, deArchivo, deDominio] = [
        await ctx.storage.store(binario('suelto')), await ctx.storage.store(binario('firmado')),
        await ctx.storage.store(binario('archivo')), await ctx.storage.store(binario('dominio')),
      ]
      await ctx.db.insert('archivos', {
        proveedor: 'convex', storageId: deArchivo, nombre: 'a', mimeType: 'application/pdf', tamano: 15,
        visibilidad: 'interna', estado: 'retirado', subidoPor: 's', subidoAt: 1,
      })
      await ctx.db.insert('sgcDriveRecursos', recurso(rondaId, {
        driveFileId: 'd', webUrl: 'https://x.test',
        definitivo: { storageId: deDominio, fileName: 'a.pdf', contentType: 'application/pdf', size: 15, tipo: 'pdf' },
      }))
      return { suelto, firmado, deArchivo, deDominio }
    })
    vi.setSystemTime(20 * DIA)
    const reciente = await t.run((ctx) => ctx.storage.store(binario('reciente')))
    const confirmacion = 'BORRAR_SIN_REFERENCIA'

    await expect(adminSgc.query(idx.inventarioStorage, { servidor: SERVIDOR })).rejects.toThrow(/rol admin|Permisos insuficientes/)
    // Ya no acepta ningún modo de borrado.
    await expect(a.query(idx.inventarioStorage, { servidor: SERVIDOR, dryRun: false, confirmacion } as never)).rejects.toThrow(/Unexpected field/)
    const inventario = await a.query(idx.inventarioStorage, { servidor: SERVIDOR })
    expect(inventario).toMatchObject({ soloLectura: true, referenciadosPorEnlace: [], noClasificables: [], terminado: true })
    // El PDF firmado que una versión anterior dejó suelto aparece como cualquier otro: lo decide una persona.
    expect(inventario.sinReferencia.map((b) => b.storageId).sort()).toEqual([suelto, firmado, reciente].sort())
    expect(inventario.sinReferencia[0]).toEqual({
      storageId: expect.any(String), tamano: expect.any(Number), tipo: null, creadoAt: expect.any(Number), sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
    for (const id of [suelto, firmado, deArchivo, deDominio, reciente]) expect(await t.run((ctx) => ctx.db.system.get(id))).not.toBeNull()

    const borrar = (storageIds: Array<Id<'_storage'>>, extra: object = {}) =>
      a.mutation(idx.borrarStorageSinReferencia, { servidor: SERVIDOR, storageIds, ...extra })
    await expect(adminSgc.mutation(idx.borrarStorageSinReferencia, { servidor: SERVIDOR, storageIds: [suelto] })).rejects.toThrow(/rol admin|Permisos insuficientes/)
    await expect(borrar([suelto], { dryRun: false })).rejects.toThrow(/confirmación explícita/)
    await expect(borrar([])).rejects.toThrow(/entre 1 y 20/)
    const muchos = await t.run(async (ctx) => Promise.all(Array.from({ length: 21 }, (_, n) => ctx.storage.store(binario(`m${n}`)))))
    await expect(borrar(muchos)).rejects.toThrow(/entre 1 y 20/)

    const eliminado = await t.run(async (ctx) => {
      const id = await ctx.storage.store(binario('eliminado'))
      await ctx.storage.delete(id)
      return id
    })
    const seco = await borrar([suelto, deArchivo, deDominio, reciente, eliminado])
    expect(seco).toEqual({
      dryRun: true,
      resultados: [
        { storageId: suelto, resultado: 'borrable', tamano: expect.any(Number) },
        { storageId: deArchivo, resultado: 'rechazado', motivo: expect.stringMatching(/^referenciado_por_archivo:/) },
        { storageId: deDominio, resultado: 'rechazado', motivo: 'referenciado_por_dominio:sgcDriveRecursos.storageId' },
        { storageId: reciente, resultado: 'rechazado', motivo: 'antiguedad_insuficiente' },
        { storageId: eliminado, resultado: 'rechazado', motivo: 'no_existe' },
      ],
    })
    expect(await t.run((ctx) => ctx.db.system.get(suelto))).not.toBeNull()

    const real = await borrar([suelto, deArchivo], { dryRun: false, confirmacion })
    expect(real.resultados.map((r) => r.resultado)).toEqual(['borrado', 'rechazado'])
    expect(await t.run((ctx) => ctx.db.system.get(suelto))).toBeNull()
    // Solo lo aprobado: el firmado sigue en `_storage` aunque esté igual de suelto.
    for (const id of [firmado, deArchivo, deDominio, reciente]) expect(await t.run((ctx) => ctx.db.system.get(id))).not.toBeNull()
  })

  test('B1: un enlace persistido a la URL de Storage protege el binario en el inventario, el borrado y la fase 3', async () => {
    vi.setSystemTime(DIA)
    const { t, rondaId, admin: a } = await preparar()
    const ids = await t.run(async (ctx) => {
      const enlazado = await ctx.storage.store(binario('enlazado'))
      const porId = await ctx.storage.store(binario('por-id'))
      const libre = await ctx.storage.store(binario('libre'))
      const url = (await ctx.storage.getUrl(enlazado))!
      // El panel SGC guarda el definitivo como enlace: ningún índice ve el binario.
      await ctx.db.insert('sgcDriveRecursos', recurso(rondaId, { definitivo: { webUrl: url, tipo: 'pdf' } }))
      await ctx.db.insert('mapaSgcRelaciones', {
        bloque: 'b', origenCodigo: 'X', tipoRelacion: 'referencia', ambito: 'a', destinoTipo: 'externo',
        externalUrl: `https://app.test/descarga?storageId=${porId}`, estadoResolucion: 'resuelto', createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's',
      })
      return { enlazado, porId, libre }
    })
    vi.setSystemTime(20 * DIA)

    const inventario = await a.query(idx.inventarioStorage, { servidor: SERVIDOR })
    expect(inventario.sinReferencia.map((b) => b.storageId)).toEqual([ids.libre])
    expect(Object.fromEntries(inventario.referenciadosPorEnlace.map((b) => [b.storageId, b.referencia]))).toEqual({
      [ids.enlazado]: 'referenciado_por_enlace:sgcDriveRecursos.definitivo.webUrl',
      [ids.porId]: 'referenciado_por_enlace:mapaSgcRelaciones.externalUrl',
    })
    const real = await a.mutation(idx.borrarStorageSinReferencia, {
      servidor: SERVIDOR, storageIds: [ids.enlazado, ids.porId], dryRun: false, confirmacion: 'BORRAR_SIN_REFERENCIA',
    })
    expect(real.resultados.map((r) => r.resultado)).toEqual(['rechazado', 'rechazado'])
    for (const id of [ids.enlazado, ids.porId]) expect(await t.run((ctx) => ctx.db.system.get(id))).not.toBeNull()

    // Fase 3 de inactivos y de activos: el mismo enlace impide borrar el original.
    const retirado = await t.run((ctx) => ctx.db.insert('archivos', {
      proveedor: 'convex', storageId: ids.enlazado, nombre: 'r.pdf', mimeType: 'application/pdf', tamano: 18,
      visibilidad: 'interna', estado: 'retirado', subidoPor: 's', subidoAt: 1, retiradoAt: DIA,
    }))
    for (const dryRun of [true, false]) {
      const r = await a.mutation(idx.depurarStorageInactivo, { servidor: SERVIDOR, estado: 'retirado', dryRun })
      expect(r.originales).toEqual([])
      expect(r.bloqueados).toEqual([{ storageId: ids.enlazado, archivoId: retirado, motivo: 'referenciado_por_enlace:sgcDriveRecursos.definitivo.webUrl' }])
    }
    const activo = await t.run(async (ctx) => {
      await ctx.db.patch(retirado, { estado: 'activo', proveedor: 'drive', driveFileId: 'drive-enlazado-1', copiadoADriveAt: DIA, sha256: 'f'.repeat(64) })
      return retirado
    })
    const consulta = await a.query(idx.candidatosDepuracionStorage, { servidor: SERVIDOR })
    expect(consulta.candidatos).toEqual([])
    expect(consulta.bloqueadosDominio).toEqual([{ archivoId: activo, storageId: ids.enlazado, motivo: 'referenciado_por_enlace:sgcDriveRecursos.definitivo.webUrl' }])
    expect(await t.run((ctx) => ctx.db.system.get(ids.enlazado))).not.toBeNull()
  })

  test('B1: un enlace de Convex ilegible o una búsqueda de enlaces incompleta dejan el binario no clasificable', async () => {
    vi.setSystemTime(DIA)
    const { t, rondaId, admin: a } = await preparar()
    const libre = await t.run(async (ctx) => {
      const libre = await ctx.storage.store(binario('libre'))
      await ctx.db.insert('sgcDriveRecursos', recurso(rondaId, { webUrl: 'https://otro.convex.cloud/descargas' }))
      return libre
    })
    vi.setSystemTime(20 * DIA)
    const borrar = () => a.mutation(idx.borrarStorageSinReferencia, { servidor: SERVIDOR, storageIds: [libre], dryRun: false, confirmacion: 'BORRAR_SIN_REFERENCIA' })

    let inventario = await a.query(idx.inventarioStorage, { servidor: SERVIDOR })
    expect(inventario.sinReferencia).toEqual([])
    expect(inventario.noClasificables).toEqual([expect.objectContaining({ storageId: libre, motivo: 'enlace_storage_ilegible:sgcDriveRecursos.webUrl' })])
    expect((await borrar()).resultados).toEqual([{ storageId: libre, resultado: 'rechazado', motivo: 'enlace_storage_ilegible:sgcDriveRecursos.webUrl' }])

    await t.run(async (ctx) => {
      for (const r of await ctx.db.query('sgcDriveRecursos').collect()) await ctx.db.delete(r._id)
      for (let n = 0; n <= LIMITE_FILAS_ENLACES_POR_TABLA; n++) {
        await ctx.db.insert('mapaSgcRelaciones', {
          bloque: 'b', origenCodigo: `X${n}`, tipoRelacion: 'referencia', ambito: 'a', destinoTipo: 'externo',
          estadoResolucion: 'resuelto', createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's',
        })
      }
    })
    inventario = await a.query(idx.inventarioStorage, { servidor: SERVIDOR })
    expect(inventario.sinReferencia).toEqual([])
    expect(inventario.noClasificables).toEqual([expect.objectContaining({ storageId: libre, motivo: 'busqueda_incompleta:enlaces:mapaSgcRelaciones' })])
    expect((await borrar()).resultados[0]).toMatchObject({ resultado: 'rechazado', motivo: 'busqueda_incompleta:enlaces:mapaSgcRelaciones' })
    expect(await t.run((ctx) => ctx.db.system.get(libre))).not.toBeNull()
  })

  test('B3: un definitivo heredado migrado y retirado no pierde el original si el recurso aún lo usa', async () => {
    const { t, rondaId, admin: a } = await preparar()
    vi.setSystemTime(DIA)
    const { storageId, recursoId } = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(binario('definitivo'))
      const recursoId = await ctx.db.insert('sgcDriveRecursos', recurso(rondaId, {
        definitivo: { storageId, fileName: 'def.pdf', contentType: 'application/pdf', size: 20, tipo: 'pdf' },
      }))
      return { storageId, recursoId }
    })
    await t.mutation(internal.migrations.migrarStorageAArchivos, { tabla: 'sgcDriveRecursos', dryRun: false })
    const definitivo = (await t.run((ctx) => ctx.db.get(recursoId)))!.definitivo as { archivoId: Id<'archivos'> }
    expect(definitivo).not.toHaveProperty('storageId')
    // Un gestor retira el registro `archivos` sin modificar el recurso; nunca se copió a Drive.
    await t.run((ctx) => ctx.db.patch(definitivo.archivoId, { estado: 'retirado', retiradoAt: DIA }))
    vi.setSystemTime(30 * DIA)
    for (const dryRun of [true, false]) {
      const r = await a.mutation(idx.depurarStorageInactivo, { servidor: SERVIDOR, estado: 'retirado', dryRun })
      expect(r.originales).toEqual([])
      expect(r.bloqueados).toEqual([{ storageId, archivoId: definitivo.archivoId, motivo: 'dependiente_por_archivoId:sgcDriveRecursos.archivoId' }])
      expect(await t.run((ctx) => ctx.db.system.get(storageId))).not.toBeNull()
    }
    expect(await t.run((ctx) => ctx.db.get(definitivo.archivoId))).toMatchObject({ storageId })
  })

  test('B3: la fase 3 de activos tampoco borra si un retirado del grupo es reciente o sigue enlazado por su archivoId', async () => {
    const { t, rondaId, admin: a } = await preparar()
    vi.setSystemTime(20 * DIA)
    const { storageId, comprobante, retirado } = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(pdf())
      const archivoId = await ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-b3-activo', storageId, nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 15,
        visibilidad: 'interna', estado: 'activo', subidoPor: 's', subidoAt: 1, copiadoADriveAt: 1, md5, sha256: SHA256_PDF,
      })
      const retirado = await ctx.db.insert('archivos', {
        proveedor: 'convex', storageId, nombre: 'r.pdf', mimeType: 'application/pdf', tamano: 15,
        visibilidad: 'interna', estado: 'retirado', subidoPor: 's', subidoAt: 1, retiradoAt: 19 * DIA,
      })
      const comprobante = { archivoId, driveFileId: 'drive-b3-activo', tamanoVerificado: 15, md5Verificado: md5, sha256Verificado: SHA256_PDF, appPropertyArchivoId: archivoId }
      return { storageId, comprobante, retirado }
    })
    const borrar = () => a.mutation(idx.depurarStorageMigrado, { servidor: SERVIDOR, verificados: [comprobante] })
    expect((await borrar()).rechazadosRevalidacion).toEqual([{ archivoId: comprobante.archivoId, motivo: 'antiguedad_insuficiente' }])

    await t.run(async (ctx) => {
      await ctx.db.patch(retirado, { retiradoAt: DIA })
      await ctx.db.insert('ptInformes', { rondaId, rondaParticipanteId: null, archivoId: retirado, nombreArchivo: 'x', publicado: false, createdAt: 1, createdBy: 's' })
    })
    expect((await borrar()).rechazadosRevalidacion).toEqual([{ archivoId: comprobante.archivoId, motivo: 'dependiente_por_archivoId:ptInformes.archivoId' }])
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).not.toBeNull()
  })

  test('menor: el ensayo en seco de inactivos cuenta una sola vez un binario compartido entre páginas', async () => {
    const { t, admin: a } = await preparar()
    vi.setSystemTime(20 * DIA)
    const storageId = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(pdf())
      for (const subidoAt of [1, 2, 3]) {
        await ctx.db.insert('archivos', {
          proveedor: 'convex', storageId, nombre: `r${subidoAt}.pdf`, mimeType: 'application/pdf', tamano: 15,
          visibilidad: 'interna', estado: 'retirado', subidoPor: 's', subidoAt, retiradoAt: DIA,
        })
      }
      return storageId
    })
    const originales = []
    let cursor: string | null = null
    do {
      const r: { originales: unknown[]; bytesRecuperables: number; cursor: string | null; terminado: boolean } =
        await a.mutation(idx.depurarStorageInactivo, { servidor: SERVIDOR, estado: 'retirado', limite: 1, cursor })
      originales.push(...r.originales)
      cursor = r.terminado ? null : r.cursor
    } while (cursor)
    expect(originales).toEqual([expect.objectContaining({ storageId, archivoIds: expect.any(Array) })])
  })

  test('N4: el representante del grupo que llega segundo en la misma página no se omite', async () => {
    const { t, admin: a } = await preparar()
    vi.setSystemTime(20 * DIA)
    const { storageId, representante } = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(pdf())
      const ids = []
      for (const n of [1, 2]) {
        ids.push(await ctx.db.insert('archivos', {
          proveedor: 'convex', storageId, nombre: `r${n}.pdf`, mimeType: 'application/pdf', tamano: 15,
          visibilidad: 'interna', estado: 'retirado', subidoPor: 's', subidoAt: n, retiradoAt: DIA,
        }))
      }
      // El representante es el de menor `_id`; se le da el `subidoAt` mayor para que llegue segundo.
      const [representante, otro] = [...ids].sort()
      await ctx.db.patch(representante!, { subidoAt: 10 })
      await ctx.db.patch(otro!, { subidoAt: 5 })
      return { storageId, representante: representante! }
    })
    const seco = await a.mutation(idx.depurarStorageInactivo, { servidor: SERVIDOR, estado: 'retirado', limite: 2 })
    expect(seco.originales).toEqual([expect.objectContaining({ storageId })])
    const real = await a.mutation(idx.depurarStorageInactivo, { servidor: SERVIDOR, estado: 'retirado', limite: 2, dryRun: false })
    expect(real.originales).toEqual([expect.objectContaining({ storageId })])
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).toBeNull()
    expect((await t.run((ctx) => ctx.db.get(representante)))?.storageBorradoAt).toEqual(expect.any(Number))
  })

  test('N1: la detección de enlaces a Storage decodifica, ignora parámetros y bloquea lo ambiguo', () => {
    const id = 'kg2abcdefghijklmnopqrstuvwxyz012'
    const otro = 'kg2zzzzzzzzzzzzzzzzzzzzzzzzzzzzz'
    const seg = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    const candidatos = [id, seg]
    const rel = (texto: string) => relacionEnlaceStorage(analizarEnlaceStorage(texto), candidatos)
    const codificado = `${id.slice(0, 5)}%${id.charCodeAt(5).toString(16)}${id.slice(6)}`
    // Un carácter codificado, doble codificación, parámetros, fragmento y caja del esquema y el dominio.
    expect(rel(`https://dep.convex.cloud/api/storage/${codificado}`)).toBe('referencia')
    expect(rel(`https://dep.convex.cloud/api/storage/${codificado.replace('%', '%25')}`)).toBe('referencia')
    expect(rel(`https://dep.convex.cloud/api/storage/${seg}?token=abc123`)).toBe('referencia')
    expect(rel(`https://dep.convex.cloud/api/storage/${seg}#frag`)).toBe('referencia')
    expect(rel(`HTTPS://DEP.CONVEX.CLOUD/api/storage/${seg}`)).toBe('referencia')
    expect(rel(`Https://Dep.Convex.Site/API/Storage/${seg}?x=1#y`)).toBe('referencia')
    expect(rel(`https://app.test/descarga?storageId=${encodeURIComponent(encodeURIComponent(id))}`)).toBe('referencia')
    // Fuera de una URL: token completo delimitado.
    expect(rel(`ver ${id}.`)).toBe('referencia')
    expect(rel(`x${id}`)).toBeNull()
    // Otro binario completo: no lo referencia.
    expect(rel(`https://dep.convex.cloud/api/storage/${otro}`)).toBeNull()
    expect(rel('https://drive.google.com/file/d/abc/view')).toBeNull()
    // Enlaces de Storage truncados o ilegibles: ambiguos, bloquean.
    expect(rel(`https://dep.convex.cloud/api/storage/${seg.slice(0, 20)}`)).toBe('ambiguo')
    expect(rel('https://dep.convex.cloud/api/storage/kg2ab')).toBe('ambiguo')
    expect(rel('https://dep.convex.cloud/api/storage/')).toBe('ambiguo')
    expect(rel(`https://dep.convex.cloud/api/storage/${seg.slice(0, 10)}%2`)).toBe('ambiguo')
    expect(rel('https://otro.convex.cloud/descargas')).toBe('ambiguo')
    expect(rel('/api/storage/%E0%A4%A')).toBe('ambiguo')
  })

  test('N1: un enlace codificado o con parámetros protege el binario y uno truncado lo deja no clasificable', async () => {
    vi.setSystemTime(DIA)
    const { t, rondaId, admin: a } = await preparar()
    const ids = await t.run(async (ctx) => {
      const codificado = await ctx.storage.store(binario('codificado'))
      const conToken = await ctx.storage.store(binario('con-token'))
      const truncado = await ctx.storage.store(binario('truncado'))
      const urlToken = (await ctx.storage.getUrl(conToken))!
      const urlTruncado = (await ctx.storage.getUrl(truncado))!
      // Un carácter del id codificado dos veces: la comparación literal no lo veía.
      const conCodigo = `https://dep.convex.cloud/api/storage/${codificado.slice(0, 3)}%25${codificado.charCodeAt(3).toString(16)}${codificado.slice(4)}`
      await ctx.db.insert('sgcDriveRecursos', recurso(rondaId, { webUrl: conCodigo }))
      await ctx.db.insert('sgcDriveRecursos', recurso(rondaId, { webUrl: `${urlToken.replace(/^https:\/\/[^/]+/, (m) => m.toUpperCase())}?token=t#f` }))
      await ctx.db.insert('sgcDriveRecursos', recurso(rondaId, { webUrl: urlTruncado.slice(0, urlTruncado.length - 30) }))
      return { codificado, conToken, truncado }
    })
    vi.setSystemTime(20 * DIA)
    const inventario = await a.query(idx.inventarioStorage, { servidor: SERVIDOR })
    expect(inventario.sinReferencia).toEqual([])
    expect(inventario.referenciadosPorEnlace.map((b) => b.storageId).sort()).toEqual([ids.codificado, ids.conToken].sort())
    expect(inventario.noClasificables).toEqual([expect.objectContaining({ storageId: ids.truncado, motivo: 'enlace_storage_ilegible:sgcDriveRecursos.webUrl' })])
    const real = await a.mutation(idx.borrarStorageSinReferencia, {
      servidor: SERVIDOR, storageIds: [ids.codificado, ids.conToken, ids.truncado], dryRun: false, confirmacion: 'BORRAR_SIN_REFERENCIA',
    })
    expect(real.resultados.map((r) => r.resultado)).toEqual(['rechazado', 'rechazado', 'rechazado'])
    for (const id of Object.values(ids)) expect(await t.run((ctx) => ctx.db.system.get(id))).not.toBeNull()
  })

  test('B3: la búsqueda inversa por archivoId cubre todos los campos del esquema que guardan un id de `archivos`', async () => {
    const enEsquema: string[] = []
    const recorrer = (tabla: string, campo: string, nodo: unknown) => {
      if (!nodo || typeof nodo !== 'object') return
      const n = nodo as Record<string, unknown>
      if (n.kind === 'id' && n.tableName === 'archivos') enEsquema.push(`${tabla}.${campo}`)
      if (n.kind === 'object') for (const [clave, hijo] of Object.entries(n.fields as object)) recorrer(tabla, clave, hijo)
      if (n.kind === 'union') for (const hijo of n.members as unknown[]) recorrer(tabla, campo, hijo)
      if (n.kind === 'array') recorrer(tabla, campo, n.element)
      if (n.kind === 'record') recorrer(tabla, campo, n.value)
    }
    for (const [tabla, definicion] of Object.entries(schema.tables)) recorrer(tabla, '', (definicion as unknown as { validator: unknown }).validator)
    const { t } = await preparar()
    const consultados = await t.run(async (ctx) => {
      const archivoId = await ctx.db.insert('archivos', {
        proveedor: 'convex', nombre: 'a', mimeType: 'application/pdf', tamano: 1, visibilidad: 'interna', estado: 'activo', subidoPor: 's', subidoAt: 1,
      })
      const consultas = consultasDominioArchivo(ctx, archivoId, 1)
      for (const { consultar } of consultas) await consultar()
      return consultas.map((c) => c.campo)
    })
    expect([...consultados].sort()).toEqual([...new Set(enEsquema)].sort())
  })

  test('3c: la búsqueda de referencias cubre todos los campos del esquema que guardan un id de `_storage`', async () => {
    const enEsquema: string[] = []
    const recorrer = (tabla: string, campo: string, nodo: unknown) => {
      if (!nodo || typeof nodo !== 'object') return
      const n = nodo as Record<string, unknown>
      if (n.kind === 'id' && n.tableName === '_storage') enEsquema.push(`${tabla}.${campo}`)
      if (n.kind === 'object') for (const [clave, hijo] of Object.entries(n.fields as object)) recorrer(tabla, clave, hijo)
      if (n.kind === 'union') for (const hijo of n.members as unknown[]) recorrer(tabla, campo, hijo)
      if (n.kind === 'array') recorrer(tabla, campo, n.element)
      if (n.kind === 'record') recorrer(tabla, campo, n.value)
    }
    for (const [tabla, definicion] of Object.entries(schema.tables)) recorrer(tabla, '', (definicion as unknown as { validator: unknown }).validator)

    const { t } = await preparar()
    const consultados = await t.run(async (ctx) => {
      const vistos: string[] = []
      const storageId = await ctx.storage.store(pdf())
      const consultas = consultasDominioStorage(ctx, storageId, 1, (tabla, _filas, _id, campo = 'storageId') => {
        vistos.push(`${tabla}.${campo}`)
        return null
      })
      for (const consultar of consultas) await consultar()
      return vistos
    })
    expect(consultados).toHaveLength(17)
    expect([...consultados, 'archivos.storageId'].sort()).toEqual([...new Set(enEsquema)].sort())
  })

  test('6: las funciones públicas de migración no aceptan un reloj del llamador', async () => {
    const { admin: a, t } = await preparar()
    const archivoId = await t.run((ctx) => ctx.db.insert('archivos', {
      proveedor: 'convex', nombre: 'a', mimeType: 'application/pdf', tamano: 15, visibilidad: 'interna', estado: 'activo', subidoPor: 's', subidoAt: 1,
    }))
    const comun = { servidor: SERVIDOR, ahora: 10 ** 15 }
    const copia = { archivoId, driveFileId: 'drive-reloj-1', md5, sha256: SHA256_PDF }
    for (const llamada of [
      () => a.query(idx.candidatosDepuracionStorage, comun as never),
      () => a.mutation(idx.depurarStorageMigrado, { ...comun, verificados: [] } as never),
      () => a.mutation(idx.reclamarCopiaADrive, { ...comun, archivoId, ejecucionId: 'e' } as never),
      () => a.mutation(idx.marcarCopiadoADrive, { ...comun, ...copia, driveFolderId: 'c', tamano: 15, ejecucionId: 'e' } as never),
      () => a.mutation(idx.registrarVerificacionDrive, { ...comun, ...copia, tamanoVerificado: 15 } as never),
    ]) await expect(llamada()).rejects.toThrow(/Unexpected field .?ahora/)
  })
})
