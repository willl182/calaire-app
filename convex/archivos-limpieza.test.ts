// @vitest-environment edge-runtime

import { convexTest } from 'convex-test'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { Id } from './_generated/dataModel'
import { api, internal } from './_generated/api'
import { CORTE_HUERFANOS_MS } from './archivos/limpieza'
import { ESPERA_BUSQUEDA_DRIVE_MS } from './archivos/vinculo'
import { limpiarCacheTokenDriveNode } from './_lib/driveNode'
import schema from './schema'

// F4 (punto 5) + H2 (puntos 4, 5, 6 y 7) + revisión I2, M1, M2, M4:
// limpieza de pendientes abandonadas, activos sin vincular con salvaguarda de dominio,
// papelera de Drive reintentable con espera de 30 min y descarte de agentes.

const SERVIDOR = process.env.ARCHIVOS_SERVER_SECRET!
const modules = import.meta.glob('./**/*.ts')
delete modules['./archivos-limpieza.test.ts']
const MINUTO = 60 * 1000
const HORA = 60 * MINUTO

const DRIVE_ENV = {
  GOOGLE_DRIVE_AUTH_MODE: 'oauth',
  GOOGLE_DRIVE_OAUTH_CLIENT_ID: 'cid',
  GOOGLE_DRIVE_OAUTH_CLIENT_SECRET: 'sec',
  GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN: 'ref',
  GOOGLE_DRIVE_ROOT_FOLDER_ID: 'raiz',
}

function stubDriveEnv() {
  for (const [k, v] of Object.entries(DRIVE_ENV)) vi.stubEnv(k, v)
}

