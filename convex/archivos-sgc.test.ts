// @vitest-environment edge-runtime

import { convexTest } from 'convex-test'
import { describe, expect, test } from 'vitest'
import { api } from './_generated/api'
import type { Id } from './_generated/dataModel'
import schema from './schema'

const SERVIDOR = process.env.ARCHIVOS_SERVER_SECRET!

// F2: archivos del SGC y de la ficha en Drive (objeto `archivos`) conviviendo con lo heredado.

const modules = import.meta.glob('./**/*.ts')
delete modules['./archivos-sgc.test.ts']

const admin = { subject: 'admin-f2', email: 'admin@calaire.test', role: 'admin' }
const staff = { subject: 'staff-f2', email: 'staff@calaire.test', role: 'staff' }

async function preparar() {
  const t = convexTest(schema, modules)
  const ids = await t.run(async (ctx) => {
    const rondaId = await ctx.db.insert('rondas', { codigo: 'R-F2', nombre: 'Ronda F2', estado: 'activa', createdAt: Date.now() })
    const base = { invitadoAt: Date.now(), participantProfile: 'member' as const }
    const rpA = await ctx.db.insert('rondaParticipantes', { ...base, rondaId, workosUserId: 'user-a', email: 'a@lab.test' })
    const rpB = await ctx.db.insert('rondaParticipantes', { ...base, rondaId, workosUserId: 'user-b', email: 'b@lab.test' })
    await ctx.db.insert('sgcHitosRonda', {
      rondaId, codigo: 'INICIO_RONDA', nombre: 'Inicio de ronda', fase: 'Inicio de ronda', fechaObjetivo: '2026-08-01', fechaReal: null, estado: 'pendiente',
      responsable: 'Calaire', visibleParticipante: true, bloqueaCierre: false, formatoRelacionado: 'F-PSEA-19', notas: null, createdAt: 0, createdBy: 'seed', updatedAt: 0, updatedBy: 'seed',
    })
    return { rondaId, rpA, rpB }
  })
  return {
    t,
    ...ids,
    admin: t.withIdentity(admin),
    staff: t.withIdentity(staff),
    userA: t.withIdentity({ subject: 'user-a' }),
    userB: t.withIdentity({ subject: 'user-b' }),
    externo: t.withIdentity({ subject: 'user-x' }),
  }
}

type Cliente = Awaited<ReturnType<typeof preparar>>['staff']

