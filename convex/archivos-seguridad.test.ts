// @vitest-environment edge-runtime

import { convexTest } from 'convex-test'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { api } from './_generated/api'
import type { Id } from './_generated/dataModel'
import schema from './schema'

// F4: revisión de seguridad de la Ola F (REVISION-F-gemini.md). Cada test reproduce
// el ataque de un participante que llama directamente a Convex desde el navegador
// (con su token, sin el secreto de servidor) y comprueba que se rechaza.

const SERVIDOR = process.env.ARCHIVOS_SERVER_SECRET!
const SESION = 'https://www.googleapis.com/upload/drive/v3/files?upload_id=abc'
const modules = import.meta.glob('./**/*.ts')
delete modules['./archivos-seguridad.test.ts']

async function preparar() {
  const t = convexTest(schema, modules)
  const ids = await t.run(async (ctx) => {
    const rondaId = await ctx.db.insert('rondas', { codigo: 'R-SEG', nombre: 'Ronda seguridad', estado: 'activa', createdAt: Date.now() })
    const base = { invitadoAt: Date.now(), participantProfile: 'member' as const }
    const rpA = await ctx.db.insert('rondaParticipantes', { ...base, rondaId, workosUserId: 'user-a', email: 'a@lab.test' })
    // Archivo legítimo de otro participante (lo que el atacante quiere leer).
    const ajeno = await ctx.db.insert('archivos', {
      proveedor: 'drive', driveFileId: 'drive-secreto-0001', driveFolderId: 'carpeta', storageId: null, nombre: 'arl-ajena.pdf', mimeType: 'application/pdf', tamano: 10,
      rondaId, entidadTipo: null, entidadId: null, visibilidad: 'interna', rondaParticipanteId: null, estado: 'activo', subidoPor: 'staff', subidoAt: 0,
    })
    return { rondaId, rpA, ajeno }
  })
  return { t, ...ids, userA: t.withIdentity({ subject: 'user-a' }), staff: t.withIdentity({ subject: 'staff-1', role: 'staff' }), admin: t.withIdentity({ subject: 'admin-1', role: 'admin' }) }
}

afterEach(() => vi.unstubAllEnvs())

const pdf = { nombre: 'a.pdf', mimeType: 'application/pdf', tamano: 10, driveFolderId: 'carpeta' }

describe('crítico #1: crearArchivoPendiente + confirmarArchivo no se pueden llamar desde el cliente', () => {
  test('sin secreto o con uno falso: rechazado', async () => {
    const { userA, rpA } = await preparar()
    for (const servidor of ['', 'x'.repeat(40), SERVIDOR.slice(0, -1) + 'X']) {
      await expect(
        userA.mutation(api.archivos.index.crearArchivoPendiente, { servidor, ...pdf, visibilidad: 'participante', rondaParticipanteId: rpA }),
      ).rejects.toThrow(/reservada al servidor/)
    }
  })

  test('un archivo creado por el servidor no se puede confirmar con un driveFileId ajeno desde el cliente', async () => {
    const { userA, rpA } = await preparar()
    const id = await userA.mutation(api.archivos.index.crearArchivoPendiente, { servidor: SERVIDOR, ...pdf, visibilidad: 'participante', rondaParticipanteId: rpA })
    await expect(userA.mutation(api.archivos.index.confirmarArchivo, { servidor: '', archivoId: id, driveFileId: 'drive-secreto-0001', tamano: 10 })).rejects.toThrow(/reservada al servidor/)
  })

  test('sin ARCHIVOS_SERVER_SECRET en Convex falla cerrado', async () => {
    const { userA, rpA } = await preparar()
    vi.stubEnv('ARCHIVOS_SERVER_SECRET', '')
    await expect(
      userA.mutation(api.archivos.index.crearArchivoPendiente, { servidor: SERVIDOR, ...pdf, visibilidad: 'participante', rondaParticipanteId: rpA }),
    ).rejects.toThrow(/ARCHIVOS_SERVER_SECRET/)
  })

  test('Convex valida tipo (lista blanca) y tamaño aunque llame el servidor', async () => {
    const { userA, rpA } = await preparar()
    const base = { servidor: SERVIDOR, driveFolderId: 'c', visibilidad: 'participante' as const, rondaParticipanteId: rpA, nombre: 'x' }
    await expect(userA.mutation(api.archivos.index.crearArchivoPendiente, { ...base, mimeType: 'text/html', tamano: 10 })).rejects.toThrow(/tipo de archivo/)
    await expect(userA.mutation(api.archivos.index.crearArchivoPendiente, { ...base, mimeType: 'application/pdf', tamano: 0 })).rejects.toThrow(/tamaño/)
    await expect(userA.mutation(api.archivos.index.crearArchivoPendiente, { ...base, mimeType: 'application/pdf', tamano: 101 * 1024 * 1024 })).rejects.toThrow(/tamaño/)
    await expect(userA.mutation(api.archivos.index.crearArchivoPendiente, { ...base, mimeType: 'application/pdf', tamano: 1.5 })).rejects.toThrow(/tamaño/)
  })

  test('confirmarArchivo exige un id de Drive con formato válido y el tamaño declarado', async () => {
    const { userA, rpA } = await preparar()
    const id = await userA.mutation(api.archivos.index.crearArchivoPendiente, { servidor: SERVIDOR, ...pdf, visibilidad: 'participante', rondaParticipanteId: rpA })
    await expect(userA.mutation(api.archivos.index.confirmarArchivo, { servidor: SERVIDOR, archivoId: id, driveFileId: '../x', tamano: 10 })).rejects.toThrow(/Drive no válido/)
    await expect(userA.mutation(api.archivos.index.confirmarArchivo, { servidor: SERVIDOR, archivoId: id, driveFileId: 'drive-archivo-1', tamano: 11 })).rejects.toThrow(/no coincide/)
  })
})