afterEach(() => {
  limpiarCacheTokenDriveNode()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('marcarSubidasAbandonadas', () => {
  test('marca fallidas las pendientes de más de 24 h con papeleraPendiente; respeta recientes y activas', async () => {
    const t = convexTest(schema, modules)
    const ahora = Date.now()
    const ids = await t.run(async (ctx) => {
      const base = { proveedor: 'drive' as const, driveFileId: null, driveFolderId: 'c', storageId: null, nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 10, rondaId: null, entidadTipo: null, entidadId: null, visibilidad: 'interna' as const, rondaParticipanteId: null, subidoPor: 'staff' }
      return {
        vieja: await ctx.db.insert('archivos', { ...base, estado: 'pendiente', subidoAt: ahora - 25 * HORA, driveSesionUrl: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=v' }),
        reciente: await ctx.db.insert('archivos', { ...base, estado: 'pendiente', subidoAt: ahora - 23 * HORA }),
        activa: await ctx.db.insert('archivos', { ...base, estado: 'activo', subidoAt: ahora - 48 * HORA, driveFileId: 'drive-activo-0001' }),
      }
    })
    expect(await t.mutation(internal.archivos.limpieza.marcarSubidasAbandonadas, { ahora })).toEqual({ marcadas: 1 })
    const filas = await t.run(async (ctx) => ({ vieja: await ctx.db.get(ids.vieja), reciente: await ctx.db.get(ids.reciente), activa: await ctx.db.get(ids.activa) }))
    expect(filas.vieja).toMatchObject({
      estado: 'fallido',
      driveSesionUrl: null,
      retiradoPor: 'sistema:subida-abandonada',
      papeleraPendiente: true,
      papeleraIntentos: 0,
    })
    expect(filas.reciente?.estado).toBe('pendiente')
    expect(filas.activa?.estado).toBe('activo')
    // Idempotente.
    expect(await t.mutation(internal.archivos.limpieza.marcarSubidasAbandonadas, { ahora })).toEqual({ marcadas: 0 })
    // Una subida fallida ya no acepta trozos ni se puede confirmar.
    const staff = t.withIdentity({ subject: 'staff', role: 'staff' })
    expect(await staff.query(api.archivos.index.sesionSubida, { servidor: SERVIDOR, archivoId: ids.vieja })).toBeNull()
    await expect(staff.mutation(api.archivos.index.confirmarArchivo, { servidor: SERVIDOR, archivoId: ids.vieja, driveFileId: 'drive-tarde-0001', tamano: 10 })).rejects.toThrow(/pendiente/)
  })

  test('procesa por lotes de 200 y reprograma el resto', async () => {
    vi.useFakeTimers()
    const t = convexTest(schema, modules)
    const ahora = Date.now()
    await t.run(async (ctx) => {
      for (let i = 0; i < 205; i += 1) {
        await ctx.db.insert('archivos', { proveedor: 'drive', driveFileId: null, driveFolderId: 'c', storageId: null, nombre: `${i}.pdf`, mimeType: 'application/pdf', tamano: 1, rondaId: null, entidadTipo: null, entidadId: null, visibilidad: 'interna', rondaParticipanteId: null, estado: 'pendiente', subidoPor: 's', subidoAt: ahora - 30 * HORA - i })
      }
    })
    expect(await t.mutation(internal.archivos.limpieza.marcarSubidasAbandonadas, { ahora })).toEqual({ marcadas: 200 })
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    const pendientes = await t.run((ctx) => ctx.db.query('archivos').withIndex('by_estado_and_subidoAt', (q) => q.eq('estado', 'pendiente')).collect())
    expect(pendientes).toHaveLength(0)
  })
})

describe('H2 punto 5 + I2: retirarHuerfanosSinVincular', () => {
  test('retira activos de Drive sin entidadId (> 24 h desde el corte); respeta vinculados, recientes y heredados de convex', async () => {
    vi.useFakeTimers()
    const t = convexTest(schema, modules)
    const ahora = CORTE_HUERFANOS_MS + 72 * HORA
    const base = {
      driveFolderId: 'c',
      storageId: null,
      nombre: 'doc.pdf',
      mimeType: 'application/pdf',
      tamano: 100,
      rondaId: null,
      entidadTipo: null,
      visibilidad: 'interna' as const,
      rondaParticipanteId: null,
      estado: 'activo' as const,
      subidoPor: 'staff',
      subidoAt: ahora - 30 * HORA,
    }
    const ids = await t.run(async (ctx) => ({
      huerfanoNulo: await ctx.db.insert('archivos', { ...base, proveedor: 'drive', driveFileId: 'drive-h1', entidadId: null, confirmadoAt: ahora - 25 * HORA }),
      huerfanoOmitido: await ctx.db.insert('archivos', { ...base, proveedor: 'drive', driveFileId: 'drive-h2', confirmadoAt: ahora - 26 * HORA }),
      reciente: await ctx.db.insert('archivos', { ...base, proveedor: 'drive', driveFileId: 'drive-rec', entidadId: null, confirmadoAt: ahora - 23 * HORA }),
      vinculado: await ctx.db.insert('archivos', { ...base, proveedor: 'drive', driveFileId: 'drive-vinc', entidadTipo: 'sgcCasos', entidadId: 'caso-1', confirmadoAt: ahora - 48 * HORA }),
      heredadoConvex: await ctx.db.insert('archivos', { ...base, proveedor: 'convex', driveFileId: null, entidadId: null, confirmadoAt: ahora - 48 * HORA }),
    }))

    expect(await t.mutation(internal.archivos.limpieza.retirarHuerfanosSinVincular, { ahora })).toMatchObject({
      dryRun: false,
      soloConfirmadosDesde: CORTE_HUERFANOS_MS,
      retirados: 1,
      porRetirar: 1,
      reparados: 0,
      referenciadoSinVincular: 0,
      omitidosPorVerificacion: 0,
    })
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    const filas = await t.run(async (ctx) => ({
      h1: await ctx.db.get(ids.huerfanoNulo),
      h2: await ctx.db.get(ids.huerfanoOmitido),
      rec: await ctx.db.get(ids.reciente),
      vinc: await ctx.db.get(ids.vinculado),
      conv: await ctx.db.get(ids.heredadoConvex),
    }))
    expect(filas.h1).toMatchObject({ estado: 'retirado', retiradoPor: 'sistema:huerfano-sin-vincular', papeleraPendiente: true, papeleraIntentos: 0 })
    expect(filas.h2).toMatchObject({ estado: 'retirado', retiradoPor: 'sistema:huerfano-sin-vincular', papeleraPendiente: true, papeleraIntentos: 0 })
    expect(filas.rec?.estado).toBe('activo')
    expect(filas.vinc?.estado).toBe('activo')
    expect(filas.conv?.estado).toBe('activo')
    // Idempotente.
    expect(await t.mutation(internal.archivos.limpieza.retirarHuerfanosSinVincular, { ahora })).toMatchObject({ retirados: 0 })
  })

  test('procesa por lotes de 200 y reprograma el resto', async () => {
    vi.useFakeTimers()
    const t = convexTest(schema, modules)
    const ahora = CORTE_HUERFANOS_MS + 72 * HORA
    await t.run(async (ctx) => {
      for (let i = 0; i < 205; i += 1) {
        await ctx.db.insert('archivos', {
          proveedor: 'drive', driveFileId: `drive-h-${i}`, driveFolderId: 'c', storageId: null, nombre: `${i}.pdf`, mimeType: 'application/pdf', tamano: 10,
          rondaId: null, entidadTipo: null, entidadId: null, visibilidad: 'interna', rondaParticipanteId: null, estado: 'activo', subidoPor: 's', subidoAt: ahora - 30 * HORA, confirmadoAt: ahora - 25 * HORA - i,
        })
      }
    })
    expect(await t.mutation(internal.archivos.limpieza.retirarHuerfanosSinVincular, { ahora })).toMatchObject({ retirados: 200 })
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    const activos = await t.run((ctx) => ctx.db.query('archivos').withIndex('by_estado_and_subidoAt', (q) => q.eq('estado', 'activo')).collect())
    expect(activos).toHaveLength(0)
  })

  test.each([false, true])('avanza sobre 200 referencias conservadas con la misma fecha (entidadId omitido: %s)', async (omitido) => {
    vi.useFakeTimers()
    const t = convexTest(schema, modules)
    const ahora = CORTE_HUERFANOS_MS + 72 * HORA
    const { huerfano, primero } = await t.run(async (ctx) => {
      const rondaId = await ctx.db.insert('rondas', { codigo: 'R-L', nombre: 'R-L', estado: 'activa', createdAt: 0 })
      const base = {
        proveedor: 'drive' as const, driveFileId: 'drive-limpieza', nombre: 'prueba.pdf',
        mimeType: 'application/pdf', tamano: 10, visibilidad: 'interna' as const,
        estado: 'activo' as const, subidoPor: 's', subidoAt: ahora - 30 * HORA,
        confirmadoAt: ahora - 25 * HORA, rondaId, ...(omitido ? {} : { entidadId: null }),
      }
      let primero: Id<'archivos'> | undefined
      for (let i = 0; i < 200; i += 1) {
        const archivoId = await ctx.db.insert('archivos', { ...base, entidadTipo: 'sgcCasos' })
        primero ??= archivoId
        await ctx.db.insert('sgcActasInicio', {
          rondaId, fecha: '2026-11-26', lugar: 'Lab', textoInicio: 'Inicio', estado: 'pdf_firmado_cargado',
          pdfArchivoId: archivoId, publicaParticipante: false, createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's',
        })
      }
      return { huerfano: await ctx.db.insert('archivos', base), primero: primero! }
    })
    const fn = internal.archivos.limpieza.retirarHuerfanosSinVincular
    let pagina = await t.mutation(fn, { ahora, dryRun: true })
    if (omitido) {
      expect(pagina.revisados).toBe(0)
      pagina = await t.mutation(fn, pagina.continuacion!)
    }
    expect(pagina).toMatchObject({ revisados: 200, referenciadoSinVincular: 200, candidatos: [] })
    const ultima = await t.mutation(fn, pagina.continuacion!)
    expect(ultima.candidatos).toEqual([expect.objectContaining({ archivoId: huerfano })])
    expect(await t.run((ctx) => ctx.db.get(huerfano))).toMatchObject({ estado: 'activo' })
    await t.mutation(fn, { ahora })
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await t.run((ctx) => ctx.db.get(huerfano))).toMatchObject({ estado: 'retirado' })
    expect(await t.run((ctx) => ctx.db.get(primero))).toMatchObject({ estado: 'activo' })
  }, 30_000)

  test('I2 (1): nunca retira un archivo referenciado por dominio; repara dueños inequívocos y cuenta ambiguos como referenciadoSinVincular', async () => {
    const t = convexTest(schema, modules)
    const ahora = CORTE_HUERFANOS_MS + 72 * HORA
    const confirmado = ahora - 30 * HORA
    const base = {
      proveedor: 'drive' as const, driveFolderId: 'c', storageId: null, mimeType: 'application/pdf', tamano: 100,
      rondaId: null, entidadTipo: null, entidadId: null, visibilidad: 'interna' as const, rondaParticipanteId: null,
      estado: 'activo' as const, subidoPor: 'staff', subidoAt: confirmado - HORA, confirmadoAt: confirmado,
    }

    const ids = await t.run(async (ctx) => {
      const rondaId = await ctx.db.insert('rondas', { codigo: 'R-I2', nombre: 'Ronda I2', estado: 'activa', createdAt: 0 })
      const serieId = await ctx.db.insert('sgcEvidenciaSeries', {
        rondaId, formato: 'F-PSEA-08', seccion: null, nombre: 'F08', requerida: true, publicaParticipante: false, createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's',
      })
      const rpId = await ctx.db.insert('rondaParticipantes', {
        rondaId, workosUserId: 'u-arl', email: 'arl@lab.test', invitadoAt: 0, participantProfile: 'member',
      })
      const fichaId = await ctx.db.insert('fichasRegistro', {
        rondaParticipanteId: rpId, estacionamiento: false, decDatosCorrectos: false, decAceptaCondiciones: false, decCompromisos: false, decFirmaAutorizada: false, estado: 'borrador', createdAt: 0, updatedAt: 0,
      })

      // 1. Referenciado inequívocamente por sgcEvidenciaVersiones.archivoId.
      const refEvidencia = await ctx.db.insert('archivos', { ...base, nombre: 'ev.pdf', driveFileId: 'd-ev', rondaId })
      const evVersionId = await ctx.db.insert('sgcEvidenciaVersiones', {
        serieId, rondaId, archivoId: refEvidencia, version: 1, estado: 'vigente', fileName: 'ev.pdf', contentType: 'application/pdf', size: 100, createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's',
      })

      // 2. Referenciado inequívocamente por objeto anidado sgcDriveRecursos.definitivo.archivoId
      //    (conviviendo con recursos con definitivo: null y definitivo: { webUrl }).
      const refDefinitivo = await ctx.db.insert('archivos', { ...base, nombre: 'def.pdf', driveFileId: 'd-def', rondaId })
      await ctx.db.insert('sgcDriveRecursos', {
        rondaId, proveedor: 'google_drive', tipo: 'documento', codigo: 'F-NULL', nombre: 'Nulo', definitivo: null, estado: 'pendiente', createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's',
      })
      await ctx.db.insert('sgcDriveRecursos', {
        rondaId, proveedor: 'google_drive', tipo: 'documento', codigo: 'F-URL', nombre: 'Url', definitivo: { webUrl: 'https://docs.google.com/document/d/x/edit' }, estado: 'diligenciado', createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's',
      })
      const recursoDefId = await ctx.db.insert('sgcDriveRecursos', {
        rondaId, proveedor: 'google_drive', tipo: 'documento', codigo: 'F-DEF', nombre: 'Def', definitivo: { archivoId: refDefinitivo, fileName: 'def.pdf', contentType: 'application/pdf', size: 100, tipo: 'pdf' }, estado: 'diligenciado', createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's',
      })

      // 3. Referenciado por fichasAcompanantes.seguridadSocialArlArchivoId → dueño fichasRegistro.
      const refArl = await ctx.db.insert('archivos', { ...base, nombre: 'arl.pdf', driveFileId: 'd-arl', rondaId, rondaParticipanteId: rpId, visibilidad: 'participante' })
      await ctx.db.insert('fichasAcompanantes', {
        fichaId, sortOrder: 1, nombreCompleto: 'Ana', documentoIdentidad: '123', rol: 'Técnica', seguridadSocialArlArchivoId: refArl,
      })

      // 4. Referenciado ambiguamente por DOS tablas (sgcActasInicio.pdfArchivoId y sgcDriveRecursos.definitivo.archivoId).
      const refAmbiguo = await ctx.db.insert('archivos', { ...base, nombre: 'acta.pdf', driveFileId: 'd-amb', rondaId })
      await ctx.db.insert('sgcActasInicio', {
        rondaId, fecha: '2026-08-01', lugar: 'Lab', textoInicio: 'Inicio', estado: 'pdf_firmado_cargado', pdfArchivoId: refAmbiguo, publicaParticipante: false, createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's',
      })
      await ctx.db.insert('sgcDriveRecursos', {
        rondaId, proveedor: 'google_drive', tipo: 'documento', codigo: 'F-PSEA-19', nombre: 'Acta', definitivo: { archivoId: refAmbiguo, fileName: 'acta.pdf', contentType: 'application/pdf', size: 100, tipo: 'pdf' }, estado: 'diligenciado', createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's',
      })

      const refCsv = await ctx.db.insert('archivos', {
        ...base, nombre: 'puntajes.csv', mimeType: 'text/csv', driveFileId: 'd-csv', rondaId,
      })
      const evaluacionId = await ctx.db.insert('ptEvaluaciones', {
        rondaId, estado: 'publicada', csvArchivoId: refCsv, updatedAt: 0, updatedBy: 's',
      })

      // 5. Verdadero huérfano (ningún dominio lo apunta).
      const huerfano = await ctx.db.insert('archivos', { ...base, nombre: 'libre.pdf', driveFileId: 'd-libre' })

      return { refEvidencia, evVersionId, refDefinitivo, recursoDefId, refArl, fichaId, refAmbiguo, refCsv, evaluacionId, huerfano }
    })

    const res = await t.mutation(internal.archivos.limpieza.retirarHuerfanosSinVincular, { ahora })
    expect(await t.run((ctx) => ctx.db.get(ids.refCsv))).toMatchObject({
      estado: 'activo', entidadTipo: 'ptEvaluaciones', entidadId: ids.evaluacionId,
    })
    expect(res).toMatchObject({
      dryRun: false,
      retirados: 1,
      porRetirar: 1,
      reparados: 4,
      porReparar: 4,
      referenciadoSinVincular: 1,
      omitidosPorVerificacion: 0,
    })

    expect(await t.run((ctx) => ctx.db.get(ids.refEvidencia))).toMatchObject({
      estado: 'activo',
      entidadTipo: 'sgcEvidenciaVersiones',
      entidadId: ids.evVersionId,
    })
    expect(await t.run((ctx) => ctx.db.get(ids.refDefinitivo))).toMatchObject({
      estado: 'activo',
      entidadTipo: 'sgcDriveRecursos',
      entidadId: ids.recursoDefId,
    })
    expect(await t.run((ctx) => ctx.db.get(ids.refArl))).toMatchObject({
      estado: 'activo',
      entidadTipo: 'fichasRegistro',
      entidadId: ids.fichaId,
    })
    // El ambiguo sigue activo y sin tocar, nunca retirado.
    expect(await t.run((ctx) => ctx.db.get(ids.refAmbiguo))).toMatchObject({
      estado: 'activo',
      entidadId: null,
    })
    // Solo el huérfano verdadero fue retirado.
    expect(await t.run((ctx) => ctx.db.get(ids.huerfano))).toMatchObject({
      estado: 'retirado',
      papeleraPendiente: true,
    })
  })

  test('I2 (2): dryRun devuelve candidatos y contadores sin escribir; corte soloConfirmadosDesde excluye anteriores en modo real pero los muestra en dryRun', async () => {
    const t = convexTest(schema, modules)
    const ahora = CORTE_HUERFANOS_MS + 72 * HORA
    const base = {
      proveedor: 'drive' as const, driveFolderId: 'c', storageId: null, mimeType: 'application/pdf', tamano: 50,
      rondaId: null, entidadId: null, visibilidad: 'interna' as const, rondaParticipanteId: null,
      estado: 'activo' as const, subidoPor: 'staff', subidoAt: CORTE_HUERFANOS_MS - 48 * HORA,
    }
    const anteriorConfirmado = CORTE_HUERFANOS_MS - 2 * HORA
    const posteriorConfirmado = CORTE_HUERFANOS_MS + 2 * HORA

    const ids = await t.run(async (ctx) => ({
      anterior: await ctx.db.insert('archivos', { ...base, nombre: 'viejo.pdf', driveFileId: 'd-viejo', entidadTipo: 'sgcCasos', confirmadoAt: anteriorConfirmado }),
      posterior: await ctx.db.insert('archivos', { ...base, nombre: 'nuevo.pdf', driveFileId: 'd-nuevo', entidadTipo: null, confirmadoAt: posteriorConfirmado }),
    }))

    // 1. dryRun por defecto (soloConfirmadosDesde = 0) muestra AMBOS sin escribir nada.
    const seco = await t.mutation(internal.archivos.limpieza.retirarHuerfanosSinVincular, { ahora, dryRun: true })
    expect(seco).toMatchObject({
      dryRun: true,
      soloConfirmadosDesde: 0,
      retirados: 0,
      porRetirar: 2,
      reparados: 0,
      referenciadoSinVincular: 0,
    })
    expect(seco.candidatos).toEqual([
      { archivoId: ids.anterior, nombre: 'viejo.pdf', entidadTipo: 'sgcCasos', confirmadoAt: anteriorConfirmado, anteriorAlCorte: true },
      { archivoId: ids.posterior, nombre: 'nuevo.pdf', entidadTipo: null, confirmadoAt: posteriorConfirmado, anteriorAlCorte: false },
    ])
    // Ninguno fue modificado por dryRun.
    expect(await t.run((ctx) => ctx.db.get(ids.anterior))).toMatchObject({ estado: 'activo' })
    expect(await t.run((ctx) => ctx.db.get(ids.posterior))).toMatchObject({ estado: 'activo' })

    // 2. Ejecución real (corte por defecto CORTE_HUERFANOS_MS): solo retira el posterior al corte.
    const real = await t.mutation(internal.archivos.limpieza.retirarHuerfanosSinVincular, { ahora })
    expect(real).toMatchObject({
      dryRun: false,
      soloConfirmadosDesde: CORTE_HUERFANOS_MS,
      retirados: 1,
      porRetirar: 1,
    })
    expect(await t.run((ctx) => ctx.db.get(ids.anterior))).toMatchObject({ estado: 'activo' })
    expect(await t.run((ctx) => ctx.db.get(ids.posterior))).toMatchObject({ estado: 'retirado', papeleraPendiente: true })
  })
})

describe('H2 puntos 4 y 6 + M1 + M2: procesarPapeleraPendiente, espera 30 min y agotados', () => {
  test('sin credenciales de Drive en Convex: no hace nada y conserva pendientes sin fallar', async () => {
    vi.stubEnv('GOOGLE_DRIVE_ROOT_FOLDER_ID', '')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const t = convexTest(schema, modules)
    const id = await t.run((ctx) =>
      ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-pend-1', driveFolderId: 'c', storageId: null, nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 10,
        rondaId: null, entidadTipo: null, entidadId: null, visibilidad: 'interna', rondaParticipanteId: null, estado: 'retirado', subidoPor: 's', subidoAt: 0,
        papeleraPendiente: true, papeleraIntentos: 0, papeleraError: null,
      }),
    )
    expect(await t.action(internal.archivos.papelera.procesarPapeleraPendiente, {})).toEqual({ procesados: 0, fallidos: 0 })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ papeleraPendiente: true, papeleraIntentos: 0 })
  })

  test('M1: no busca por calaireArchivoId antes de 30 min desde retiradoAt; tras 30 min busca y completa', async () => {
    stubDriveEnv()
    const t = convexTest(schema, modules)
    const retiradoAt = 1_700_000_000_000
    const id = await t.run((ctx) =>
      ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: null, driveFolderId: 'c', storageId: null, nombre: 'en-vuelo.pdf', mimeType: 'application/pdf', tamano: 10,
        rondaId: null, entidadTipo: null, entidadId: null, visibilidad: 'interna', rondaParticipanteId: null, estado: 'fallido', subidoPor: 's', subidoAt: retiradoAt - 24 * HORA,
        retiradoAt, papeleraPendiente: true, papeleraIntentos: 0, papeleraError: null,
      }),
    )

    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'at', expires_in: 3600 })
      if (u.includes('/drive/v3/files?')) return Response.json({ files: [{ id: 'drive-tardio-1' }] })
      if (init?.method === 'PATCH') return Response.json({ id: 'drive-tardio-1' })
      return new Response('unexpected', { status: 400 })
    })
    vi.stubGlobal('fetch', fetchMock)

    // A los 29 minutos: se deja pendiente sin llamar a Drive ni incrementar intentos.
    expect(await t.action(internal.archivos.papelera.procesarPapeleraPendiente, { ahora: retiradoAt + ESPERA_BUSQUEDA_DRIVE_MS - MINUTO })).toEqual({
      procesados: 0,
      fallidos: 0,
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ papeleraPendiente: true, papeleraIntentos: 0 })

    // A los 30 minutos exactos: busca, mueve a papelera y marca completada.
    const ahora30 = retiradoAt + ESPERA_BUSQUEDA_DRIVE_MS
    expect(await t.action(internal.archivos.papelera.procesarPapeleraPendiente, { ahora: ahora30 })).toEqual({
      procesados: 1,
      fallidos: 0,
    })
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({
      papeleraPendiente: false,
      papeleraAt: ahora30,
      driveFileId: 'drive-tardio-1',
    })
  })

  test('procesa retirados (200 y 404), busca fallidos (> 30 min) por calaireArchivoId, registra errores con tope, loguea agotados y permite reiniciar (M2)', async () => {
    stubDriveEnv()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const t = convexTest(schema, modules)
    const ahora = 1_700_000_000_000
    const retiradoHace1h = ahora - HORA
    const base = {
      proveedor: 'drive' as const, driveFolderId: 'c', storageId: null, nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 10,
      rondaId: null, entidadTipo: null, entidadId: null, visibilidad: 'interna' as const, rondaParticipanteId: null, subidoPor: 's', subidoAt: 0,
      retiradoAt: retiradoHace1h,
    }
    const ids = await t.run(async (ctx) => ({
      retiradoOk: await ctx.db.insert('archivos', { ...base, estado: 'retirado', driveFileId: 'drive-ok-1', papeleraPendiente: true, papeleraIntentos: 0, papeleraError: null }),
      retirado404: await ctx.db.insert('archivos', { ...base, estado: 'retirado', driveFileId: 'drive-404-1', papeleraPendiente: true, papeleraIntentos: 0, papeleraError: null }),
      retirado500: await ctx.db.insert('archivos', { ...base, estado: 'retirado', driveFileId: 'drive-500-1', papeleraPendiente: true, papeleraIntentos: 9, papeleraError: null }),
      fallidoConBinario: await ctx.db.insert('archivos', { ...base, estado: 'fallido', driveFileId: null, papeleraPendiente: true, papeleraIntentos: 0, papeleraError: null }),
      fallidoSinBinario: await ctx.db.insert('archivos', { ...base, estado: 'fallido', driveFileId: null, papeleraPendiente: true, papeleraIntentos: 0, papeleraError: null }),
      activoAnomalo: await ctx.db.insert('archivos', { ...base, estado: 'activo', driveFileId: 'drive-activo-NO-TOCAR', papeleraPendiente: true, papeleraIntentos: 0, papeleraError: null }),
    }))

    let fallar500 = true
    const parcheados: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'at', expires_in: 3600 })
      if (init?.method === 'PATCH') {
        const match = u.match(/\/files\/([^?]+)/)
        const fid = match?.[1] ?? ''
        parcheados.push(fid)
        if (fid === 'drive-404-1') return new Response('not found', { status: 404 })
        if (fid === 'drive-500-1' && fallar500) return new Response('boom', { status: 500 })
        return Response.json({ id: fid })
      }
      if (u.includes('/drive/v3/files?')) {
        const q = new URL(u).searchParams.get('q') ?? ''
        if (q.includes(`value='${ids.fallidoConBinario}'`)) return Response.json({ files: [{ id: 'drive-perdido-1' }] })
        return Response.json({ files: [] })
      }
      return new Response('unexpected', { status: 400 })
    }))

    const r = await t.action(internal.archivos.papelera.procesarPapeleraPendiente, { ahora })
    expect(r).toEqual({ procesados: 3, fallidos: 1 })
    expect(parcheados).toContain('drive-ok-1')
    expect(parcheados).toContain('drive-404-1')
    expect(parcheados).toContain('drive-perdido-1')
    expect(parcheados).not.toContain('drive-activo-NO-TOCAR')

    // M2: al llegar a MAX_INTENTOS_PAPELERA (10) se emite console.error claro.
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('agotó los intentos'),
      expect.objectContaining({ archivoId: ids.retirado500, intentos: 10 }),
    )

    const estadoFinal = await t.run(async (ctx) => ({
      ok: await ctx.db.get(ids.retiradoOk),
      noEncontrado: await ctx.db.get(ids.retirado404),
      fallo: await ctx.db.get(ids.retirado500),
      conBinario: await ctx.db.get(ids.fallidoConBinario),
      sinBinario: await ctx.db.get(ids.fallidoSinBinario),
      activo: await ctx.db.get(ids.activoAnomalo),
    }))
    expect(estadoFinal.ok).toMatchObject({ papeleraPendiente: false, papeleraAt: ahora, papeleraError: null })
    expect(estadoFinal.noEncontrado).toMatchObject({ papeleraPendiente: false, papeleraAt: ahora, papeleraError: null })
    expect(estadoFinal.fallo).toMatchObject({ papeleraPendiente: true, papeleraIntentos: 10, papeleraError: expect.stringContaining('(500)') })
    expect(estadoFinal.conBinario).toMatchObject({ papeleraPendiente: false, papeleraAt: ahora, driveFileId: 'drive-perdido-1' })
    expect(estadoFinal.sinBinario).toMatchObject({ papeleraPendiente: true, papeleraBusquedasVacias: 1, driveFileId: null })
    expect(estadoFinal.activo).toMatchObject({ estado: 'activo', papeleraPendiente: true })

    // El registro que alcanzó MAX_INTENTOS_PAPELERA (10) ya no vuelve a entrar al lote...
    expect(await t.action(internal.archivos.papelera.procesarPapeleraPendiente, { ahora })).toEqual({ procesados: 0, fallidos: 0 })

    // ...pero M2 lo expone en listarPapeleraAgotada y permite reiniciarlo para reprocesar.
    const agotados = await t.query(internal.archivos.limpieza.listarPapeleraAgotada, {})
    expect(agotados).toHaveLength(1)
    expect(agotados[0]).toMatchObject({
      _id: ids.retirado500,
      driveFileId: 'drive-500-1',
      papeleraIntentos: 10,
      papeleraError: expect.stringContaining('(500)'),
    })

    expect(await t.mutation(internal.archivos.limpieza.reiniciarIntentosPapelera, { archivoId: ids.retirado500 })).toEqual({ reiniciados: 1 })
    expect(await t.query(internal.archivos.limpieza.listarPapeleraAgotada, {})).toHaveLength(0)

    fallar500 = false
    expect(await t.action(internal.archivos.papelera.procesarPapeleraPendiente, { ahora: ahora + 1000 })).toEqual({ procesados: 1, fallidos: 0 })
    expect(await t.run((ctx) => ctx.db.get(ids.retirado500))).toMatchObject({ papeleraPendiente: false, papeleraError: null })
  })

  test('retirarArchivo repetido devuelve driveFileId mientras papeleraPendiente siga activa, y null tras confirmarPapeleraArchivo', async () => {
    const t = convexTest(schema, modules)
    const admin = t.withIdentity({ subject: 'admin-1', role: 'admin' })
    const id = await admin.mutation(api.archivos.index.crearArchivoPendiente, {
      servidor: SERVIDOR, nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 10, driveFolderId: 'c', visibilidad: 'interna',
    })
    await admin.mutation(api.archivos.index.confirmarArchivo, { servidor: SERVIDOR, archivoId: id, driveFileId: 'drive-retry-01', tamano: 10 })

    expect(await admin.mutation(api.archivos.index.retirarArchivo, { servidor: SERVIDOR, archivoId: id })).toEqual({
      proveedor: 'drive', driveFileId: 'drive-retry-01', yaRetirado: false,
    })
    // Reintento antes de confirmar la papelera: sigue devolviendo driveFileId.
    expect(await admin.mutation(api.archivos.index.retirarArchivo, { servidor: SERVIDOR, archivoId: id })).toEqual({
      proveedor: 'drive', driveFileId: 'drive-retry-01', yaRetirado: true,
    })
    await admin.mutation(api.archivos.index.confirmarPapeleraArchivo, { servidor: SERVIDOR, archivoId: id })
    // Tras confirmar la papelera: ya no se reintenta.
    expect(await admin.mutation(api.archivos.index.retirarArchivo, { servidor: SERVIDOR, archivoId: id })).toEqual({
      proveedor: 'drive', driveFileId: null, yaRetirado: true,
    })
  })
})

