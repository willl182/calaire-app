// @vitest-environment edge-runtime

import { convexTest } from 'convex-test'
import { describe, expect, test } from 'vitest'
import { api, internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { CORTE_HUERFANOS_MS } from './archivos/limpieza'
import schema from './schema'

const SERVIDOR = process.env.ARCHIVOS_SERVER_SECRET!

// F2: archivos del SGC y de la ficha en Drive (objeto `archivos`) conviviendo con lo heredado.

const modules = import.meta.glob('./**/*.ts')
delete modules['./archivos-sgc.test.ts']

const admin = { subject: 'admin-f2', email: 'admin@calaire.test', role: 'admin' }
const staff = { subject: 'staff-f2', email: 'staff@calaire.test', role: 'admin' }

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

  test('tras migrar lo heredado, acta y recurso F-PSEA-19 con registros distintos del mismo binario siguen visibles', async () => {
    const { t, rondaId, staff: s, admin: a, userA } = await preparar()
    const recursoId = await s.mutation(api.sgc.index.upsertDriveRecurso, {
      rondaId, codigo: 'F-PSEA-19', nombre: 'Acta', fase: null, tipo: 'pdf',
      formatoRelacionado: 'F-PSEA-19', webUrl: null, templateUrl: null, notas: null,
    })
    const { actaId } = await s.mutation(api.sgc.index.inicializarActaInicio, { rondaId })
    const delActa = await subir(s, { nombre: 'acta.pdf', mimeType: 'application/pdf', tamano: 10, rondaId })
    await s.mutation(api.sgc.index.registrarPdfFirmadoActaInicio, { actaId, archivoId: delActa, fileName: 'acta.pdf', contentType: 'application/pdf', size: 10 })
    await a.mutation(api.sgc.index.cambiarPublicacionActaInicio, { actaId, publicaParticipante: true })

    // La fase 1 de la migración crea un `archivo` por campo: el recurso queda con otro id.
    const delRecurso = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(['0123456789'], { type: 'application/pdf' }))
      const original = (await ctx.db.get(delActa))!
      await ctx.db.patch(delActa, { storageId })
      const { _id, _creationTime, ...copia } = original
      void _id; void _creationTime
      const otro = await ctx.db.insert('archivos', { ...copia, storageId, driveFileId: 'drive_del_recurso_0001', entidadTipo: 'sgcDriveRecursos', entidadId: recursoId })
      const recurso = (await ctx.db.get(recursoId))!
      await ctx.db.patch(recursoId, { definitivo: { ...(recurso.definitivo as { archivoId: Id<'archivos'> }), archivoId: otro } as typeof recurso.definitivo })
      return otro
    })
    const visible = async () => ({
      listado: Boolean((await userA.query(api.sgc.index.listDriveRecursosParticipante, { rondaId })).find((r) => r._id === recursoId)),
      proxy: (await userA.query(api.sgc.index.getDriveRecursoDefinitivoDescarga, { servidor: SERVIDOR, recursoId }))?.archivoId ?? null,
      acta: await userA.query(api.sgc.index.getActaInicioDownloadUrl, { rondaId, tipo: 'pdf_firmado' }),
      directoActa: Boolean(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: delActa })),
      directoRecurso: Boolean(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: delRecurso })),
    })
    expect(await visible()).toEqual({ listado: true, proxy: delRecurso, acta: `/api/archivos/${delActa}`, directoActa: true, directoRecurso: true })

    // Tras la fase 3 ya no hay `storageId` común: se reconocen por tamaño y resumen.
    await t.run(async (ctx) => {
      await ctx.db.patch(delActa, { storageId: null, md5: 'abc' })
      await ctx.db.patch(delRecurso, { storageId: null, md5: 'abc' })
    })
    expect((await visible()).listado).toBe(true)

    // Dos binarios distintos (otro resumen): el recurso ya no representa el PDF vigente del acta.
    await t.run((ctx) => ctx.db.patch(delRecurso, { md5: 'zzz' }))
    expect(await visible()).toEqual({ listado: false, proxy: null, acta: null, directoActa: false, directoRecurso: false })
  })
  test('el PDF F-PSEA-19 vigente comparte visibilidad entre listado, proxy y descarga directa', async () => {
    const { t, rondaId, staff: s, admin: a, userA } = await preparar()
    const recursoId = await s.mutation(api.sgc.index.upsertDriveRecurso, {
      rondaId, codigo: 'F-PSEA-19', nombre: 'Acta', fase: null, tipo: 'pdf',
      formatoRelacionado: 'F-PSEA-19', webUrl: null, templateUrl: null, notas: null,
    })
    const { actaId } = await s.mutation(api.sgc.index.inicializarActaInicio, { rondaId })
    const original = await subir(s, { nombre: 'acta1.pdf', mimeType: 'application/pdf', tamano: 10, rondaId })
    const reemplazo = await subir(s, { nombre: 'acta2.pdf', mimeType: 'application/pdf', tamano: 10, rondaId })
    const registrar = (archivoId: Id<'archivos'>) => s.mutation(api.sgc.index.registrarPdfFirmadoActaInicio, {
      actaId, archivoId, fileName: 'acta.pdf', contentType: 'application/pdf', size: 10,
    })
    const publicar = (publicaParticipante: boolean) => a.mutation(api.sgc.index.cambiarPublicacionActaInicio, { actaId, publicaParticipante })
    const acceso = (archivoId: Id<'archivos'>) => userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId })
    async function verificar(archivoId: Id<'archivos'>, visible: boolean) {
      const listado = await userA.query(api.sgc.index.listDriveRecursosParticipante, { rondaId })
      const proxy = await userA.query(api.sgc.index.getDriveRecursoDefinitivoDescarga, { servidor: SERVIDOR, recursoId })
      const acta = await userA.query(api.sgc.index.getActaInicioDownloadUrl, { rondaId, tipo: 'pdf_firmado' })
      expect(Boolean(listado.find((recurso) => recurso._id === recursoId))).toBe(visible)
      expect(proxy?.archivoId ?? null).toBe(visible ? archivoId : null)
      expect(acta).toBe(visible ? `/api/archivos/${archivoId}` : null)
      const descargaActa = await userA.query(api.sgc.index.getActaInicioArchivoDescarga, { servidor: SERVIDOR, rondaId, tipo: 'pdf_firmado' })
      expect(descargaActa?.archivoId ?? null).toBe(visible ? archivoId : null)
      if (visible) expect(await acceso(archivoId)).toMatchObject({ cacheable: false })
      else expect(await acceso(archivoId)).toBeNull()
    }

    await registrar(original)
    await publicar(true)
    await verificar(original, true)
    await t.run((ctx) => ctx.db.patch(rondaId, { estado: 'borrador' }))
    await verificar(original, false)
    expect(await s.query(api.sgc.index.getActaInicioArchivoDescarga, {
      servidor: SERVIDOR, rondaId, tipo: 'pdf_firmado_interno',
    })).toMatchObject({ archivoId: original })
    await t.run((ctx) => ctx.db.patch(original, { visibilidad: 'publica' }))
    await verificar(original, false)
    // Los definitivos heredados pueden pertenecer al propio recurso en vez del acta.
    await t.run((ctx) => ctx.db.patch(original, { entidadTipo: 'sgcDriveRecursos', entidadId: recursoId }))
    await verificar(original, false)
    await t.run((ctx) => ctx.db.patch(rondaId, { estado: 'documentacion_pendiente' }))
    await verificar(original, true)
    await t.run((ctx) => ctx.db.patch(original, { entidadTipo: 'sgcActasInicio', entidadId: actaId, visibilidad: 'interna' }))
    await t.run((ctx) => ctx.db.patch(rondaId, { estado: 'activa' }))
    await s.mutation(api.sgc.index.retirarDriveRecurso, { recursoId, motivo: 'Retirado' })
    await verificar(original, false)
    await s.mutation(api.sgc.index.actualizarEstadoDriveRecurso, { recursoId, estado: 'no_aplica', notas: 'No aplica' })
    await verificar(original, false)
    await s.mutation(api.sgc.index.actualizarEstadoDriveRecurso, { recursoId, estado: 'diligenciado', notas: null })
    await verificar(original, true)
    await publicar(false)
    await verificar(original, false)
    await registrar(reemplazo)
    await publicar(true)
    await verificar(reemplazo, true)
    expect(await acceso(original)).toBeNull()
    expect(await t.run((ctx) => ctx.db.get(original))).toMatchObject({ estado: 'activo' })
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

  test('I1: DOCX regenerable se retira al regenerar y al actualizar el acta; PDF firmado se conserva activo como historial sin quedar visible al participante', async () => {
    const { t, rondaId, staff: s, admin: a, userA } = await preparar()
    await s.mutation(api.sgc.index.upsertDriveRecurso, {
      rondaId, codigo: 'F-PSEA-19', nombre: 'F19', fase: null, tipo: 'documento', formatoRelacionado: 'F-PSEA-19', webUrl: null, templateUrl: null, notas: null,
    })
    const { actaId } = await s.mutation(api.sgc.index.inicializarActaInicio, { rondaId })
    const datosActa = {
      actaId,
      fecha: '2026-08-01',
      lugar: 'Laboratorio Calaire',
      textoInicio: 'Se declara formalmente iniciada la ronda.',
      organizadores: [
        { nombre: 'Org 1', entidad: 'Calaire' },
        { nombre: 'Org 2', entidad: 'Calaire' },
      ],
    }
    await s.mutation(api.sgc.index.actualizarActaInicio, datosActa)

    // 1. Reemplazar DOCX retira el anterior con papelera pendiente.
    const mimeDocx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    const docx1 = await subir(s, { nombre: 'acta1.docx', mimeType: mimeDocx, tamano: 100, rondaId })
    const docx2 = await subir(s, { nombre: 'acta2.docx', mimeType: mimeDocx, tamano: 120, rondaId })
    await s.mutation(api.sgc.index.registrarDocxActaInicio, { actaId, archivoId: docx1, fileName: 'acta1.docx', contentType: mimeDocx, size: 100 })
    await s.mutation(api.sgc.index.registrarDocxActaInicio, { actaId, archivoId: docx2, fileName: 'acta2.docx', contentType: mimeDocx, size: 120 })
    expect(await t.run((ctx) => ctx.db.get(docx1))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })
    expect(await t.run((ctx) => ctx.db.get(docx2))).toMatchObject({ estado: 'activo' })
    const descargaDocx = api.sgc.index.getActaInicioArchivoDescarga
    const docxArgs = { rondaId, tipo: 'docx' as const, servidor: SERVIDOR }
    await expect(s.query(descargaDocx, { ...docxArgs, servidor: '' })).rejects.toThrow(/reservada al servidor/)
    await expect(userA.query(descargaDocx, docxArgs)).rejects.toThrow(/Permisos/)
    expect(await s.query(descargaDocx, docxArgs)).toMatchObject({ archivoId: docx2, storageUrl: null, mimeType: mimeDocx })

    // 2. Reemplazar PDF firmado CONSERVA pdf1 activo como historial.
    const pdf1 = await subir(s, { nombre: 'firmada1.pdf', mimeType: 'application/pdf', tamano: 200, rondaId })
    const pdf2 = await subir(s, { nombre: 'firmada2.pdf', mimeType: 'application/pdf', tamano: 210, rondaId })
    await s.mutation(api.sgc.index.registrarPdfFirmadoActaInicio, { actaId, archivoId: pdf1, fileName: 'firmada1.pdf', contentType: 'application/pdf', size: 200 })
    await s.mutation(api.sgc.index.registrarPdfFirmadoActaInicio, { actaId, archivoId: pdf2, fileName: 'firmada2.pdf', contentType: 'application/pdf', size: 210 })
    expect(await t.run((ctx) => ctx.db.get(pdf1))).toMatchObject({ estado: 'activo' })
    expect(await t.run((ctx) => ctx.db.get(pdf2))).toMatchObject({ estado: 'activo' })

    // 3. Al publicar el acta, el participante solo puede ver el PDF vigente (pdf2), NO el antiguo (pdf1); el equipo ve ambos.
    await a.mutation(api.sgc.index.cambiarPublicacionActaInicio, { actaId, publicaParticipante: true })
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: pdf2 })).toMatchObject({ nombre: 'firmada2.pdf' })
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: pdf1 })).toBeNull()
    expect(await s.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: pdf1 })).toMatchObject({ nombre: 'firmada1.pdf' })

    // 4. Al actualizar el acta, el DOCX vigente se retira, pero el PDF firmado sigue activo (y deja de ser visible para participantes).
    await s.mutation(api.sgc.index.actualizarActaInicio, { ...datosActa, textoInicio: 'Texto ajustado.' })
    expect(await t.run((ctx) => ctx.db.get(docx2))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })
    expect(await t.run((ctx) => ctx.db.get(pdf2))).toMatchObject({ estado: 'activo' })
    expect(await t.run((ctx) => ctx.db.get(pdf1))).toMatchObject({ estado: 'activo' })
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: pdf2 })).toBeNull()
    expect(await s.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: pdf2 })).toMatchObject({ nombre: 'firmada2.pdf' })
  })
})