describe('crítico #2: registrarSesionSubida (SSRF)', () => {
  test('desde el cliente: rechazado; desde el servidor: solo URL de subida de Google Drive', async () => {
    const { userA, rpA } = await preparar()
    const id = await userA.mutation(api.archivos.index.crearArchivoPendiente, { servidor: SERVIDOR, ...pdf, visibilidad: 'participante', rondaParticipanteId: rpA })
    await expect(userA.mutation(api.archivos.index.registrarSesionSubida, { servidor: '', archivoId: id, driveSesionUrl: SESION })).rejects.toThrow(/reservada al servidor/)
    for (const url of [
      'https://atacante.example/hook',
      'http://www.googleapis.com/upload/drive/v3/files',
      'https://www.googleapis.com.evil.test/upload/drive/v3/files',
      'https://www.googleapis.com/drive/v3/files',
      'https://user:pass@www.googleapis.com/upload/drive/v3/files',
      'http://169.254.169.254/latest/meta-data',
    ]) {
      await expect(userA.mutation(api.archivos.index.registrarSesionSubida, { servidor: SERVIDOR, archivoId: id, driveSesionUrl: url })).rejects.toThrow(/no es válida/)
    }
    await userA.mutation(api.archivos.index.registrarSesionSubida, { servidor: SERVIDOR, archivoId: id, driveSesionUrl: SESION })
  })
})

describe('crítico #3: sesionSubida y accesoArchivo no filtran driveSesionUrl, driveFileId ni storageUrl', () => {
  test('el participante dueño no puede leerlas sin el secreto', async () => {
    const { userA, rpA, admin, ajeno } = await preparar()
    const id = await userA.mutation(api.archivos.index.crearArchivoPendiente, { servidor: SERVIDOR, ...pdf, visibilidad: 'participante', rondaParticipanteId: rpA })
    await userA.mutation(api.archivos.index.registrarSesionSubida, { servidor: SERVIDOR, archivoId: id, driveSesionUrl: SESION })
    await expect(userA.query(api.archivos.index.sesionSubida, { servidor: '', archivoId: id })).rejects.toThrow(/reservada al servidor/)
    await userA.mutation(api.archivos.index.confirmarArchivo, { servidor: SERVIDOR, archivoId: id, driveFileId: 'drive-archivo-1', tamano: 10 })
    await expect(userA.query(api.archivos.index.accesoArchivo, { servidor: '', archivoId: id })).rejects.toThrow(/reservada al servidor/)
    await expect(admin.query(api.archivos.index.accesoArchivo, { servidor: 'otro'.repeat(10), archivoId: ajeno })).rejects.toThrow(/reservada al servidor/)
  })

  test('la migración (fase 2) también exige el secreto', async () => {
    const { admin, ajeno } = await preparar()
    await expect(admin.query(api.archivos.index.heredadosPendientesDeCopia, { servidor: '' })).rejects.toThrow(/reservada al servidor/)
    await expect(admin.mutation(api.archivos.index.marcarCopiadoADrive, { servidor: '', archivoId: ajeno, driveFileId: 'drive-archivo-1', driveFolderId: 'c', tamano: 10, ejecucionId: 'ej-1' })).rejects.toThrow(/reservada al servidor/)
    await expect(admin.query(api.archivos.index.estadoArchivoMigracion, { servidor: '', archivoId: ajeno })).rejects.toThrow(/reservada al servidor/)
    await expect(admin.query(api.archivos.index.candidatosDepuracionStorage, { servidor: '' })).rejects.toThrow(/reservada al servidor/)
    await expect(admin.mutation(api.archivos.index.depurarStorageMigrado, { servidor: '', verificados: [] })).rejects.toThrow(/reservada al servidor/)
  })
})