/** Simula la subida completa (lo que hace `src/server/files.ts` contra Drive). */
async function subir(cliente: Cliente, datos: { nombre: string; mimeType: string; tamano: number; rondaId?: Id<'rondas'>; rondaParticipanteId?: Id<'rondaParticipantes'>; visibilidad?: 'interna' | 'participante' }) {
  const { nombre, mimeType, tamano, rondaId, rondaParticipanteId, visibilidad = 'interna' } = datos
  const archivoId = await cliente.mutation(api.archivos.index.crearArchivoPendiente, { servidor: SERVIDOR,
    nombre, mimeType, tamano, driveFolderId: 'carpeta', visibilidad, rondaId: rondaId ?? null, rondaParticipanteId: rondaParticipanteId ?? null,
  })
  await cliente.mutation(api.archivos.index.registrarSesionSubida, { servidor: SERVIDOR, archivoId, driveSesionUrl: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=s' })
  await cliente.mutation(api.archivos.index.confirmarArchivo, { servidor: SERVIDOR, archivoId, driveFileId: `drive_${archivoId}`.slice(0, 60), tamano })
  return archivoId
}

describe('F-PSEA-19 en Drive', () => {
  test('interno hasta publicar; luego solo participantes de la ronda', async () => {
    const { t, rondaId, staff: s, admin: a, userA, externo } = await preparar()
    const { actaId } = await s.mutation(api.sgc.index.inicializarActaInicio, { rondaId })
    const archivoId = await subir(s, { nombre: 'acta.pdf', mimeType: 'application/pdf', tamano: 1234, rondaId })

    await expect(
      s.mutation(api.sgc.index.registrarPdfFirmadoActaInicio, { actaId, archivoId, fileName: 'acta.pdf', contentType: 'application/pdf', size: 999 }),
    ).rejects.toThrow(/metadata inconsistente/)
    await s.mutation(api.sgc.index.registrarPdfFirmadoActaInicio, { actaId, archivoId, fileName: 'acta.pdf', contentType: 'application/pdf', size: 1234 })

    expect(await s.query(api.sgc.index.getActaInicioDownloadUrl, { rondaId, tipo: 'pdf_firmado_interno' })).toBe(`/api/archivos/${archivoId}`)
    expect(await userA.query(api.sgc.index.getActaInicioDownloadUrl, { rondaId, tipo: 'pdf_firmado' })).toBeNull()
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId })).toBeNull()

    await a.mutation(api.sgc.index.cambiarPublicacionActaInicio, { actaId, publicaParticipante: true })
    expect(await userA.query(api.sgc.index.getActaInicioDownloadUrl, { rondaId, tipo: 'pdf_firmado' })).toBe(`/api/archivos/${archivoId}`)
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId })).toMatchObject({ proveedor: 'drive', nombre: 'acta.pdf' })
    expect(await externo.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId })).toBeNull()

    const archivo = await t.run((ctx) => ctx.db.get(archivoId))
    expect(archivo).toMatchObject({ entidadTipo: 'sgcActasInicio', entidadId: actaId, rondaId })

    await a.mutation(api.sgc.index.cambiarPublicacionActaInicio, { actaId, publicaParticipante: false })
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId })).toBeNull()
  })

  test('no se puede usar el archivo de otro usuario ni moverlo a otro registro', async () => {
    const { t, rondaId, staff: s, admin: a } = await preparar()
    const { actaId } = await s.mutation(api.sgc.index.inicializarActaInicio, { rondaId })
    const ajeno = await subir(a, { nombre: 'x.pdf', mimeType: 'application/pdf', tamano: 10, rondaId })
    await expect(
      s.mutation(api.sgc.index.registrarPdfFirmadoActaInicio, { actaId, archivoId: ajeno, fileName: 'x.pdf', contentType: 'application/pdf', size: 10 }),
    ).rejects.toThrow(/Permisos insuficientes/)

    const propio = await subir(s, { nombre: 'y.pdf', mimeType: 'application/pdf', tamano: 10, rondaId })
    await t.run((ctx) => ctx.db.patch(propio, { entidadTipo: 'sgcEvidenciaVersiones', entidadId: 'otro' }))
    await expect(
      s.mutation(api.sgc.index.registrarPdfFirmadoActaInicio, { actaId, archivoId: propio, fileName: 'y.pdf', contentType: 'application/pdf', size: 10 }),
    ).rejects.toThrow(/asociado a otro registro/)
  })

  test('exige archivoId y rechaza un storageId nuevo (F4: nada nuevo a Convex Storage)', async () => {
    const { t, rondaId, staff: s } = await preparar()
    const { actaId } = await s.mutation(api.sgc.index.inicializarActaInicio, { rondaId })
    const archivoId = await subir(s, { nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 4, rondaId })
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(['%PDF'], { type: 'application/pdf' })))
    await expect(
      s.mutation(api.sgc.index.registrarPdfFirmadoActaInicio, { actaId, fileName: 'a.pdf', contentType: 'application/pdf', size: 4 }),
    ).rejects.toThrow(/archivoId/)
    await expect(
      s.mutation(api.sgc.index.registrarPdfFirmadoActaInicio, { actaId, storageId, fileName: 'a.pdf', contentType: 'application/pdf', size: 4 }),
    ).rejects.toThrow(/Google Drive/)
    await expect(
      s.mutation(api.sgc.index.registrarPdfFirmadoActaInicio, { actaId, archivoId, storageId, fileName: 'a.pdf', contentType: 'application/pdf', size: 4 }),
    ).rejects.toThrow(/Google Drive/)
  })
})