describe('evidencias SGC y documentos SGC (historial conservado)', () => {
  test('nueva versión en Drive y versión heredada en Convex Storage; historial de evidencias NO se retira', async () => {
    const { t, rondaId, staff: s, userA } = await preparar()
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
    expect(await s.query(api.sgc.index.getDownloadUrl, { evidenciaVersionId: heredada })).toBe(`/api/sgc/archivos/evidencia/${heredada}/version`)
    const descargarEvidencia = api.sgc.index.getEvidenciaVersionDescarga
    const evidenciaArgs = { evidenciaVersionId: heredada, servidor: SERVIDOR }
    await expect(s.query(descargarEvidencia, { ...evidenciaArgs, servidor: '' })).rejects.toThrow(/reservada al servidor/)
    await expect(userA.query(descargarEvidencia, evidenciaArgs)).rejects.toThrow(/Permisos/)
    expect(await s.query(descargarEvidencia, evidenciaArgs)).toMatchObject({ storageUrl: expect.stringMatching(/^https?:/), nombre: 'v1.pdf' })

    // Subir v3 reemplaza a v2 como vigente, pero v2 permanece activo como historial.
    const archivoV3 = await subir(s, { nombre: 'v3.pdf', mimeType: 'application/pdf', tamano: 25, rondaId })
    await s.mutation(api.sgc.index.registrarEvidenciaVersion, { serieId, archivoId: archivoV3, fileName: 'v3.pdf', contentType: 'application/pdf', size: 25, hash: null })
    expect(await t.run((ctx) => ctx.db.get(archivoId))).toMatchObject({ estado: 'activo' })
    expect(await t.run((ctx) => ctx.db.get(archivoV3))).toMatchObject({ estado: 'activo' })
  })

  test('H2 (punto 3): versiones oficiales de documentos SGC conservan historial en activo', async () => {
    const { t, staff: s, userA } = await preparar()
    const documentoId = await t.run((ctx) =>
      ctx.db.insert('documentosSgc', {
        codigo: 'P-PSEA-01',
        nombre: 'Procedimiento prueba',
        proceso: 'Operacion',
        tipo: 'procedimiento',
        estado: 'vigente',
        visibilidad: 'interna',
        propietario: 'Calaire',
        criticidad: 'media',
        createdAt: 0,
        createdBy: 's',
        updatedAt: 0,
        updatedBy: 's',
      }),
    )
    const v1 = await subir(s, { nombre: 'doc-v1.pdf', mimeType: 'application/pdf', tamano: 30 })
    const v2 = await subir(s, { nombre: 'doc-v2.pdf', mimeType: 'application/pdf', tamano: 35 })
    await s.mutation(api.sgc.index.registrarDocumentoSgcVersion, {
      documentoId, fechaVigencia: '2026-01-01', resumenCambios: 'v1', storageId: null, archivoId: v1, fileName: 'doc-v1.pdf', contentType: 'application/pdf', size: 30, hash: null,
    })
    await s.mutation(api.sgc.index.registrarDocumentoSgcVersion, {
      documentoId, fechaVigencia: '2026-06-01', resumenCambios: 'v2', storageId: null, archivoId: v2, fileName: 'doc-v2.pdf', contentType: 'application/pdf', size: 35, hash: null,
    })
    const version1 = await t.run((ctx) =>
      ctx.db.query('documentoSgcVersiones').withIndex('by_documentoId', (q) => q.eq('documentoId', documentoId)).first())
    const descargarDocumento = api.sgc.index.getDocumentoSgcVersionDescarga
    const versionArgs = { documentoId, versionId: version1!._id, servidor: SERVIDOR }
    await expect(s.query(descargarDocumento, { ...versionArgs, servidor: '' })).rejects.toThrow(/reservada al servidor/)
    await expect(userA.query(descargarDocumento, versionArgs)).rejects.toThrow(/Permisos/)
    expect(await s.query(descargarDocumento, versionArgs)).toMatchObject({ archivoId: v1, storageUrl: null, nombre: 'doc-v1.pdf' })
    expect(await t.run((ctx) => ctx.db.get(v1))).toMatchObject({ estado: 'activo' })
    expect(await t.run((ctx) => ctx.db.get(v2))).toMatchObject({ estado: 'activo' })
  })
  test('una versión oficial admite 10 MB y rechaza un archivo confirmado de 10 MB más un byte', async () => {
    const { t, staff: s } = await preparar()
    const documentoId = await t.run((ctx) => ctx.db.insert('documentosSgc', {
      codigo: 'P-PSEA-LIMITE', nombre: 'Documento', proceso: 'Operación', tipo: 'procedimiento',
      estado: 'vigente', visibilidad: 'interna', propietario: 'Calaire', criticidad: 'media',
      createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's',
    }))
    const args = {
      documentoId, estado: 'vigente' as const, fileName: 'documento.pdf', contentType: 'application/pdf',
      hash: null, resumenCambios: 'Alta', elaboradoPor: null, revisadoPor: null, aprobadoPor: null,
      fechaRevision: null, fechaAprobacion: null, fechaVigencia: null,
    }
    const registrar = async (size: number) => {
      const archivoId = await subir(s, { nombre: args.fileName, mimeType: args.contentType, tamano: size })
      return s.mutation(api.sgc.index.registrarVersionOficial, { ...args, archivoId, size })
    }
    await expect(registrar(10 * 1024 * 1024)).resolves.toEqual(expect.any(String))
    await expect(registrar(10 * 1024 * 1024 + 1)).rejects.toMatchObject({
      data: { codigo: 400, mensaje: 'El archivo está vacío o excede el límite de 10 MB.' },
    })
    const versiones = await t.run((ctx) => ctx.db.query('documentoSgcVersiones').collect())
    expect(versiones).toHaveLength(1)
    expect(versiones[0].estado).toBe('vigente')
  })

})

