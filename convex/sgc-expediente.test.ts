// @vitest-environment edge-runtime

import { convexTest } from 'convex-test'
import { describe, expect, test } from 'vitest'
import { api } from './_generated/api'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
delete modules['./sgc-expediente.test.ts']

const adminIdentity = { subject: 'admin-sgc', email: 'admin@calaire.test', role: 'admin' }

async function seedRonda(t: ReturnType<typeof convexTest>) {
  return t.run((ctx) =>
    ctx.db.insert('rondas', { codigo: 'R-B1', nombre: 'Ronda B1', estado: 'activa', createdAt: Date.now() })
  )
}

describe('sincronizacion del expediente (B1.3)', () => {
  test('detecta carpetas y documentos faltantes y actualizar es idempotente', async () => {
    const t = convexTest(schema, modules)
    const rondaId = await seedRonda(t)
    const admin = t.withIdentity(adminIdentity)

    const vacio = await admin.query(api.sgc.index.getSincronizacionExpediente, { rondaId })
    expect(vacio.inicializado).toBe(false)
    expect(vacio.sincronizado).toBe(false)

    await admin.mutation(api.sgc.index.actualizarExpediente, { rondaId })
    const sincronizado = await admin.query(api.sgc.index.getSincronizacionExpediente, { rondaId })
    expect(sincronizado.sincronizado).toBe(true)

    // Simula un expediente antiguo: sin carpeta 02A ni F-PSEA-19/20/21.
    await t.run(async (ctx) => {
      const recursos = await ctx.db.query('sgcDriveRecursos').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).collect()
      for (const recurso of recursos) {
        if (['INICIO_RONDA', 'F-PSEA-19', 'F-PSEA-20', 'F-PSEA-21'].includes(recurso.codigo)) await ctx.db.delete(recurso._id)
      }
    })
    const antiguo = await admin.query(api.sgc.index.getSincronizacionExpediente, { rondaId })
    expect(antiguo.inicializado).toBe(true)
    expect(antiguo.sincronizado).toBe(false)
    expect(antiguo.carpetasFaltantes.map((c) => c.carpeta)).toEqual(['02A_inicio_ronda'])
    expect(antiguo.documentosFaltantes.map((d) => d.codigo).sort()).toEqual(['F-PSEA-19', 'F-PSEA-20', 'F-PSEA-21'])

    const reparado = await admin.mutation(api.sgc.index.actualizarExpediente, { rondaId })
    expect(reparado.creados).toBe(4)
    expect((await admin.query(api.sgc.index.getSincronizacionExpediente, { rondaId })).sincronizado).toBe(true)

    const otraVez = await admin.mutation(api.sgc.index.actualizarExpediente, { rondaId })
    expect(otraVez.creados).toBe(0)
    expect(otraVez.reparados).toBe(0)
  })

  test('avance: marcar "si aplica" y aprobaciones explicitas (B1.4)', async () => {
    const t = convexTest(schema, modules)
    const rondaId = await seedRonda(t)
    const admin = t.withIdentity(adminIdentity)
    await admin.mutation(api.sgc.index.actualizarExpediente, { rondaId })

    const inicial = await admin.query(api.sgc.index.getAvanceExpediente, { rondaId })
    expect(inicial.items.find((i) => i.codigo === 'F-PSEA-17')?.cuentaEnAvance).toBe(false)

    await expect(
      admin.mutation(api.sgc.index.marcarAplicaDocumento, { rondaId, codigo: 'F-PSEA-06', aplica: true })
    ).rejects.toThrow(/si aplica/)
    expect(await admin.mutation(api.sgc.index.marcarAplicaDocumento, { rondaId, codigo: 'f-psea-17', aplica: true })).toEqual({ cambiado: true })
    expect(await admin.mutation(api.sgc.index.marcarAplicaDocumento, { rondaId, codigo: 'F-PSEA-17', aplica: true })).toEqual({ cambiado: false })
    const activado = await admin.query(api.sgc.index.getAvanceExpediente, { rondaId })
    expect(activado.total).toBe(inicial.total + 1)

    await expect(admin.mutation(api.sgc.index.aprobarDocumentoExpediente, { rondaId, codigo: 'F-PSEA-05', aprobado: true }))
      .rejects.toThrow(/Faltan datos: contaminantes, participantes, fecha de INICIO_RONDA/)
    const hitoId = await t.run(async (ctx) => {
      await ctx.db.insert('rondaContaminantes', { rondaId, contaminante: 'CO', niveles: 1, replicas: 2 })
      await ctx.db.insert('rondaParticipantes', {
        rondaId, workosUserId: 'pendiente:lab', email: 'lab@test', invitadoAt: 1, participantProfile: 'member',
      })
      return ctx.db.insert('sgcHitosRonda', {
        rondaId, codigo: 'INICIO_RONDA', nombre: 'Inicio', fase: 'Inicio', fechaObjetivo: '2026-12-01',
        estado: 'pendiente', responsable: 'Calaire', visibleParticipante: true, bloqueaCierre: false,
        createdAt: 1, createdBy: 'seed', updatedAt: 1, updatedBy: 'seed',
      })
    })
    await admin.mutation(api.sgc.index.aprobarDocumentoExpediente, { rondaId, codigo: 'F-PSEA-05', aprobado: true })
    const revisado = await admin.query(api.sgc.index.getAvanceExpediente, { rondaId })
    expect(revisado.items.find((i) => i.codigo === 'F-PSEA-05')?.estado).toBe('completo')
    await t.run((ctx) => ctx.db.patch(hitoId, { fechaObjetivo: null }))
    const sinFecha = await admin.query(api.sgc.index.getAvanceExpediente, { rondaId })
    expect(sinFecha.items.find((i) => i.codigo === 'F-PSEA-05')).toMatchObject({
      estado: 'pendiente', subestado: 'faltan_datos', motivo: 'Faltan datos: fecha de INICIO_RONDA.',
    })
    expect(sinFecha.cierre.paraAprobar).toEqual(expect.arrayContaining([
      expect.objectContaining({ codigo: 'F-PSEA-05', motivo: 'Faltan datos: fecha de INICIO_RONDA.' }),
    ]))
    await expect(admin.mutation(api.sgc.index.aprobarDocumentoExpediente, { rondaId, codigo: 'F-PSEA-05', aprobado: false }))
      .resolves.toEqual({ aprobado: false })
    const { recursos } = await admin.query(api.sgc.index.getDriveTree, { rondaId })
    expect(recursos.find((r) => r.codigo === 'F-PSEA-05')?.aprobadoAt).toBeNull()

    await expect(
      admin.mutation(api.sgc.index.aprobarDocumentoExpediente, { rondaId, codigo: 'EVID-CIERRE', aprobado: true })
    ).rejects.toThrow(/bloqueante/)
    await expect(
      admin.mutation(api.sgc.index.aprobarDocumentoExpediente, { rondaId, codigo: 'F-PSEA-06', aprobado: true })
    ).rejects.toThrow(/no requiere/)
  })

  test('estado Drive de la ronda (B1.5)', async () => {
    const t = convexTest(schema, modules)
    const rondaId = await seedRonda(t)
    const admin = t.withIdentity(adminIdentity)
    expect((await admin.query(api.sgc.index.getEstadoDriveRonda, { rondaId })).expedienteInicializado).toBe(false)
    await admin.mutation(api.sgc.index.actualizarExpediente, { rondaId })
    const estado = await admin.query(api.sgc.index.getEstadoDriveRonda, { rondaId })
    expect(estado).toMatchObject({ expedienteInicializado: true, carpetaRondaCreada: false })
  })

  test('siguiente paso con pasos previos calculados (B1.6)', async () => {
    const t = convexTest(schema, modules)
    const rondaId = await seedRonda(t)
    const admin = t.withIdentity(adminIdentity)
    await t.run(async (ctx) => {
      await ctx.db.insert('rondaContaminantes', { rondaId, contaminante: 'CO', niveles: 1, replicas: 2 })
    })
    const sinPT = await admin.query(api.sgc.index.getSiguientePasoExpediente, { rondaId })
    expect(sinPT?.siguiente).toMatchObject({ tipo: 'previo', paso: { key: 'configuracion_pt' } })

    await t.run(async (ctx) => {
      await ctx.db.insert('rondaPtItems', { rondaId, contaminante: 'CO', runCode: 'R1', levelLabel: 'N1', sortOrder: 1, createdAt: Date.now() })
      await ctx.db.insert('rondaParticipantes', {
        rondaId, workosUserId: 'pendiente:lab', email: 'lab@test', invitadoAt: Date.now(),
        participantProfile: 'member', participantCode: 'LAB-01', replicateCode: 2,
      })
      await ctx.db.insert('sgcHitosRonda', {
        rondaId, codigo: 'INICIO_RONDA', nombre: 'Inicio', fase: 'Inicio', fechaObjetivo: '2026-12-01', fechaReal: null,
        estado: 'pendiente', responsable: 'Calaire', visibleParticipante: true, bloqueaCierre: false,
        formatoRelacionado: 'F-PSEA-19', notas: null, createdAt: Date.now(), createdBy: 'seed', updatedAt: Date.now(), updatedBy: 'seed',
      })
    })
    const sinExpediente = await admin.query(api.sgc.index.getSiguientePasoExpediente, { rondaId })
    expect(sinExpediente?.siguiente).toMatchObject({ tipo: 'previo', paso: { key: 'expediente' } })

    await admin.mutation(api.sgc.index.actualizarExpediente, { rondaId })
    const documento = await admin.query(api.sgc.index.getSiguientePasoExpediente, { rondaId })
    expect(documento?.siguiente).toMatchObject({ tipo: 'documento', documento: { codigo: 'F-PSEA-06' } })
    expect(documento?.pasosPrevios.every((p) => p.completo)).toBe(true)
    expect(documento?.pasosPrevios.at(-1)).toMatchObject({ nombre: 'Cupos registrados', motivo: 'Total de cupos registrados: 1.' })
    expect((await admin.query(api.sgc.index.getAvanceExpediente, { rondaId })).siguientePaso).toEqual(documento)
  })

  test('sin rol SGC no consulta la sincronizacion', async () => {
    const t = convexTest(schema, modules)
    const rondaId = await seedRonda(t)
    await expect(
      t.withIdentity({ subject: 'p', email: 'p@lab.test' }).query(api.sgc.index.getSincronizacionExpediente, { rondaId })
    ).rejects.toThrow()
  })
})