describe('evidencias SGC', () => {
  test('nueva versión en Drive y versión heredada en Convex Storage', async () => {
    const { t, rondaId, staff: s } = await preparar()
    const serieId = await t.run((ctx) =>
      ctx.db.insert('sgcEvidenciaSeries', { rondaId, formato: 'F-PSEA-20', seccion: null, nombre: 'F20', requerida: true, publicaParticipante: false, createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's' }),
    )
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(['viejo'], { type: 'application/pdf' })))
    const heredada = await t.run((ctx) =>
      ctx.db.insert('sgcEvidenciaVersiones', { serieId, rondaId, storageId, version: 1, estado: 'reemplazada', fileName: 'v1.pdf', contentType: 'application/pdf', size: 5, createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's' }),
    )
    const archivoId = await subir(s, { nombre: 'v2.pdf', mimeType: 'application/pdf', tamano: 20, rondaId })
    await s.mutation(api.sgc.index.registrarEvidenciaVersion, { serieId, archivoId, fileName: 'v2.pdf', contentType: 'application/pdf', size: 20, hash: null })

    const nueva = await t.run((ctx) => ctx.db.query('sgcEvidenciaVersiones').withIndex('by_serieId_and_estado', (q) => q.eq('serieId', serieId).eq('estado', 'vigente')).first())
    expect(nueva).toMatchObject({ archivoId, storageId: null })
    expect(await s.query(api.sgc.index.getDownloadUrl, { evidenciaVersionId: nueva!._id })).toBe(`/api/archivos/${archivoId}`)
    expect(await s.query(api.sgc.index.getDownloadUrl, { evidenciaVersionId: heredada })).toMatch(/^https?:\/\//)
  })
})

describe('ficha: PDF de seguridad social y ARL', () => {
  async function ficha(t: Awaited<ReturnType<typeof preparar>>['t'], rondaParticipanteId: Id<'rondaParticipantes'>) {
    return t.run((ctx) =>
      ctx.db.insert('fichasRegistro', {
        rondaParticipanteId, estacionamiento: false, decDatosCorrectos: false, decAceptaCondiciones: false, decCompromisos: false, decFirmaAutorizada: false, estado: 'borrador', createdAt: 0, updatedAt: 0,
      }),
    )
  }
  const acompanante = (archivoId: Id<'archivos'>) => ({ sortOrder: 1, nombreCompleto: 'Ana', documentoIdentidad: '1', rol: 'Técnica', seguridadSocialArlArchivoId: archivoId, seguridadSocialArlFileName: 'arl.pdf', seguridadSocialArlContentType: 'application/pdf', seguridadSocialArlSize: 10 })

  test('propio: se guarda y se sirve por /api/archivos; ajeno: rechazado', async () => {
    const { t, rondaId, rpA, rpB, userA, userB, admin: a } = await preparar()
    const fichaA = await ficha(t, rpA)
    const fichaB = await ficha(t, rpB)
    const arlA = await subir(userA, { nombre: 'arl.pdf', mimeType: 'application/pdf', tamano: 10, rondaId, rondaParticipanteId: rpA, visibilidad: 'participante' })

    await expect(userB.mutation(api.fichas.index.replaceAcompanantes, { fichaId: fichaB, items: [acompanante(arlA)] })).rejects.toThrow(/no está disponible/)
    await expect(a.mutation(api.fichas.index.adminReplaceAcompanantes, { fichaId: fichaB, items: [acompanante(arlA)] })).rejects.toThrow(/no está disponible/)

    await userA.mutation(api.fichas.index.replaceAcompanantes, { fichaId: fichaA, items: [acompanante(arlA)] })
    const leida = await userA.query(api.fichas.index.getFichaByRondaParticipante, { rondaParticipanteId: rpA })
    expect(leida?.acompanantes[0].seguridadSocialArlUrl).toBe(`/api/archivos/${arlA}`)
    expect(await userB.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: arlA })).toBeNull()
    expect(await a.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: arlA })).not.toBeNull()
    expect(await t.run((ctx) => ctx.db.get(arlA))).toMatchObject({ entidadTipo: 'fichasRegistro', entidadId: fichaA })
  })
})