describe('M4: estadoArchivoSubido distingue retiro por cron de otros estados', () => {
  test('informa caducado: true solo al subidor original cuando el cron retiró el archivo', async () => {
    const t = convexTest(schema, modules)
    const staff = t.withIdentity({ subject: 'staff-m4', role: 'staff' })
    const otro = t.withIdentity({ subject: 'otro-m4', role: 'staff' })
    const ahora = CORTE_HUERFANOS_MS + 72 * HORA

    const caducadoId = await t.run((ctx) =>
      ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'd-cad', driveFolderId: 'c', storageId: null, nombre: 'cad.pdf', mimeType: 'application/pdf', tamano: 10,
        rondaId: null, entidadTipo: null, entidadId: null, visibilidad: 'interna', rondaParticipanteId: null, estado: 'activo', subidoPor: 'staff-m4',
        subidoAt: ahora - 30 * HORA, confirmadoAt: ahora - 25 * HORA,
      }),
    )
    const manualId = await t.run((ctx) =>
      ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'd-man', driveFolderId: 'c', storageId: null, nombre: 'man.pdf', mimeType: 'application/pdf', tamano: 10,
        rondaId: null, entidadTipo: null, entidadId: null, visibilidad: 'interna', rondaParticipanteId: null, estado: 'retirado', subidoPor: 'staff-m4',
        subidoAt: ahora - 2 * HORA, retiradoAt: ahora - HORA, retiradoPor: 'staff-m4',
      }),
    )

    await t.mutation(internal.archivos.limpieza.retirarHuerfanosSinVincular, { ahora })

    expect(await staff.query(api.archivos.index.estadoArchivoSubido, { servidor: SERVIDOR, archivoId: caducadoId })).toEqual({
      estado: 'retirado',
      caducado: true,
    })
    expect(await otro.query(api.archivos.index.estadoArchivoSubido, { servidor: SERVIDOR, archivoId: caducadoId })).toBeNull()
    expect(await staff.query(api.archivos.index.estadoArchivoSubido, { servidor: SERVIDOR, archivoId: manualId })).toEqual({
      estado: 'retirado',
      caducado: false,
    })
  })
})

