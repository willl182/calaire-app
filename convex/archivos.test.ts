// @vitest-environment edge-runtime

import { convexTest } from 'convex-test'
import { describe, expect, test } from 'vitest'
import { api } from './_generated/api'
import schema from './schema'

const SERVIDOR = process.env.ARCHIVOS_SERVER_SECRET!

const modules = import.meta.glob('./**/*.ts')

async function preparar() {
  const t = convexTest(schema, modules)
  const ids = await t.run(async (ctx) => {
    const rondaId = await ctx.db.insert('rondas', { codigo: 'R-F1', nombre: 'Ronda F1', estado: 'borrador', createdAt: Date.now() })
    const otraRondaId = await ctx.db.insert('rondas', { codigo: 'R-F1B', nombre: 'Otra', estado: 'borrador', createdAt: Date.now() })
    const base = { invitadoAt: Date.now(), participantProfile: 'member' as const }
    const propio = await ctx.db.insert('rondaParticipantes', { ...base, rondaId, workosUserId: 'user-a', email: 'a@lab.test' })
    const ajeno = await ctx.db.insert('rondaParticipantes', { ...base, rondaId, workosUserId: 'user-b', email: 'b@lab.test' })
    return { rondaId, otraRondaId, propio, ajeno }
  })
  return {
    t,
    ...ids,
    admin: t.withIdentity({ subject: 'admin-1', role: 'admin' }),
    userA: t.withIdentity({ subject: 'user-a' }),
    userB: t.withIdentity({ subject: 'user-b' }),
    externo: t.withIdentity({ subject: 'user-x' }),
  }
}

const datos = { nombre: 'arl.pdf', mimeType: 'application/pdf', tamano: 10, driveFolderId: 'carpeta' }

describe('archivos: ciclo de subida', () => {
  test('pendiente → sesión → avance → activo, sin exponer la sesión a otros', async () => {
    const { userA, userB, admin, propio } = await preparar()
    const id = await userA.mutation(api.archivos.index.crearArchivoPendiente, { servidor: SERVIDOR, ...datos, visibilidad: 'participante', rondaParticipanteId: propio })
    await userA.mutation(api.archivos.index.registrarSesionSubida, { servidor: SERVIDOR, archivoId: id, driveSesionUrl: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=sesion' })
    expect(await userB.query(api.archivos.index.sesionSubida, { servidor: SERVIDOR, archivoId: id })).toBeNull()
    expect(await admin.query(api.archivos.index.sesionSubida, { servidor: SERVIDOR, archivoId: id })).toBeNull()
    expect(await userA.query(api.archivos.index.sesionSubida, { servidor: SERVIDOR, archivoId: id })).toMatchObject({ driveSesionUrl: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=sesion', bytesRecibidos: 0 })
    // Pendiente: nadie puede descargarlo todavía.
    expect(await admin.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: id })).toBeNull()
    await userA.mutation(api.archivos.index.avanzarSubida, { servidor: SERVIDOR, archivoId: id, bytesRecibidos: 5 })
    await expect(userA.mutation(api.archivos.index.avanzarSubida, { servidor: SERVIDOR, archivoId: id, bytesRecibidos: 11 })).rejects.toThrow(/inválido/)
    await userA.mutation(api.archivos.index.confirmarArchivo, { servidor: SERVIDOR, archivoId: id, driveFileId: 'drive-archivo-1', tamano: 10 })
    // F4 (#10): tras confirmar, el subidor solo sabe que terminó (sin URL de sesión).
    expect(await userA.query(api.archivos.index.sesionSubida, { servidor: SERVIDOR, archivoId: id })).toEqual({ completo: true, tamano: 10 })
    expect(await userB.query(api.archivos.index.sesionSubida, { servidor: SERVIDOR, archivoId: id })).toBeNull()
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: id })).toMatchObject({ proveedor: 'drive', driveFileId: 'drive-archivo-1', nombre: 'arl.pdf' })
    await expect(userA.mutation(api.archivos.index.confirmarArchivo, { servidor: SERVIDOR, archivoId: id, driveFileId: 'drive-archivo-x', tamano: 1 })).rejects.toThrow(/pendiente/)
  })

  test('avanza con enteros monótonos y permite repetir la misma confirmación', async () => {
    const { admin } = await preparar()
    const archivoId = await admin.mutation(api.archivos.index.crearArchivoPendiente, { servidor: SERVIDOR, ...datos, visibilidad: 'interna' })
    const avanzar = (bytesRecibidos: number) => admin.mutation(api.archivos.index.avanzarSubida, { servidor: SERVIDOR, archivoId, bytesRecibidos })
    await avanzar(5)
    for (const invalido of [3, 5.5, 11, -1]) await expect(avanzar(invalido)).rejects.toThrow(/inválido/)
    await avanzar(5)
    const confirmar = () => admin.mutation(api.archivos.index.confirmarArchivo, { servidor: SERVIDOR, archivoId, driveFileId: 'drive-archivo-1', tamano: 10 })
    await confirmar()
    await confirmar()
    await expect(admin.mutation(api.archivos.index.descartarSubidaPendiente, { servidor: SERVIDOR, archivoId })).rejects.toThrow(/pendiente/)
  })

  test('puede descartar la subida pendiente propia aunque se declarara un destino de dominio', async () => {
    const { t, admin } = await preparar()
    const archivoId = await admin.mutation(api.archivos.index.crearArchivoPendiente, {
      servidor: SERVIDOR, ...datos, visibilidad: 'interna', entidadTipo: 'sgcActasInicio', entidadId: 'destino',
    })
    await admin.mutation(api.archivos.index.registrarSesionSubida, {
      servidor: SERVIDOR, archivoId, driveSesionUrl: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=sesion',
    })
    await admin.mutation(api.archivos.index.descartarSubidaPendiente, { servidor: SERVIDOR, archivoId })
    expect(await t.run((ctx) => ctx.db.get(archivoId))).toMatchObject({ estado: 'retirado', driveSesionUrl: null, papeleraPendiente: true })
  })

  test('participante no puede crear archivos internos ni de otro participante', async () => {
    const { userA, ajeno, rondaId, otraRondaId, propio } = await preparar()
    await expect(userA.mutation(api.archivos.index.crearArchivoPendiente, { servidor: SERVIDOR, ...datos, visibilidad: 'interna', rondaId })).rejects.toThrow(/Permisos/)
    await expect(userA.mutation(api.archivos.index.crearArchivoPendiente, { servidor: SERVIDOR, ...datos, visibilidad: 'participante', rondaParticipanteId: ajeno })).rejects.toThrow(/Permisos/)
    await expect(userA.mutation(api.archivos.index.crearArchivoPendiente, { servidor: SERVIDOR, ...datos, visibilidad: 'participante', rondaParticipanteId: propio, rondaId: otraRondaId })).rejects.toThrow(/Permisos/)
  })
})