describe('EVID-ENVIO con el informe en Drive (regresión de la Ola F)', () => {
  test('una evaluación publicada con solo informeArchivoId completa EVID-ENVIO', async () => {
    const t = convexTest(schema, modules)
    const rondaId = await seedRonda(t)
    const admin = t.withIdentity(adminIdentity)
    await admin.mutation(api.sgc.index.actualizarExpediente, { rondaId })
    const estadoEnvio = async () =>
      (await admin.query(api.sgc.index.getAvanceExpediente, { rondaId })).items.find((item) => item.codigo === 'EVID-ENVIO')?.estado

    const evaluacionId = await t.run(async (ctx) => {
      const archivoId = await ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-informe', nombre: 'informe.pdf', mimeType: 'application/pdf', tamano: 10,
        rondaId, visibilidad: 'participante', estado: 'activo', subidoPor: 'admin', subidoAt: Date.now(),
      })
      return ctx.db.insert('ptEvaluaciones', {
        rondaId, estado: 'borrador_validado', informeStorageId: null, informeArchivoId: archivoId, updatedAt: Date.now(), updatedBy: 'admin',
      })
    })
    expect(await estadoEnvio()).toBe('pendiente')

    await t.run((ctx) => ctx.db.patch(evaluacionId, { estado: 'publicada' }))
    expect(await estadoEnvio()).toBe('completo')

    // Publicada pero sin ningún archivo: sigue pendiente.
    await t.run((ctx) => ctx.db.patch(evaluacionId, { informeArchivoId: null }))
    expect(await estadoEnvio()).toBe('pendiente')

    // El informe heredado de Convex Storage sigue contando.
    await t.run(async (ctx) => ctx.db.patch(evaluacionId, { informeStorageId: await ctx.storage.store(new Blob(['%PDF'])) }))
    expect(await estadoEnvio()).toBe('completo')
  })
})
