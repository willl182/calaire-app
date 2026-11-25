// @vitest-environment edge-runtime

import { convexTest } from 'convex-test'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { api, internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import schema from './schema'

// F4 (regla del usuario): ningún archivo nuevo se registra en Convex Storage.
// Lo heredado se lee y se conserva, pero no se puede volver a registrar.

const modules = import.meta.glob('./**/*.ts')
delete modules['./sin-convex-storage.test.ts']

const staff = { subject: 'staff-f4', email: 'staff@calaire.test', role: 'staff' }

async function sha256(valor: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(valor))
  return Array.from(new Uint8Array(bytes)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function preparar() {
  const t = convexTest(schema, modules)
  const ids = await t.run(async (ctx) => {
    const rondaId = await ctx.db.insert('rondas', { codigo: 'R-F4', nombre: 'Ronda F4', estado: 'activa', createdAt: Date.now() })
    const rpA = await ctx.db.insert('rondaParticipantes', { rondaId, workosUserId: 'user-a', email: 'a@lab.test', invitadoAt: Date.now(), participantProfile: 'member' })
    const fichaId = await ctx.db.insert('fichasRegistro', { rondaParticipanteId: rpA, estacionamiento: false, decDatosCorrectos: false, decAceptaCondiciones: false, decCompromisos: false, decFirmaAutorizada: false, estado: 'borrador', createdAt: 0, updatedAt: 0 })
    const heredado = await ctx.storage.store(new Blob(['%PDF heredado'], { type: 'application/pdf' }))
    await ctx.db.insert('fichasAcompanantes', { fichaId, sortOrder: 1, nombreCompleto: 'Ana', documentoIdentidad: '1', rol: 'T', seguridadSocialArlStorageId: heredado, seguridadSocialArlFileName: 'arl.pdf' })
    const nuevo = await ctx.storage.store(new Blob(['%PDF nuevo'], { type: 'application/pdf' }))
    return { rondaId, rpA, fichaId, heredado, nuevo }
  })
  return { t, ...ids, userA: t.withIdentity({ subject: 'user-a' }), staff: t.withIdentity(staff) }
}

const acompanante = (extra: Record<string, unknown>) => ({ sortOrder: 1, nombreCompleto: 'Ana', documentoIdentidad: '1', rol: 'T', ...extra })

describe('fichas: PDF de seguridad social y ARL', () => {
  test('conserva el storageId heredado y rechaza uno nuevo', async () => {
    const { t, fichaId, heredado, nuevo, userA } = await preparar()
    await userA.mutation(api.fichas.index.replaceAcompanantes, { fichaId, items: [acompanante({ seguridadSocialArlStorageId: heredado, seguridadSocialArlFileName: 'arl.pdf' })] })
    const filas = await t.run((ctx) => ctx.db.query('fichasAcompanantes').collect())
    expect(filas).toHaveLength(1)
    expect(filas[0].seguridadSocialArlStorageId).toBe(heredado)

    await expect(
      userA.mutation(api.fichas.index.replaceAcompanantes, { fichaId, items: [acompanante({ seguridadSocialArlStorageId: nuevo })] }),
    ).rejects.toThrow(/Google Drive/)
    expect((await t.run((ctx) => ctx.db.query('fichasAcompanantes').collect()))[0].seguridadSocialArlStorageId).toBe(heredado)
  })
})

describe('SGC', () => {
  test('el definitivo de un recurso Drive no acepta un storageId nuevo', async () => {
    const { t, rondaId, nuevo, staff: s } = await preparar()
    const recursoId = await t.run((ctx) =>
      ctx.db.insert('sgcDriveRecursos', {
        rondaId, parentId: null, proveedor: 'google_drive', tipo: 'archivo', codigo: 'F-PSEA-20', nombre: 'Rotulado', fase: null, formatoRelacionado: 'F-PSEA-20',
        documentoSgcId: null, documentoSgcVersionId: null, evidenciaSerieId: null, critico: true, bloqueaCierre: false, usadoEnRonda: false, publicaParticipante: false,
        driveFileId: null, driveFolderId: null, webUrl: null, templateUrl: null, definitivo: null, estado: 'pendiente', notas: null,
        createdAt: 0, createdBy: 'seed', updatedAt: 0, updatedBy: 'seed',
      }),
    )
    await expect(
      s.mutation(api.sgc.index.upsertDriveRecurso, {
        recursoId, rondaId, parentId: null, codigo: 'F-PSEA-20', nombre: 'Rotulado', fase: null, tipo: 'archivo', formatoRelacionado: 'F-PSEA-20',
        webUrl: null, templateUrl: null, notas: null, definitivo: { storageId: nuevo, fileName: 'r.pdf', contentType: 'application/pdf', size: 10, tipo: 'pdf' },
      }),
    ).rejects.toThrow(/Google Drive/)
  })

  test('una versión de documento SGC no acepta storageId', async () => {
    const { t, nuevo, staff: s } = await preparar()
    const documentoId = await t.run((ctx) =>
      ctx.db.insert('documentosSgc', { codigo: 'P-PSEA-99', nombre: 'Doc', proceso: 'PT', tipo: 'procedimiento', estado: 'vigente', propietario: 'Calaire', criticidad: 'media', createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's' }),
    )
    await expect(
      s.mutation(api.sgc.index.registrarDocumentoSgcVersion, {
        documentoId, fechaVigencia: null, resumenCambios: 'Cambio', storageId: nuevo, fileName: 'd.pdf', contentType: 'application/pdf', size: 10, hash: null,
      }),
    ).rejects.toThrow(/Google Drive/)
    expect(await t.run((ctx) => ctx.db.query('documentoSgcVersiones').collect())).toHaveLength(0)
  })

  test('la API de agentes ya no registra evidencias con storageId', async () => {
    const { t, rondaId, nuevo } = await preparar()
    const apiKey = 'k'.repeat(40)
    const serieId = await t.run(async (ctx) => {
      const claimId = await ctx.db.insert('agentAuthClaims', { claimTokenHash: 'c', claimViewTokenHash: 'v', email: 'agent@lab.test', status: 'claimed', claimExpiresAt: Date.now() + 1e6, scopes: ['calaire.agent.admin'], createdAt: 0, updatedAt: 0 })
      await ctx.db.insert('agentApiKeys', { apiKeyHash: await sha256(apiKey), claimId, email: 'agent@lab.test', scopes: ['calaire.agent.admin'], expiresAt: Date.now() + 1e6, createdAt: 0 })
      return ctx.db.insert('sgcEvidenciaSeries', { rondaId, formato: 'F-PSEA-20', seccion: null, nombre: 'F20', requerida: true, publicaParticipante: false, createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's' })
    })
    await expect(
      t.mutation(api.agent.index.registrarEvidenciaVersion, { apiKey, serieId, storageId: nuevo, fileName: 'e.pdf', contentType: 'application/pdf', size: 10, hash: null }),
    ).rejects.toThrow(/Google Drive/)
    expect(await t.run((ctx) => ctx.db.query('sgcEvidenciaVersiones').collect())).toHaveLength(0)
  })
})

describe('certificados', () => {
  afterEach(() => vi.unstubAllEnvs())

  test('sin Drive configurado en Convex el certificado queda fallido y no se guarda en Convex Storage', async () => {
    for (const nombre of ['GOOGLE_DRIVE_ROOT_FOLDER_ID', 'GOOGLE_DRIVE_CLIENT_EMAIL', 'GOOGLE_DRIVE_PRIVATE_KEY', 'GOOGLE_DRIVE_AUTH_MODE']) vi.stubEnv(nombre, '')
    const { t, rondaId, rpA } = await preparar()
    const certificateId: Id<'ptCertificados'> = await t.run((ctx) =>
      ctx.db.insert('ptCertificados', { rondaId, rondaParticipanteId: rpA, estado: 'pendiente', storageId: null, error: null, intentos: 0, createdAt: 0, createdBy: 's', updatedAt: 0 }),
    )
    const antes = await t.run((ctx) => ctx.db.system.query('_storage').collect())
    await t.action(internal.pt.certificate_generation.generate, { certificateId })
    const fila = await t.run((ctx) => ctx.db.get(certificateId))
    expect(fila).toMatchObject({ estado: 'fallido', storageId: null })
    expect(fila?.error).toMatch(/Google Drive no está configurado en Convex/)
    expect(await t.run((ctx) => ctx.db.system.query('_storage').collect())).toHaveLength(antes.length)
  })
})