describe('archivos: permisos de descarga', () => {
  async function activo(visibilidad: 'interna' | 'participante' | 'publica') {
    const ctx = await preparar()
    const id = await ctx.admin.mutation(api.archivos.index.crearArchivoPendiente, { servidor: SERVIDOR,
      ...datos,
      visibilidad,
      rondaId: ctx.rondaId,
      rondaParticipanteId: visibilidad === 'participante' ? ctx.propio : null,
    })
    await ctx.admin.mutation(api.archivos.index.confirmarArchivo, { servidor: SERVIDOR, archivoId: id, driveFileId: 'drive-archivo-1', tamano: 10 })
    return { ...ctx, id }
  }

  test('participante: coordinador y dueño sí; ajeno no', async () => {
    const { admin, userA, userB, id } = await activo('participante')
    expect(await admin.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: id })).not.toBeNull()
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: id })).not.toBeNull()
    expect(await userB.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: id })).toBeNull()
  })

  test('un archivo migrado entrega metadatos de Drive sin resolver la URL firmada heredada', async () => {
    const { t, admin, id } = await activo('interna')
    await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(['heredado']))
      await ctx.db.patch(id, { storageId })
    })
    expect(await admin.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: id })).toMatchObject({
      proveedor: 'drive', storageUrl: null, cacheable: true,
    })
  })

  test('interna: solo coordinador', async () => {
    const { admin, userA, id } = await activo('interna')
    expect(await admin.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: id })).not.toBeNull()
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: id })).toBeNull()
  })

  test('pública: participantes de la ronda sí; externos no', async () => {
    const { userB, externo, id } = await activo('publica')
    expect(await userB.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: id })).not.toBeNull()
    expect(await externo.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: id })).toBeNull()
  })

  test('un archivo público sin ronda solo puede leerlo el equipo', async () => {
    const { t, admin, userA, id } = await activo('publica')
    await t.run((ctx) => ctx.db.patch(id, { rondaId: null }))
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: id })).toBeNull()
    expect(await admin.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: id })).toMatchObject({ cacheable: true })
    await expect(admin.mutation(api.archivos.index.crearArchivoPendiente, {
      servidor: SERVIDOR, ...datos, visibilidad: 'publica',
    })).rejects.toThrow(/requiere rondaId/)
  })

  test('retirado: nadie descarga; solo gestor o subidor retiran', async () => {
    const { admin, userA, id } = await activo('participante')
    await expect(userA.mutation(api.archivos.index.retirarArchivo, { servidor: SERVIDOR, archivoId: id })).rejects.toThrow(/Permisos/)
    expect(await admin.mutation(api.archivos.index.retirarArchivo, { servidor: SERVIDOR, archivoId: id })).toEqual({ proveedor: 'drive', driveFileId: 'drive-archivo-1', yaRetirado: false })
    expect(await admin.mutation(api.archivos.index.retirarArchivo, { servidor: SERVIDOR, archivoId: id })).toMatchObject({ yaRetirado: true })
    expect(await admin.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: id })).toBeNull()
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: id })).toBeNull()
  })

  test('heredado en Convex Storage devuelve URL de storage', async () => {
    const { t, admin, rondaId } = await preparar()
    const id = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(['hola']))
      return ctx.db.insert('archivos', {
        proveedor: 'convex', storageId, nombre: 'viejo.txt', mimeType: 'text/plain', tamano: 4,
        rondaId, visibilidad: 'interna', estado: 'activo', subidoPor: 'admin-1', subidoAt: Date.now(),
      })
    })
    const acceso = await admin.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: id })
    expect(acceso?.proveedor).toBe('convex')
    expect(acceso?.storageUrl).toBeTruthy()
  })
})
