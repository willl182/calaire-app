// @vitest-environment edge-runtime

import { convexTest } from 'convex-test'
import { describe, expect, test } from 'vitest'
import { api, internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import schema from './schema'

const SERVIDOR = process.env.ARCHIVOS_SERVER_SECRET!

// F3: certificados, informe PT y migración de `_storage` al objeto `archivos`.

const modules = import.meta.glob('./**/*.ts')
delete modules['./archivos-pt.test.ts']

const admin = { subject: 'admin-f3', email: 'admin@calaire.test', role: 'admin' }

async function preparar(estado: 'activa' | 'documentacion_pendiente' = 'documentacion_pendiente') {
  const t = convexTest(schema, modules)
  const ids = await t.run(async (ctx) => {
    const rondaId = await ctx.db.insert('rondas', { codigo: 'R-F3', nombre: 'Ronda F3', estado, createdAt: Date.now() })
    const base = { invitadoAt: Date.now(), participantProfile: 'member' as const }
    const rpA = await ctx.db.insert('rondaParticipantes', { ...base, rondaId, workosUserId: 'user-a', email: 'a@lab.test' })
    const rpB = await ctx.db.insert('rondaParticipantes', { ...base, rondaId, workosUserId: 'user-b', email: 'b@lab.test' })
    return { rondaId, rpA, rpB }
  })
  return { t, ...ids, admin: t.withIdentity(admin), userA: t.withIdentity({ subject: 'user-a' }), userB: t.withIdentity({ subject: 'user-b' }) }
}

const pdf = () => new Blob(['%PDF-1.4 prueba'], { type: 'application/pdf' })

describe('certificados en Drive', () => {
  test('markResultDrive crea el archivo del participante; solo él (y el equipo) lo descargan', async () => {
    const { t, rondaId, rpA, userA, userB, admin: a } = await preparar()
    const certificateId = await t.run((ctx) =>
      ctx.db.insert('ptCertificados', { rondaId, rondaParticipanteId: rpA, estado: 'generando', intentos: 1, createdAt: 0, createdBy: 's', updatedAt: 0 }),
    )
    const pendiente = await t.mutation(internal.pt.certificates.crearArchivoCertificado, { certificateId, nombre: 'certificado.pdf', tamano: 100, driveFolderId: 'carp' })
    expect(await t.run((ctx) => ctx.db.get(pendiente))).toMatchObject({ estado: 'pendiente', subidoPor: 'sistema' })
    const archivoId = await t.mutation(internal.pt.certificates.markResultDrive, { certificateId, archivoId: pendiente, driveFileId: 'drive-cert-1', driveFolderId: 'carp', tamano: 100 })
    expect(await userA.query(api.pt.certificates.getMine, { rondaId })).toMatchObject({ estado: 'generado', url: `/api/archivos/${archivoId}` })
    expect(await userA.mutation(api.pt.certificates.getMineDownload, { rondaId })).toMatchObject({ url: `/api/archivos/${archivoId}` })
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: archivoId! })).toMatchObject({ proveedor: 'drive', driveFileId: 'drive-cert-1' })
    expect(await userB.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: archivoId! })).toBeNull()
    expect(await a.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: archivoId! })).not.toBeNull()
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

  test('dryRun por defecto: plan sin escrituras', async () => {
    const { t, rondaId, rpA } = await preparar()
    const { huerfana } = await sembrar(t, rondaId, rpA)
    const r = await t.mutation(internal.migrations.migrarStorageAArchivos, { tabla: 'sgcEvidenciaVersiones' })
    // F4 (#13): en seco ya se informa el binario faltante y no entra en el plan.
    expect(r).toMatchObject({ dryRun: true, pendientes: 3, migrados: 0, terminado: true, sinBinario: [`${huerfana}.storageId`] })
    expect(r.plan.map((p) => p.nombre)).toEqual(['v1.pdf', 'v2.pdf', 'v3.pdf'])
    expect(await t.run((ctx) => ctx.db.query('archivos').collect())).toHaveLength(0)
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

  test('fase 2: solo admin marca la copia y se valida el tamaño', async () => {
    const { t, rondaId, rpA, userA, admin: a } = await preparar()
    const { versiones } = await sembrar(t, rondaId, rpA)
    await t.mutation(internal.migrations.migrarStorageAArchivos, { tabla: 'sgcEvidenciaVersiones', dryRun: false })
    const { pendientes } = await a.query(api.archivos.index.heredadosPendientesDeCopia, { servidor: SERVIDOR })
    expect(pendientes).toHaveLength(3)
    await expect(userA.query(api.archivos.index.heredadosPendientesDeCopia, { servidor: SERVIDOR })).rejects.toThrow()
    const { archivoId } = pendientes[0]
    await expect(a.mutation(api.archivos.index.marcarCopiadoADrive, { servidor: SERVIDOR, archivoId, driveFileId: 'drive-archivo-d', driveFolderId: 'c', tamano: 999 })).rejects.toThrow(/no coincide/)
    await a.mutation(api.archivos.index.marcarCopiadoADrive, { servidor: SERVIDOR, archivoId, driveFileId: 'drive-archivo-d', driveFolderId: 'c', tamano: 15 })
    expect((await a.query(api.archivos.index.heredadosPendientesDeCopia, { servidor: SERVIDOR })).pendientes).toHaveLength(2)
    // F4 (#13): paginado; con lotes de 1 se recorren todos sin repetir.
    const vistos: string[] = []
    let cursor: string | null = null
    do {
      const r: { pendientes: Array<{ archivoId: string }>; cursor: string | null } = await a.query(api.archivos.index.heredadosPendientesDeCopia, { servidor: SERVIDOR, limite: 1, cursor })
      vistos.push(...r.pendientes.map((p) => p.archivoId))
      cursor = r.cursor
    } while (cursor)
    expect(new Set(vistos).size).toBe(2)
    expect(await t.run((ctx) => ctx.db.get(archivoId))).toMatchObject({ proveedor: 'drive', driveFileId: 'drive-archivo-d' })
    void versiones
  })
})