describe('H2 punto 7: descartarArchivoEvidencia en Convex', () => {
  test('descarta pendiente con papeleraPendiente y rechaza con ya_activo si ya se registró la evidencia', async () => {
    const t = convexTest(schema, modules)
    const { apiKey, serieId } = await t.run(async (ctx) => {
      const rondaId = await ctx.db.insert('rondas', { codigo: 'R-AG', nombre: 'Ronda AG', estado: 'activa', createdAt: 0 })
      const serieId = await ctx.db.insert('sgcEvidenciaSeries', {
        rondaId, formato: 'F-PSEA-08', seccion: null, nombre: 'F08', requerida: true, publicaParticipante: false, createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's',
      })
      const rawKey = 'calaire_agent_test_key_01234567890123456789'
      const bytes = new TextEncoder().encode(rawKey)
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      const apiKeyHash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
      const claimId = await ctx.db.insert('agentAuthClaims', {
        claimTokenHash: 'cth', claimViewTokenHash: 'cvth', email: 'bot@calaire.test', status: 'claimed',
        claimExpiresAt: Date.now() + HORA, scopes: ['calaire.agent.admin'], createdAt: 0, updatedAt: 0,
      })
      await ctx.db.insert('agentApiKeys', {
        apiKeyHash, claimId, email: 'bot@calaire.test', scopes: ['calaire.agent.admin'],
        expiresAt: Date.now() + HORA, revokedAt: null, createdAt: 0,
      })
      return { apiKey: rawKey, serieId }
    })

    // Caso 1: pendiente → se descarta y queda con papeleraPendiente: true.
    const c1 = await t.mutation(api.agent.index.crearArchivoEvidencia, { servidor: SERVIDOR, apiKey, serieId, nombre: 'e1.pdf', mimeType: 'application/pdf', tamano: 10 })
    const d1 = await t.mutation(api.agent.index.descartarArchivoEvidencia, { servidor: SERVIDOR, apiKey, archivoId: c1.archivoId, driveFileId: 'drive-agente-1' })
    expect(d1).toEqual({ descartado: true, yaDescartado: false })
    expect(await t.run((ctx) => ctx.db.get(c1.archivoId))).toMatchObject({ estado: 'retirado', driveFileId: 'drive-agente-1', papeleraPendiente: true })

    // Caso 2: ya registrado (`activo`) → NO descarta, devuelve `{ descartado: false, motivo: 'ya_activo' }`.
    const c2 = await t.mutation(api.agent.index.crearArchivoEvidencia, { servidor: SERVIDOR, apiKey, serieId, nombre: 'e2.pdf', mimeType: 'application/pdf', tamano: 10 })
    await t.mutation(api.agent.index.registrarEvidenciaArchivo, {
      servidor: SERVIDOR, apiKey, serieId, archivoId: c2.archivoId, driveFileId: 'drive-agente-2', driveFolderId: 'carp', tamano: 10, hash: null,
    })
    const d2 = await t.mutation(api.agent.index.descartarArchivoEvidencia, { servidor: SERVIDOR, apiKey, archivoId: c2.archivoId, driveFileId: 'drive-agente-2' })
    expect(d2).toEqual({ descartado: false, motivo: 'ya_activo' })
    expect(await t.run((ctx) => ctx.db.get(c2.archivoId))).toMatchObject({ estado: 'activo', driveFileId: 'drive-agente-2' })
  })
})