describe('H2 (punto 3) + B1: recurso definitivo Drive SGC y F-PSEA-21', () => {
  test.each(['F-PSEA-01', 'F-PSEA-20'])('%s contrasta los metadatos del definitivo y guarda el nombre de archivos', async (codigo) => {
    const { t, rondaId, staff: s } = await preparar()
    const archivoId = await subir(s, { nombre: 'original.pdf', mimeType: 'application/pdf', tamano: 20, rondaId })
    const args = { rondaId, codigo, nombre: codigo, tipo: 'pdf' as const, fase: null, formatoRelacionado: codigo, webUrl: null, templateUrl: null, notas: null }
    const definitivo = { archivoId, fileName: 'declarado.pdf', contentType: 'application/pdf', size: 20 }
    await expect(s.mutation(api.sgc.index.upsertDriveRecurso, { ...args, definitivo: { ...definitivo, contentType: 'image/png' } })).rejects.toThrow(/tipo.*no coincide/)
    await expect(s.mutation(api.sgc.index.upsertDriveRecurso, { ...args, definitivo: { ...definitivo, size: 21 } })).rejects.toThrow(/tamaño.*no coincide/)
    const recursoId = await s.mutation(api.sgc.index.upsertDriveRecurso, { ...args, definitivo })
    expect(await t.run((ctx) => ctx.db.get(recursoId))).toMatchObject({ definitivo: { ...definitivo, fileName: 'original.pdf' } })
  })

  test('una foto de instrumento no puede apuntar a un PDF del mismo tamaño', async () => {
    const { rondaId, staff: s } = await preparar()
    const { relacionId } = await s.mutation(api.sgc.index.inicializarRelacionInstrumentos, { rondaId })
    const relacion = await s.query(api.sgc.index.getRelacionInstrumentosRonda, { rondaId })
    if (!relacion) throw new Error('Relación de instrumentos de prueba ausente.')
    expect(relacion._id).toBe(relacionId)
    const archivoId = await subir(s, { nombre: 'original.pdf', mimeType: 'application/pdf', tamano: 20, rondaId })
    await expect(s.mutation(api.sgc.index.registrarFotoInstrumentoRonda, {
      itemId: relacion.items[0]._id, tipoFoto: 'general', archivoId, fileName: 'foto.png', contentType: 'image/png', size: 20,
    })).rejects.toThrow(/tipo.*no coincide/)
  })

  test('el listado de definitivos heredados SGC nunca resuelve Storage para el cliente', async () => {
    const { t, rondaId, userA, externo, staff: s } = await preparar()
    const recursoId = await s.mutation(api.sgc.index.upsertDriveRecurso, {
      rondaId, codigo: 'F-PSEA-01', nombre: 'Definitivo', tipo: 'pdf', fase: null,
      formatoRelacionado: 'F-PSEA-01', webUrl: 'https://drive.google.com/privado', templateUrl: null, notas: null,
    })
    await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(['%PDF-'], { type: 'application/pdf' }))
      await ctx.db.patch(recursoId, { definitivo: { storageId }, publicaParticipante: true })
    })
    const ruta = `/api/sgc/archivos/recurso/${recursoId}/definitivo`
    const resultados = await userA.query(api.sgc.index.listDriveRecursosParticipante, { rondaId })
    expect(resultados).toEqual([expect.objectContaining({ definitivo: { webUrl: ruta, tipo: null } })])
    expect(JSON.stringify(resultados)).not.toMatch(/https?:/)
    const args = { servidor: SERVIDOR, recursoId }
    await expect(userA.query(api.sgc.index.getDriveRecursoDefinitivoDescarga, { ...args, servidor: 'inválido' })).rejects.toThrow(/reservada al servidor/)
    await expect(externo.query(api.sgc.index.getDriveRecursoDefinitivoDescarga, args)).rejects.toThrow(/acceso/)
    expect(await userA.query(api.sgc.index.getDriveRecursoDefinitivoDescarga, args)).toMatchObject({ archivoId: null, storageUrl: expect.stringMatching(/^https?:/) })
    await s.mutation(api.sgc.index.retirarDriveRecurso, { recursoId, motivo: 'Histórico' })
    expect(await userA.query(api.sgc.index.getDriveRecursoDefinitivoDescarga, args)).toBeNull()
    expect(await s.query(api.sgc.index.getDriveRecursoDefinitivoDescarga, args)).toMatchObject({ storageUrl: expect.stringMatching(/^https?:/) })
  })

  test('el participante obtiene acceso al nuevo definitivo publicado del mismo tipo', async () => {
    const { t, rondaId, staff: s, admin: a, userA } = await preparar()
    const args = { rondaId, codigo: 'F-PSEA-01', nombre: 'Definitivo', tipo: 'pdf' as const }
    const subirDefinitivo = async (fileName: string) => ({
      archivoId: await subir(s, { rondaId, nombre: fileName, mimeType: 'application/pdf', tamano: 20 }),
      fileName, contentType: 'application/pdf', size: 20, tipo: 'pdf',
    })
    const anterior = await subirDefinitivo('A.pdf')
    const nuevo = await subirDefinitivo('B.pdf')
    const recursoId = await s.mutation(api.sgc.index.upsertDriveRecurso, { ...args, definitivo: anterior })
    await a.mutation(api.sgc.index.actualizarVisibilidadDriveRecurso, { recursoId, publicaParticipante: true })
    await s.mutation(api.sgc.index.upsertDriveRecurso, { ...args, recursoId, definitivo: nuevo })

    expect(await userA.query(api.sgc.index.listDriveRecursosParticipante, { rondaId })).toEqual([
      expect.objectContaining({ definitivo: { webUrl: `/api/archivos/${nuevo.archivoId}`, tipo: 'pdf' } }),
    ])
    const acceso = (archivoId: Id<'archivos'>) => userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId })
    expect(await acceso(anterior.archivoId)).toBeNull()
    expect(await acceso(nuevo.archivoId)).toMatchObject({ proveedor: 'drive', nombre: 'B.pdf' })
    expect(await t.run((ctx) => ctx.db.get(nuevo.archivoId))).toMatchObject({ entidadId: recursoId })
  })

  test('impide reutilizar una foto y conserva la referencia restante en registros antiguos', async () => {
    const { t, rondaId, staff: s } = await preparar()
    await s.mutation(api.sgc.index.inicializarRelacionInstrumentos, { rondaId })
    const relacion = await s.query(api.sgc.index.getRelacionInstrumentosRonda, { rondaId })
    const itemId = relacion!.items[0]._id
    const foto = { itemId, fileName: 'foto.jpg', contentType: 'image/jpeg', size: 20 }
    const archivoId = await subir(s, { rondaId, nombre: 'foto.jpg', mimeType: 'image/jpeg', tamano: 20 })
    const registrar = (tipoFoto: 'general' | 'placa_serial', id = archivoId) =>
      s.mutation(api.sgc.index.registrarFotoInstrumentoRonda, { ...foto, tipoFoto, archivoId: id })
    await registrar('general')
    await expect(registrar('placa_serial')).rejects.toMatchObject({
      data: { codigo: 409, mensaje: 'Cada tipo de foto requiere un archivo distinto.' },
    })
    await t.run((ctx) => ctx.db.patch(itemId, { fotoPlacaArchivoId: archivoId }))
    expect(await s.mutation(api.sgc.index.retirarFotoInstrumentoRonda, { itemId, tipoFoto: 'general' })).toBeNull()
    expect(await t.run((ctx) => ctx.db.get(archivoId))).toMatchObject({ estado: 'activo' })

    await t.run((ctx) => ctx.db.patch(itemId, { fotoGeneralArchivoId: archivoId }))
    const otro = await subir(s, { rondaId, nombre: 'otra.jpg', mimeType: 'image/jpeg', tamano: 20 })
    await registrar('general', otro)
    expect(await t.run((ctx) => ctx.db.get(archivoId))).toMatchObject({ estado: 'activo' })
    expect(await t.run((ctx) => ctx.db.get(itemId))).toMatchObject({ fotoGeneralArchivoId: otro, fotoPlacaArchivoId: archivoId })
    expect(await s.mutation(api.sgc.index.retirarFotoInstrumentoRonda, { itemId, tipoFoto: 'placa_serial' })).toBe(archivoId)
    expect(await t.run((ctx) => ctx.db.get(archivoId))).toMatchObject({ estado: 'retirado' })
  })

  test('B1 (c, d): definitivo propio del recurso sí se retira al reemplazarlo; reemplazar por el mismo archivo no lo retira', async () => {
    const { t, rondaId, staff: s } = await preparar()
    const def1 = await subir(s, { nombre: 'f20-v1.pdf', mimeType: 'application/pdf', tamano: 50, rondaId })
    const def2 = await subir(s, { nombre: 'f20-v2.pdf', mimeType: 'application/pdf', tamano: 60, rondaId })

    const recursoId = await s.mutation(api.sgc.index.upsertDriveRecurso, {
      rondaId, codigo: 'F-PSEA-20', nombre: 'F20', fase: null, tipo: 'documento', formatoRelacionado: 'F-PSEA-20', webUrl: null, templateUrl: null, notas: null,
      definitivo: { archivoId: def1, fileName: 'f20-v1.pdf', contentType: 'application/pdf', size: 50, tipo: 'pdf' },
    })
    expect(await t.run((ctx) => ctx.db.get(def1))).toMatchObject({ estado: 'activo', entidadTipo: 'sgcDriveRecursos', entidadId: recursoId })

    // B1 (d): volver a guardar con el mismo archivo (incluso cambiando `tipo`) NO lo retira.
    await s.mutation(api.sgc.index.upsertDriveRecurso, {
      recursoId, rondaId, codigo: 'F-PSEA-20', nombre: 'F20', fase: null, tipo: 'documento', formatoRelacionado: 'F-PSEA-20', webUrl: null, templateUrl: null, notas: null,
      definitivo: { archivoId: def1, fileName: 'f20-v1.pdf', contentType: 'application/pdf', size: 50, tipo: 'archivo' },
    })
    expect(await t.run((ctx) => ctx.db.get(def1))).toMatchObject({ estado: 'activo', entidadTipo: 'sgcDriveRecursos', entidadId: recursoId })

    await s.mutation(api.sgc.index.marcarDriveRecursoUsado, { recursoId, usado: true })
    expect(await t.run((ctx) => ctx.db.get(recursoId))).toMatchObject({ usadoEnRonda: true })

    // Reemplazar por otro archivo sí retira def1 (pertenece a sgcDriveRecursos).
    await s.mutation(api.sgc.index.upsertDriveRecurso, {
      recursoId, rondaId, codigo: 'F-PSEA-20', nombre: 'F20', fase: null, tipo: 'documento', formatoRelacionado: 'F-PSEA-20', webUrl: null, templateUrl: null, notas: null,
      definitivo: { archivoId: def2, fileName: 'f20-v2.pdf', contentType: 'application/pdf', size: 60, tipo: 'archivo' },
    })
    expect(await t.run((ctx) => ctx.db.get(def1))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })
    expect(await t.run((ctx) => ctx.db.get(def2))).toMatchObject({ estado: 'activo', entidadId: recursoId })

    expect(await t.run((ctx) => ctx.db.get(recursoId))).toMatchObject({ usadoEnRonda: false, estado: 'creado' })

    // Reemplazar definitivo por enlace externo también retira def2.
    await s.mutation(api.sgc.index.upsertDriveRecurso, {
      recursoId, rondaId, codigo: 'F-PSEA-20', nombre: 'F20', fase: null, tipo: 'documento', formatoRelacionado: 'F-PSEA-20', webUrl: null, templateUrl: null, notas: null,
      definitivo: { webUrl: 'https://docs.google.com/document/d/abc123456789/edit', driveFileId: 'abc123456789', tipo: 'gdoc' },
    })
    expect(await t.run((ctx) => ctx.db.get(def2))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })
  })

  test('B1 (a): cambiar el definitivo del recurso F-PSEA-19 por otro archivo y por URL NO retira el PDF firmado del acta', async () => {
    const { t, rondaId, staff: s } = await preparar()
    const recursoId = await s.mutation(api.sgc.index.upsertDriveRecurso, {
      rondaId, codigo: 'F-PSEA-19', nombre: 'Acta de inicio', fase: null, tipo: 'documento', formatoRelacionado: 'F-PSEA-19', webUrl: null, templateUrl: null, notas: null,
    })
    const { actaId } = await s.mutation(api.sgc.index.inicializarActaInicio, { rondaId })
    const pdfActa1 = await subir(s, { nombre: 'acta-firmada-1.pdf', mimeType: 'application/pdf', tamano: 200, rondaId })
    await s.mutation(api.sgc.index.registrarPdfFirmadoActaInicio, {
      actaId, archivoId: pdfActa1, fileName: 'acta-firmada-1.pdf', contentType: 'application/pdf', size: 200,
    })

    // Cambiar definitivo del recurso F-PSEA-19 por otro archivo propio del recurso: el PDF del acta sigue activo.
    const otroDef = await subir(s, { nombre: 'copia-manual.pdf', mimeType: 'application/pdf', tamano: 150, rondaId })
    await s.mutation(api.sgc.index.upsertDriveRecurso, {
      recursoId, rondaId, codigo: 'F-PSEA-19', nombre: 'Acta de inicio', fase: null, tipo: 'documento', formatoRelacionado: 'F-PSEA-19', webUrl: null, templateUrl: null, notas: null,
      definitivo: { archivoId: otroDef, fileName: 'copia-manual.pdf', contentType: 'application/pdf', size: 150, tipo: 'pdf' },
    })
    expect(await t.run((ctx) => ctx.db.get(pdfActa1))).toMatchObject({ estado: 'activo', entidadTipo: 'sgcActasInicio', entidadId: actaId })
    expect(await t.run((ctx) => ctx.db.get(otroDef))).toMatchObject({ estado: 'activo', entidadTipo: 'sgcDriveRecursos', entidadId: recursoId })

    // Registrar nuevo PDF firmado del acta sí retira `otroDef` (que era propio del recurso), pero conserva `pdfActa1`.
    const pdfActa2 = await subir(s, { nombre: 'acta-firmada-2.pdf', mimeType: 'application/pdf', tamano: 220, rondaId })
    await s.mutation(api.sgc.index.registrarPdfFirmadoActaInicio, {
      actaId, archivoId: pdfActa2, fileName: 'acta-firmada-2.pdf', contentType: 'application/pdf', size: 220,
    })
    expect(await t.run((ctx) => ctx.db.get(otroDef))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })
    expect(await t.run((ctx) => ctx.db.get(pdfActa1))).toMatchObject({ estado: 'activo' })
    expect(await t.run((ctx) => ctx.db.get(pdfActa2))).toMatchObject({ estado: 'activo', entidadTipo: 'sgcActasInicio', entidadId: actaId })

    // Cambiar definitivo del recurso F-PSEA-19 por una URL externa tampoco retira `pdfActa2`.
    await s.mutation(api.sgc.index.upsertDriveRecurso, {
      recursoId, rondaId, codigo: 'F-PSEA-19', nombre: 'Acta de inicio', fase: null, tipo: 'documento', formatoRelacionado: 'F-PSEA-19', webUrl: null, templateUrl: null, notas: null,
      definitivo: { webUrl: 'https://docs.google.com/document/d/externo123456/edit', driveFileId: 'externo123456', tipo: 'gdoc' },
    })
    expect(await t.run((ctx) => ctx.db.get(pdfActa2))).toMatchObject({ estado: 'activo', entidadTipo: 'sgcActasInicio', entidadId: actaId })
  })

  test('B1 (b): cambiar el definitivo del recurso F-PSEA-21 por otro archivo y por URL NO retira la exportación PDF de F-PSEA-21', async () => {
    const { t, rondaId, staff: s, admin: a } = await preparar()
    const recursoId = await s.mutation(api.sgc.index.upsertDriveRecurso, {
      rondaId, codigo: 'F-PSEA-21', nombre: 'F21', fase: null, tipo: 'documento', formatoRelacionado: 'F-PSEA-21', webUrl: null, templateUrl: null, notas: null,
    })
    const { relacionId } = await s.mutation(api.sgc.index.inicializarRelacionInstrumentos, { rondaId })
    const relActual = await s.query(api.sgc.index.getRelacionInstrumentosRonda, { rondaId })
    for (const [idx, it] of (relActual!.items as Array<{ _id: Id<'sgcInstrumentosRondaItems'>; tipo: 'analizador' | 'aire_cero' | 'calibrador_dinamico' | 'cilindro' | 'otro' }>).entries()) {
      await s.mutation(api.sgc.index.actualizarInstrumentoRonda, {
        itemId: it._id, tipo: it.tipo, codigoInterno: `C-${idx}`, marca: 'M', modelo: 'Mod', serialIdentificacion: `SER-${idx}`, observaciones: '',
      })
      const fGen = await subir(s, { nombre: `g-${idx}.jpg`, mimeType: 'image/jpeg', tamano: 20, rondaId })
      const fPla = await subir(s, { nombre: `p-${idx}.jpg`, mimeType: 'image/jpeg', tamano: 20, rondaId })
      await s.mutation(api.sgc.index.registrarFotoInstrumentoRonda, { itemId: it._id, tipoFoto: 'general', archivoId: fGen, fileName: `g-${idx}.jpg`, contentType: 'image/jpeg', size: 20 })
      await s.mutation(api.sgc.index.registrarFotoInstrumentoRonda, { itemId: it._id, tipoFoto: 'placa_serial', archivoId: fPla, fileName: `p-${idx}.jpg`, contentType: 'image/jpeg', size: 20 })
    }
    await s.mutation(api.sgc.index.enviarRelacionInstrumentosAValidacion, { relacionId, tecnicoNombre: 'Téc' })
    await a.mutation(api.sgc.index.validarRelacionInstrumentos, { relacionId, coordinadorNombre: 'Coord' })
    const rev = (await t.run((ctx) => ctx.db.get(relacionId)))!.revision

    const mimeXlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    const pdfExp = await subir(s, { nombre: 'f21-exp.pdf', mimeType: 'application/pdf', tamano: 100, rondaId })
    const xlsxExp = await subir(s, { nombre: 'f21-exp.xlsx', mimeType: mimeXlsx, tamano: 110, rondaId })
    await s.mutation(api.sgc.index.registrarExportacionesInstrumentos, {
      relacionId, revision: rev,
      pdf: { archivoId: pdfExp, fileName: 'f21-exp.pdf', contentType: 'application/pdf', size: 100 },
      xlsx: { archivoId: xlsxExp, fileName: 'f21-exp.xlsx', contentType: mimeXlsx, size: 110 },
    })

    // Cambiar definitivo del recurso F-PSEA-21 por otro archivo: la exportación PDF sigue activa.
    const otroDef = await subir(s, { nombre: 'f21-manual.pdf', mimeType: 'application/pdf', tamano: 90, rondaId })
    await s.mutation(api.sgc.index.upsertDriveRecurso, {
      recursoId, rondaId, codigo: 'F-PSEA-21', nombre: 'F21', fase: null, tipo: 'documento', formatoRelacionado: 'F-PSEA-21', webUrl: null, templateUrl: null, notas: null,
      definitivo: { archivoId: otroDef, fileName: 'f21-manual.pdf', contentType: 'application/pdf', size: 90, tipo: 'pdf' },
    })
    expect(await t.run((ctx) => ctx.db.get(pdfExp))).toMatchObject({ estado: 'activo', entidadTipo: 'sgcInstrumentosRonda', entidadId: relacionId })
    expect(await t.run((ctx) => ctx.db.get(otroDef))).toMatchObject({ estado: 'activo', entidadTipo: 'sgcDriveRecursos', entidadId: recursoId })

    // Re-exportar F-PSEA-21 copia el nuevo PDF al definitivo y retira `otroDef` (propio del recurso) y las exportaciones anteriores.
    const pdfExp2 = await subir(s, { nombre: 'f21-exp-2.pdf', mimeType: 'application/pdf', tamano: 105, rondaId })
    const xlsxExp2 = await subir(s, { nombre: 'f21-exp-2.xlsx', mimeType: mimeXlsx, tamano: 115, rondaId })
    await s.mutation(api.sgc.index.registrarExportacionesInstrumentos, {
      relacionId, revision: rev,
      pdf: { archivoId: pdfExp2, fileName: 'f21-exp-2.pdf', contentType: 'application/pdf', size: 105 },
      xlsx: { archivoId: xlsxExp2, fileName: 'f21-exp-2.xlsx', contentType: mimeXlsx, size: 115 },
    })
    expect(await t.run((ctx) => ctx.db.get(otroDef))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })
    expect(await t.run((ctx) => ctx.db.get(pdfExp))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })
    expect(await t.run((ctx) => ctx.db.get(pdfExp2))).toMatchObject({ estado: 'activo' })

    // Cambiar definitivo del recurso F-PSEA-21 por URL externa tampoco retira `pdfExp2`.
    await s.mutation(api.sgc.index.upsertDriveRecurso, {
      recursoId, rondaId, codigo: 'F-PSEA-21', nombre: 'F21', fase: null, tipo: 'documento', formatoRelacionado: 'F-PSEA-21', webUrl: null, templateUrl: null, notas: null,
      definitivo: { webUrl: 'https://docs.google.com/spreadsheets/d/hoja123456/edit', driveFileId: 'hoja123456', tipo: 'gsheet' },
    })
    expect(await t.run((ctx) => ctx.db.get(pdfExp2))).toMatchObject({ estado: 'activo', entidadTipo: 'sgcInstrumentosRonda', entidadId: relacionId })
  })

  test('F-PSEA-21: reemplazo/retiro de fotos, eliminación de instrumento y reemplazo/invalidación de exportaciones retiran archivos', async () => {
    const { t, rondaId, staff: s, admin: a, userA } = await preparar()
    // Crear recurso Drive F-PSEA-21 requerido por registrarExportacionesInstrumentos.
    await s.mutation(api.sgc.index.upsertDriveRecurso, {
      rondaId, codigo: 'F-PSEA-21', nombre: 'F21', fase: null, tipo: 'documento', formatoRelacionado: 'F-PSEA-21', webUrl: null, templateUrl: null, notas: null,
    })
    const { relacionId } = await s.mutation(api.sgc.index.inicializarRelacionInstrumentos, { rondaId })
    const rel = await s.query(api.sgc.index.getRelacionInstrumentosRonda, { rondaId })
    const item0 = rel!.items[0]

    // 1. Reemplazo de foto general retira la anterior.
    const foto1 = await subir(s, { nombre: 'g1.jpg', mimeType: 'image/jpeg', tamano: 40, rondaId })
    const foto2 = await subir(s, { nombre: 'g2.jpg', mimeType: 'image/jpeg', tamano: 45, rondaId })
    await s.mutation(api.sgc.index.registrarFotoInstrumentoRonda, { itemId: item0._id, tipoFoto: 'general', archivoId: foto1, fileName: 'g1.jpg', contentType: 'image/jpeg', size: 40 })
    await s.mutation(api.sgc.index.registrarFotoInstrumentoRonda, { itemId: item0._id, tipoFoto: 'general', archivoId: foto2, fileName: 'g2.jpg', contentType: 'image/jpeg', size: 45 })
    expect(await t.run((ctx) => ctx.db.get(foto1))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })
    expect(await t.run((ctx) => ctx.db.get(foto2))).toMatchObject({ estado: 'activo' })
    const descargarFoto = api.sgc.index.getFotoInstrumentoDescarga
    const fotoArgs = { itemId: item0._id, tipo: 'general' as const, servidor: SERVIDOR }
    await expect(s.query(descargarFoto, { ...fotoArgs, servidor: '' })).rejects.toThrow(/reservada al servidor/)
    await expect(userA.query(descargarFoto, fotoArgs)).rejects.toThrow(/Permisos/)
    expect(await s.query(descargarFoto, fotoArgs)).toMatchObject({ archivoId: foto2, storageUrl: null, mimeType: 'image/jpeg' })

    // 2. Retirar foto retira en la misma transacción y devuelve el archivoId.
    const retirado = await s.mutation(api.sgc.index.retirarFotoInstrumentoRonda, { itemId: item0._id, tipoFoto: 'general' })
    expect(retirado).toBe(foto2)
    expect(await t.run((ctx) => ctx.db.get(foto2))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })

    // 3. Eliminar instrumento retira ambas fotos.
    const { itemId: itemExtra } = await s.mutation(api.sgc.index.crearInstrumentoRonda, {
      relacionId, tipo: 'otro', codigoInterno: 'EQ-99', marca: 'M', modelo: 'X', serialIdentificacion: 'S1', observaciones: '',
    })
    const fg = await subir(s, { nombre: 'fg.jpg', mimeType: 'image/jpeg', tamano: 30, rondaId })
    const fp = await subir(s, { nombre: 'fp.jpg', mimeType: 'image/jpeg', tamano: 31, rondaId })
    await s.mutation(api.sgc.index.registrarFotoInstrumentoRonda, { itemId: itemExtra, tipoFoto: 'general', archivoId: fg, fileName: 'fg.jpg', contentType: 'image/jpeg', size: 30 })
    await s.mutation(api.sgc.index.registrarFotoInstrumentoRonda, { itemId: itemExtra, tipoFoto: 'placa_serial', archivoId: fp, fileName: 'fp.jpg', contentType: 'image/jpeg', size: 31 })
    await s.mutation(api.sgc.index.eliminarInstrumentoRonda, { itemId: itemExtra })
    expect(await t.run((ctx) => ctx.db.get(fg))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })
    expect(await t.run((ctx) => ctx.db.get(fp))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })

    // 4. Completar ítems para validar y exportar, luego re-exportar e invalidar.
    const relActual = await s.query(api.sgc.index.getRelacionInstrumentosRonda, { rondaId })
    for (const [idx, it] of (relActual!.items as Array<{ _id: Id<'sgcInstrumentosRondaItems'>; tipo: 'analizador' | 'aire_cero' | 'calibrador_dinamico' | 'cilindro' | 'otro' }>).entries()) {
      await s.mutation(api.sgc.index.actualizarInstrumentoRonda, {
        itemId: it._id, tipo: it.tipo, codigoInterno: `C-${idx}`, marca: 'M', modelo: 'Mod', serialIdentificacion: `SER-${idx}`, observaciones: '',
      })
      const fGen = await subir(s, { nombre: `g-${idx}.jpg`, mimeType: 'image/jpeg', tamano: 20, rondaId })
      const fPla = await subir(s, { nombre: `p-${idx}.jpg`, mimeType: 'image/jpeg', tamano: 20, rondaId })
      await s.mutation(api.sgc.index.registrarFotoInstrumentoRonda, { itemId: it._id, tipoFoto: 'general', archivoId: fGen, fileName: `g-${idx}.jpg`, contentType: 'image/jpeg', size: 20 })
      await s.mutation(api.sgc.index.registrarFotoInstrumentoRonda, { itemId: it._id, tipoFoto: 'placa_serial', archivoId: fPla, fileName: `p-${idx}.jpg`, contentType: 'image/jpeg', size: 20 })
    }
    await s.mutation(api.sgc.index.enviarRelacionInstrumentosAValidacion, { relacionId, tecnicoNombre: 'Téc' })
    await a.mutation(api.sgc.index.validarRelacionInstrumentos, { relacionId, coordinadorNombre: 'Coord' })
    const relVal = await t.run((ctx) => ctx.db.get(relacionId))
    const rev = relVal!.revision

    const mimeXlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    const pdf1 = await subir(s, { nombre: 'f21-1.pdf', mimeType: 'application/pdf', tamano: 100, rondaId })
    const xlsx1 = await subir(s, { nombre: 'f21-1.xlsx', mimeType: mimeXlsx, tamano: 110, rondaId })
    await s.mutation(api.sgc.index.registrarExportacionesInstrumentos, {
      relacionId, revision: rev,
      pdf: { archivoId: pdf1, fileName: 'f21-1.pdf', contentType: 'application/pdf', size: 100 },
      xlsx: { archivoId: xlsx1, fileName: 'f21-1.xlsx', contentType: mimeXlsx, size: 110 },
    })

    const descargarExportacion = api.sgc.index.getExportacionInstrumentosDescarga
    const exportacionArgs = { rondaId, tipo: 'pdf' as const, servidor: SERVIDOR }
    await expect(s.query(descargarExportacion, { ...exportacionArgs, servidor: '' })).rejects.toThrow(/reservada al servidor/)
    await expect(userA.query(descargarExportacion, exportacionArgs)).rejects.toThrow(/Permisos/)
    expect(await s.query(descargarExportacion, exportacionArgs)).toMatchObject({ archivoId: pdf1, storageUrl: null, mimeType: 'application/pdf' })

    // Re-exportar en la misma revisión retira pdf1 y xlsx1.
    const pdf2 = await subir(s, { nombre: 'f21-2.pdf', mimeType: 'application/pdf', tamano: 120, rondaId })
    const xlsx2 = await subir(s, { nombre: 'f21-2.xlsx', mimeType: mimeXlsx, tamano: 130, rondaId })
    await s.mutation(api.sgc.index.registrarExportacionesInstrumentos, {
      relacionId, revision: rev,
      pdf: { archivoId: pdf2, fileName: 'f21-2.pdf', contentType: 'application/pdf', size: 120 },
      xlsx: { archivoId: xlsx2, fileName: 'f21-2.xlsx', contentType: mimeXlsx, size: 130 },
    })
    expect(await t.run((ctx) => ctx.db.get(pdf1))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })
    expect(await t.run((ctx) => ctx.db.get(xlsx1))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })
    expect(await t.run((ctx) => ctx.db.get(pdf2))).toMatchObject({ estado: 'activo' })
    expect(await t.run((ctx) => ctx.db.get(xlsx2))).toMatchObject({ estado: 'activo' })

    // Editar un ítem invalida la relación y retira pdf2 y xlsx2.
    await s.mutation(api.sgc.index.actualizarInstrumentoRonda, {
      itemId: item0._id, tipo: item0.tipo, codigoInterno: 'C-0-edit', marca: 'M', modelo: 'Mod', serialIdentificacion: 'SER-0', observaciones: 'cambio',
    })
    expect(await t.run((ctx) => ctx.db.get(pdf2))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })
    expect(await t.run((ctx) => ctx.db.get(xlsx2))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })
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
  const acompanante = (archivoId?: Id<'archivos'>) => ({
    sortOrder: 1,
    nombreCompleto: 'Ana',
    documentoIdentidad: '1',
    rol: 'Técnica',
    ...(archivoId
      ? { seguridadSocialArlArchivoId: archivoId, seguridadSocialArlFileName: 'arl.pdf', seguridadSocialArlContentType: 'application/pdf', seguridadSocialArlSize: 10 }
      : {}),
  })

  test('propio: se guarda y se sirve por /api/archivos; ajeno: rechazado', async () => {
    const { t, rondaId, rpA, rpB, userA, userB, admin: a } = await preparar()
    const fichaA = await ficha(t, rpA)
    const fichaB = await ficha(t, rpB)
    const arlA = await subir(userA, { nombre: 'arl.pdf', mimeType: 'application/pdf', tamano: 10, rondaId, rondaParticipanteId: rpA, visibilidad: 'participante' })

    const errorArl = { data: { codigo: 404, mensaje: 'El PDF de seguridad social y ARL no está disponible.' } }
    await expect(userB.mutation(api.fichas.index.replaceAcompanantes, { fichaId: fichaB, items: [acompanante(arlA)] })).rejects.toMatchObject(errorArl)
    await expect(a.mutation(api.fichas.index.adminReplaceAcompanantes, { fichaId: fichaB, items: [acompanante(arlA)] })).rejects.toMatchObject(errorArl)

    await userA.mutation(api.fichas.index.replaceAcompanantes, { fichaId: fichaA, items: [acompanante(arlA)] })
    const leida = await userA.query(api.fichas.index.getFichaByRondaParticipante, { rondaParticipanteId: rpA })
    expect(leida?.acompanantes[0].seguridadSocialArlUrl).toBe(`/api/archivos/${arlA}`)
    expect(await userB.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: arlA })).toBeNull()
    expect(await a.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: arlA })).not.toBeNull()
    expect(await t.run((ctx) => ctx.db.get(arlA))).toMatchObject({ entidadTipo: 'fichasRegistro', entidadId: fichaA })
  })

  test('ARL toma metadatos de Drive y conserva el Storage heredado solo para su acompañante', async () => {
    const { t, rondaId, rpA, rpB, userA, userB } = await preparar()
    const fichaId = await ficha(t, rpA)
    const { storageId, acompananteId } = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(['%PDF-'], { type: 'application/pdf' }))
      const acompananteId = await ctx.db.insert('fichasAcompanantes', {
        fichaId, ...acompanante(), seguridadSocialArlStorageId: storageId, seguridadSocialArlFileName: 'original.pdf',
        seguridadSocialArlContentType: 'application/pdf', seguridadSocialArlSize: 5,
      })
      return { storageId, acompananteId }
    })
    const dto = await userA.query(api.fichas.index.getFichaByRondaParticipante, { rondaParticipanteId: rpA })
    expect(dto?.acompanantes[0].seguridadSocialArlUrl).toBe(`/api/fichas/${fichaId}/acompanantes/${acompananteId}/arl`)
    const args = { fichaId, acompananteId, servidor: SERVIDOR }
    await expect(userB.query(api.fichas.index.getAcompananteArlDescarga, args)).rejects.toThrow(/acceso/)
    await expect(userA.query(api.fichas.index.getAcompananteArlDescarga, { ...args, servidor: 'inválido' })).rejects.toThrow(/reservada al servidor/)
    expect(await userA.query(api.fichas.index.getAcompananteArlDescarga, args)).toMatchObject({ storageUrl: expect.stringMatching(/^https?:/) })
    const fichaAjena = await ficha(t, rpB)
    const acompAjeno = await t.run((ctx) => ctx.db.insert('fichasAcompanantes', {
      fichaId: fichaAjena, ...acompanante(), seguridadSocialArlStorageId: storageId,
    }))
    expect(await userA.query(api.fichas.index.getAcompananteArlDescarga, { ...args, acompananteId: acompAjeno })).toBeNull()

    await userA.mutation(api.fichas.index.replaceAcompanantes, {
      fichaId, items: [{
        ...acompanante(), seguridadSocialArlStorageId: storageId, seguridadSocialArlFileName: 'modificado.html',
        seguridadSocialArlContentType: 'text/html', seguridadSocialArlSize: 999,
      }],
    })
    const conservado = (await userA.query(api.fichas.index.getFichaByRondaParticipante, { rondaParticipanteId: rpA }))!.acompanantes[0]
    expect(conservado).toMatchObject({
      seguridadSocialArlFileName: 'original.pdf', seguridadSocialArlContentType: 'application/pdf', seguridadSocialArlSize: 5,
    })
    expect(await userA.query(api.fichas.index.getAcompananteArlDescarga, { ...args, acompananteId: conservado._id })).toMatchObject({
      nombre: 'original.pdf', mimeType: 'application/pdf', storageUrl: expect.stringMatching(/^https?:/),
    })

    const arl = await subir(userA, { nombre: 'real.pdf', mimeType: 'application/pdf', tamano: 30, rondaId, rondaParticipanteId: rpA, visibilidad: 'participante' })
    const item = { ...acompanante(arl), seguridadSocialArlStorageId: storageId, seguridadSocialArlContentType: 'image/png' }
    await expect(userA.mutation(api.fichas.index.replaceAcompanantes, {
      fichaId, items: [{ ...item, documentoIdentidad: 'otro' }],
    })).rejects.toThrow(/otro acompañante/)
    await userA.mutation(api.fichas.index.replaceAcompanantes, { fichaId, items: [item] })
    const guardada = await userA.query(api.fichas.index.getFichaByRondaParticipante, { rondaParticipanteId: rpA })
    expect(guardada?.acompanantes[0]).toMatchObject({
      seguridadSocialArlFileName: 'real.pdf', seguridadSocialArlContentType: 'application/pdf',
      seguridadSocialArlSize: 30, seguridadSocialArlUrl: `/api/archivos/${arl}`, seguridadSocialArlStorageId: storageId,
    })
  })

  test('H2 (punto 3): reemplazar o quitar ARL/acompañante retira el PDF y revoca su descarga (participante y admin)', async () => {
    const { t, rondaId, rpA, userA, admin: a } = await preparar()
    const fichaA = await ficha(t, rpA)
    const arl1 = await subir(userA, { nombre: 'arl1.pdf', mimeType: 'application/pdf', tamano: 10, rondaId, rondaParticipanteId: rpA, visibilidad: 'participante' })
    const arl2 = await subir(userA, { nombre: 'arl2.pdf', mimeType: 'application/pdf', tamano: 10, rondaId, rondaParticipanteId: rpA, visibilidad: 'participante' })

    // 1. Guardar arl1 y luego reemplazar por arl2.
    await userA.mutation(api.fichas.index.replaceAcompanantes, { fichaId: fichaA, items: [acompanante(arl1)] })
    await userA.mutation(api.fichas.index.replaceAcompanantes, { fichaId: fichaA, items: [acompanante(arl2)] })
    expect(await t.run((ctx) => ctx.db.get(arl1))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: arl1 })).toBeNull()
    expect(await t.run((ctx) => ctx.db.get(arl2))).toMatchObject({ estado: 'activo' })

    // 2. Quitar al acompañante desde adminReplaceAcompanantes retira arl2.
    await a.mutation(api.fichas.index.adminReplaceAcompanantes, { fichaId: fichaA, items: [] })
    expect(await t.run((ctx) => ctx.db.get(arl2))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: arl2 })).toBeNull()
  })

  test('M4: registrar una subida confirmada retirada por el cron (> 24 h) muestra un mensaje claro', async () => {
    const { t, rondaId, rpA, staff: s, userA } = await preparar()
    const { actaId } = await s.mutation(api.sgc.index.inicializarActaInicio, { rondaId })
    const fichaA = await ficha(t, rpA)

    const pdfCad = await subir(s, { nombre: 'tarde.pdf', mimeType: 'application/pdf', tamano: 100, rondaId })
    const arlCad = await subir(userA, { nombre: 'arl-tarde.pdf', mimeType: 'application/pdf', tamano: 10, rondaId, rondaParticipanteId: rpA, visibilidad: 'participante' })
    const confirmado = CORTE_HUERFANOS_MS + 60 * 60 * 1000
    await t.run(async (ctx) => {
      await ctx.db.patch(pdfCad, { confirmadoAt: confirmado })
      await ctx.db.patch(arlCad, { confirmadoAt: confirmado })
    })
    await t.mutation(internal.archivos.limpieza.retirarHuerfanosSinVincular, { ahora: confirmado + 25 * 60 * 60 * 1000 })

    await expect(
      s.mutation(api.sgc.index.registrarPdfFirmadoActaInicio, { actaId, archivoId: pdfCad, fileName: 'tarde.pdf', contentType: 'application/pdf', size: 100 }),
    ).rejects.toThrow('La subida caducó; vuelva a subir el archivo.')
    await expect(
      s.mutation(api.sgc.index.upsertDriveRecurso, {
        rondaId, codigo: 'F-PSEA-20', nombre: 'F20', fase: null, tipo: 'documento', formatoRelacionado: 'F-PSEA-20', webUrl: null, templateUrl: null, notas: null,
        definitivo: { archivoId: pdfCad, fileName: 'tarde.pdf', contentType: 'application/pdf', size: 100, tipo: 'pdf' },
      }),
    ).rejects.toThrow('La subida caducó; vuelva a subir el archivo.')
    await expect(
      userA.mutation(api.fichas.index.replaceAcompanantes, { fichaId: fichaA, items: [acompanante(arlCad)] }),
    ).rejects.toThrow('La subida caducó; vuelva a subir el archivo.')
  })
})

