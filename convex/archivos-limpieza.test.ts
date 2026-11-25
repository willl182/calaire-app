// @vitest-environment edge-runtime

import { convexTest } from 'convex-test'
import { describe, expect, test, vi } from 'vitest'
import { api, internal } from './_generated/api'
import schema from './schema'

// F4 (punto 5): cron de subidas pendientes abandonadas.

const SERVIDOR = process.env.ARCHIVOS_SERVER_SECRET!
const modules = import.meta.glob('./**/*.ts')
delete modules['./archivos-limpieza.test.ts']
const HORA = 60 * 60 * 1000

describe('marcarSubidasAbandonadas', () => {
  test('marca fallidas las pendientes de más de 24 h; respeta las recientes y las activas', async () => {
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
    expect(filas.vieja).toMatchObject({ estado: 'fallido', driveSesionUrl: null, retiradoPor: 'sistema:subida-abandonada' })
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
    vi.useRealTimers()
    const pendientes = await t.run((ctx) => ctx.db.query('archivos').withIndex('by_estado_and_subidoAt', (q) => q.eq('estado', 'pendiente')).collect())
    expect(pendientes).toHaveLength(0)
  })
})