test('la papelera solo cierra por ausencia tras tres búsquedas vacías espaciadas', async () => {
  stubDriveEnv()
  const t = convexTest(schema, modules)
  const archivoId = await t.run((ctx) => ctx.db.insert('archivos', {
    proveedor: 'drive', nombre: 'buscado.pdf', mimeType: 'application/pdf', tamano: 10,
    visibilidad: 'interna', estado: 'retirado', subidoPor: 's', subidoAt: 0, retiradoAt: 0,
    papeleraPendiente: true, papeleraIntentos: 0,
  }))
  const buscar = vi.fn(() => Response.json({ files: [] }))
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL) =>
    String(url).startsWith('https://oauth2.googleapis.com/token')
      ? Response.json({ access_token: 'at', expires_in: 3600 })
      : buscar()))
  const procesar = (ahora: number) => t.action(internal.archivos.papelera.procesarPapeleraPendiente, { ahora })
  const leer = () => t.run((ctx) => ctx.db.get(archivoId))
  await procesar(ESPERA_BUSQUEDA_DRIVE_MS)
  await procesar(ESPERA_BUSQUEDA_DRIVE_MS + 1)
  expect(buscar).toHaveBeenCalledTimes(1)
  expect(await leer()).toMatchObject({ papeleraPendiente: true, papeleraIntentos: 0, papeleraBusquedasVacias: 1 })

  buscar.mockReturnValueOnce(new Response('respuesta ilegible', { status: 200 }))
  expect(await procesar(2 * ESPERA_BUSQUEDA_DRIVE_MS)).toEqual({ procesados: 0, fallidos: 1 })
  expect(await leer()).toMatchObject({ papeleraPendiente: true, papeleraIntentos: 1, papeleraBusquedasVacias: 1 })

  await procesar(2 * ESPERA_BUSQUEDA_DRIVE_MS)
  expect(await leer()).toMatchObject({ papeleraPendiente: true, papeleraIntentos: 1, papeleraBusquedasVacias: 2 })
  await procesar(3 * ESPERA_BUSQUEDA_DRIVE_MS)
  expect(await leer()).toMatchObject({
    papeleraPendiente: false, papeleraIntentos: 1, papeleraBusquedasVacias: 3,
    papeleraAt: 3 * ESPERA_BUSQUEDA_DRIVE_MS, papeleraCerradaPorAusencia: true,
  })
})