describe('alto #4: un participante no retira archivos vinculados', () => {
  test('vinculado (p. ej. a un caso o ficha): rechazado; propio sin vincular: permitido; gestor: permitido', async () => {
    const { t, userA, rpA, staff } = await preparar()
    const nuevo = async () => {
      const id = await userA.mutation(api.archivos.index.crearArchivoPendiente, { servidor: SERVIDOR, ...pdf, visibilidad: 'participante', rondaParticipanteId: rpA })
      await userA.mutation(api.archivos.index.registrarSesionSubida, { servidor: SERVIDOR, archivoId: id, driveSesionUrl: SESION })
      await userA.mutation(api.archivos.index.confirmarArchivo, { servidor: SERVIDOR, archivoId: id, driveFileId: 'drive-archivo-1', tamano: 10 })
      return id
    }
    const vinculado = await nuevo()
    await t.run((ctx) => ctx.db.patch(vinculado, { entidadTipo: 'sgcCasos', entidadId: 'caso-1' }))
    await expect(userA.mutation(api.archivos.index.retirarArchivo, { servidor: SERVIDOR, archivoId: vinculado })).rejects.toThrow(/Permisos/)
    await expect(userA.mutation(api.archivos.index.retirarArchivo, { servidor: '', archivoId: vinculado })).rejects.toThrow(/reservada al servidor/)
    expect((await t.run((ctx) => ctx.db.get(vinculado)))?.estado).toBe('activo')

    const suelto = await nuevo()
    await userA.mutation(api.archivos.index.retirarArchivo, { servidor: SERVIDOR, archivoId: suelto })
    expect((await t.run((ctx) => ctx.db.get(suelto)))?.estado).toBe('retirado')

    // #17: el descarte desde la UI (soloSinVincular) nunca retira algo vinculado, ni siquiera un gestor.
    await expect(staff.mutation(api.archivos.index.retirarArchivo, { servidor: SERVIDOR, archivoId: vinculado, soloSinVincular: true })).rejects.toThrow(/Permisos/)
    await staff.mutation(api.archivos.index.retirarArchivo, { servidor: SERVIDOR, archivoId: vinculado })
    expect((await t.run((ctx) => ctx.db.get(vinculado)))?.estado).toBe('retirado')
  })
})

describe('alto #5: definitivo SGC retirado, reemplazado o no_aplica', () => {
  test('el participante deja de poder descargarlo', async () => {
    const { t, rondaId, userA } = await preparar()
    const { recursoId, archivoId } = await t.run(async (ctx) => {
      const recursoId = await ctx.db.insert('sgcDriveRecursos', {
        rondaId, parentId: null, proveedor: 'google_drive', tipo: 'archivo', codigo: 'I-PSEA-02', nombre: 'Instructivo', fase: null, formatoRelacionado: null,
        documentoSgcId: null, documentoSgcVersionId: null, evidenciaSerieId: null, critico: false, bloqueaCierre: false, usadoEnRonda: false, publicaParticipante: true,
        driveFileId: null, driveFolderId: null, webUrl: null, templateUrl: null, definitivo: null, estado: 'diligenciado', notas: null, createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's',
      })
      const archivoId = await ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-instructivo', driveFolderId: 'c', storageId: null, nombre: 'i.pdf', mimeType: 'application/pdf', tamano: 10,
        rondaId, entidadTipo: 'sgcDriveRecursos', entidadId: recursoId, visibilidad: 'interna', rondaParticipanteId: null, estado: 'activo', subidoPor: 'staff', subidoAt: 0,
      })
      await ctx.db.patch(recursoId, { definitivo: { archivoId, fileName: 'i.pdf', contentType: 'application/pdf', size: 10, tipo: 'pdf' } })
      return { recursoId, archivoId }
    })
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId })).not.toBeNull()
    for (const estado of ['retirado', 'reemplazado', 'no_aplica'] as const) {
      await t.run((ctx) => ctx.db.patch(recursoId, { estado }))
      expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId })).toBeNull()
    }
    await t.run((ctx) => ctx.db.patch(recursoId, { estado: 'diligenciado', tipo: 'carpeta' }))
    expect(await userA.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId })).toBeNull()
  })
})