test('F-PSEA-19 comparte el Word sin formulario y el PDF firmado sustituye su acceso', async () => {
  const { t, admin, userA, externo, rondaId } = await preparar()
  await t.run(async (ctx) => {
    for (const hito of await ctx.db.query('sgcHitosRonda').collect()) await ctx.db.delete(hito._id)
  })
  async function archivo(tipo: 'docx' | 'pdf') {
    const contentType = tipo === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    const fileName = 'acta.' + tipo
    const archivoId = await subir(admin, { nombre: fileName, mimeType: contentType, tamano: 100, rondaId })
    return { rondaId, archivoId, tipo, fileName, contentType, size: 100 }
  }
  const word = await archivo('docx')
  const acceso = (cliente: Cliente, archivoId: Id<'archivos'>) => cliente.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId })
  const documentos = () => userA.query(api.sgc.index.listDriveRecursosParticipante, { rondaId })
  await admin.mutation(api.sgc.index.cargarActa, word)
  expect(await acceso(userA, word.archivoId)).toBeTruthy()
  expect(await acceso(externo, word.archivoId)).toBeNull()
  expect(await documentos()).toMatchObject([{ codigo: 'F-PSEA-19', definitivo: { webUrl: '/api/archivos/' + word.archivoId } }])
  const pdf = await archivo('pdf')
  await expect(admin.mutation(api.sgc.index.cargarActa, { ...pdf, size: 50 })).rejects.toThrow()
  expect(await acceso(userA, word.archivoId)).toBeTruthy()
  await admin.mutation(api.sgc.index.cargarActa, pdf)
  expect(await acceso(userA, word.archivoId)).toBeNull()
  expect(await acceso(userA, pdf.archivoId)).toBeTruthy()
  expect(await documentos()).toMatchObject([{ codigo: 'F-PSEA-19', definitivo: { webUrl: '/api/archivos/' + pdf.archivoId } }])
  await expect(admin.mutation(api.sgc.index.cargarActa, await archivo('docx'))).rejects.toThrow(/PDF firmado/)
})