test('la papelera continúa más allá del límite de lectura aunque la primera página esté diferida', async () => {
  vi.useFakeTimers()
  stubDriveEnv()
  const t = convexTest(schema, modules)
  const ahora = 5 * HORA
  const { diferido, vencido, conocido } = await t.run(async (ctx) => {
    const base = {
      proveedor: 'drive' as const, visibilidad: 'interna' as const, estado: 'fallido' as const,
      nombre: 'pendiente.pdf', mimeType: 'application/pdf', tamano: 10, subidoPor: 's', subidoAt: 0,
      papeleraPendiente: true, papeleraIntentos: 0,
    }
    const diferido = await ctx.db.insert('archivos', { ...base, retiradoAt: ahora })
    for (let i = 0; i < 200; i += 1) {
      await ctx.db.insert('archivos', { ...base, papeleraUltimaBusquedaVaciaAt: ahora - MINUTO })
    }
    const vencido = await ctx.db.insert('archivos', { ...base, retiradoAt: ahora - ESPERA_BUSQUEDA_DRIVE_MS })
    const conocido = await ctx.db.insert('archivos', { ...base, retiradoAt: ahora, driveFileId: 'drive-conocido' })
    return { diferido, vencido, conocido }
  })
  const buscar = vi.fn(() => Response.json({ files: [] }))
  const papelera = vi.fn(() => Response.json({ id: 'drive-conocido' }))
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
    if (String(url).startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'at', expires_in: 3600 })
    return init?.method === 'PATCH' ? papelera() : buscar()
  }))

  expect(await t.action(internal.archivos.papelera.procesarPapeleraPendiente, { ahora })).toEqual({ procesados: 0, fallidos: 0 })
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  expect(buscar).toHaveBeenCalledOnce()
  expect(papelera).toHaveBeenCalledOnce()
  expect(await t.run((ctx) => ctx.db.get(diferido))).toMatchObject({ papeleraPendiente: true })
  expect(await t.run((ctx) => ctx.db.get(vencido))).toMatchObject({ papeleraPendiente: true, papeleraBusquedasVacias: 1 })
  expect(await t.run((ctx) => ctx.db.get(conocido))).toMatchObject({ papeleraPendiente: false })
})