describe('alto #7: rol consulta y documentos SGC públicos', () => {
  test('ve la versión oficial de un documento público, no la de uno interno', async () => {
    const { t } = await preparar()
    const consulta = t.withIdentity({ subject: 'consulta-1', role: 'consulta' })
    const participante = t.withIdentity({ subject: 'user-a' })
    const crear = (visibilidad: 'publica' | 'interna') =>
      t.run(async (ctx) => {
        const documentoId = await ctx.db.insert('documentosSgc', { codigo: `P-${visibilidad}`, nombre: 'Doc', proceso: 'PT', tipo: 'procedimiento', estado: 'vigente', visibilidad, propietario: 'C', criticidad: 'media', createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's' })
        const archivoId: Id<'archivos'> = await ctx.db.insert('archivos', {
          proveedor: 'drive', driveFileId: `drive-doc-${visibilidad}`, driveFolderId: 'c', storageId: null, nombre: 'd.md', mimeType: 'text/markdown', tamano: 10,
          rondaId: null, entidadTipo: 'documentoSgcVersiones', entidadId: null, visibilidad: 'interna', rondaParticipanteId: null, estado: 'activo', subidoPor: 'staff', subidoAt: 0,
        })
        const versionId = await ctx.db.insert('documentoSgcVersiones', { documentoId, version: 1, estado: 'vigente', fechaVigencia: null, cambioResumen: 'x', resumenCambios: 'x', storageId: null, archivoId, fileName: 'd.md', contentType: 'text/markdown', size: 10, hash: null, motivoRetiro: null, createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's' })
        await ctx.db.patch(archivoId, { entidadId: versionId })
        return archivoId
      })
    const publico = await crear('publica')
    const interno = await crear('interna')
    expect(await consulta.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: publico })).toMatchObject({ nombre: 'd.md' })
    expect(await consulta.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: interno })).toBeNull()
    expect(await participante.query(api.archivos.index.accesoArchivo, { servidor: SERVIDOR, archivoId: publico })).toBeNull()
  })
})

describe('bajo #16: tipo y tamaño declarados deben coincidir con el almacén', () => {
  async function archivoDe(t: Awaited<ReturnType<typeof preparar>>['t'], datos: { subidoPor: string; mimeType: string; tamano: number; rondaId: Id<'rondas'>; rondaParticipanteId?: Id<'rondaParticipantes'> }) {
    return t.run((ctx) =>
      ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-archivo-16', driveFolderId: 'c', storageId: null, nombre: 'x', mimeType: datos.mimeType, tamano: datos.tamano,
        rondaId: datos.rondaId, entidadTipo: null, entidadId: null, visibilidad: datos.rondaParticipanteId ? 'participante' : 'interna', rondaParticipanteId: datos.rondaParticipanteId ?? null,
        estado: 'activo', subidoPor: datos.subidoPor, subidoAt: 0,
      }),
    )
  }

  test('evidencia SGC con tamaño o tipo falsos: rechazada', async () => {
    const { t, rondaId, staff } = await preparar()
    const serieId = await t.run((ctx) => ctx.db.insert('sgcEvidenciaSeries', { rondaId, formato: 'F-PSEA-08', seccion: null, nombre: 'F08', requerida: true, publicaParticipante: false, createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's' }))
    const archivoId = await archivoDe(t, { subidoPor: 'staff-1', mimeType: 'text/csv', tamano: 10, rondaId })
    await expect(staff.mutation(api.sgc.index.registrarEvidenciaVersion, { serieId, archivoId, fileName: 'e.pdf', contentType: 'application/pdf', size: 10, hash: null })).rejects.toThrow(/tipo del archivo no coincide/)
    await expect(staff.mutation(api.sgc.index.registrarEvidenciaVersion, { serieId, archivoId, fileName: 'e.csv', contentType: 'text/csv', size: 11, hash: null })).rejects.toThrow(/tamaño del archivo no coincide/)
    await staff.mutation(api.sgc.index.registrarEvidenciaVersion, { serieId, archivoId, fileName: 'e.csv', contentType: 'text/csv', size: 10, hash: null })
  })

  test('ARL que no es PDF: rechazada', async () => {
    const { t, rondaId, rpA, userA } = await preparar()
    const fichaId = await t.run((ctx) => ctx.db.insert('fichasRegistro', { rondaParticipanteId: rpA, estacionamiento: false, decDatosCorrectos: false, decAceptaCondiciones: false, decCompromisos: false, decFirmaAutorizada: false, estado: 'borrador', createdAt: 0, updatedAt: 0 }))
    const archivoId = await archivoDe(t, { subidoPor: 'user-a', mimeType: 'image/png', tamano: 10, rondaId, rondaParticipanteId: rpA })
    await expect(
      userA.mutation(api.fichas.index.replaceAcompanantes, { fichaId, items: [{ sortOrder: 1, nombreCompleto: 'Ana', documentoIdentidad: '1', rol: 'T', seguridadSocialArlArchivoId: archivoId }] }),
    ).rejects.toThrow(/debe ser un PDF/)
  })
})
