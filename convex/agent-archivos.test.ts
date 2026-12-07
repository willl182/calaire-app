// @vitest-environment edge-runtime

import { convexTest } from 'convex-test'
import { describe, expect, test } from 'vitest'
import { api } from './_generated/api'
import schema from './schema'

// F4 (#6 y punto 3): evidencias SGC de la API de agentes en Drive.

const SERVIDOR = process.env.ARCHIVOS_SERVER_SECRET!
const modules = import.meta.glob('./**/*.ts')
delete modules['./agent-archivos.test.ts']

async function sha256(valor: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(valor))
  return Array.from(new Uint8Array(bytes)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function preparar(scopes = ['calaire.agent.admin']) {
  const t = convexTest(schema, modules)
  const apiKey = 'a'.repeat(40)
  const ids = await t.run(async (ctx) => {
    const rondaId = await ctx.db.insert('rondas', { codigo: 'R-AG', nombre: 'Ronda agente', estado: 'activa', createdAt: Date.now() })
    const claimId = await ctx.db.insert('agentAuthClaims', { claimTokenHash: 'c', claimViewTokenHash: 'v', email: 'agente@lab.test', status: 'claimed', claimExpiresAt: Date.now() + 1e6, scopes, createdAt: 0, updatedAt: 0 })
    await ctx.db.insert('agentApiKeys', { apiKeyHash: await sha256(apiKey), claimId, email: 'agente@lab.test', scopes, expiresAt: Date.now() + 1e6, createdAt: 0 })
    const serieId = await ctx.db.insert('sgcEvidenciaSeries', { rondaId, formato: 'F-PSEA-08', seccion: null, nombre: 'F08', requerida: true, publicaParticipante: false, createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's' })
    return { rondaId, serieId }
  })
  return { t, apiKey, ...ids }
}

const meta = { nombre: 'evidencia.pdf', mimeType: 'application/pdf', tamano: 20 }

describe('API de agentes: evidencias en Drive', () => {
  test('flujo completo: pendiente → Drive → versión vigente con archivoId; descarga por la propia API', async () => {
    const { t, apiKey, serieId } = await preparar()
    const { archivoId, rondaCodigo } = await t.mutation(api.agent.index.crearArchivoEvidencia, { servidor: SERVIDOR, apiKey, serieId, ...meta })
    expect(rondaCodigo).toBe('R-AG')
    const versionId = await t.mutation(api.agent.index.registrarEvidenciaArchivo, {
      servidor: SERVIDOR, apiKey, serieId, archivoId, driveFileId: 'drive-evidencia-01', driveFolderId: 'carpeta', tamano: 20, hash: 'abc',
    })
    const version = await t.run((ctx) => ctx.db.get(versionId))
    expect(version).toMatchObject({ archivoId, storageId: null, estado: 'vigente', fileName: 'evidencia.pdf', size: 20 })
    expect(await t.run((ctx) => ctx.db.get(archivoId))).toMatchObject({ estado: 'activo', entidadId: versionId, subidoPor: 'agente:agente@lab.test' })
    expect(await t.query(api.agent.index.getDownloadUrl, { apiKey, evidenciaVersionId: versionId })).toBe(`/agent/v1/sgc/evidencias/${versionId}/archivo`)
    expect(await t.query(api.agent.index.accesoEvidencia, { servidor: SERVIDOR, apiKey, evidenciaVersionId: versionId })).toMatchObject({ archivoId, driveFileId: 'drive-evidencia-01', nombre: 'evidencia.pdf' })
  })

  test('auditoría interna conserva la descarga de evidencias retiradas en Drive y Storage', async () => {
    const { t, apiKey, serieId, rondaId } = await preparar()
    const args = { servidor: SERVIDOR, apiKey, serieId }
    const { archivoId } = await t.mutation(api.agent.index.crearArchivoEvidencia, { ...args, ...meta })
    const vigente = await t.mutation(api.agent.index.registrarEvidenciaArchivo, {
      ...args, archivoId, driveFileId: 'drive-evidencia-01', driveFolderId: 'carpeta', tamano: 20, hash: null,
    })
    const siguiente = await t.mutation(api.agent.index.crearArchivoEvidencia, { ...args, ...meta })
    const nueva = await t.mutation(api.agent.index.registrarEvidenciaArchivo, {
      ...args, archivoId: siguiente.archivoId, driveFileId: 'drive-evidencia-02', driveFolderId: 'carpeta', tamano: 20, hash: null,
    })
    expect(await t.run((ctx) => ctx.db.get(vigente))).toMatchObject({ estado: 'reemplazada', version: 1 })
    expect(await t.run((ctx) => ctx.db.get(nueva))).toMatchObject({ estado: 'vigente', version: 2 })
    const audit = await t.run((ctx) => ctx.db.query('sgcAuditLog').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).collect())
    expect(audit.map((row) => [row.evento, row.targetId])).toEqual([
      ['sgc.evidencia.version_registrada', vigente], ['sgc.evidencia.version_registrada', nueva],
    ])
    const heredada = await t.run(async (ctx) => {
      await ctx.db.patch(vigente, { estado: 'retirada' })
      const storageId = await ctx.storage.store(new Blob(['%PDF-'], { type: 'application/pdf' }))
      return ctx.db.insert('sgcEvidenciaVersiones', {
        serieId, rondaId, storageId, version: 0, estado: 'retirada', fileName: 'vieja.pdf', contentType: 'application/pdf', size: 5,
        createdAt: 0, createdBy: 's', updatedAt: 0, updatedBy: 's',
      })
    })
    for (const evidenciaVersionId of [vigente, heredada]) {
      expect(await t.query(api.agent.index.getDownloadUrl, { apiKey, evidenciaVersionId })).toBe(`/agent/v1/sgc/evidencias/${evidenciaVersionId}/archivo`)
      const acceso = await t.query(api.agent.index.accesoEvidencia, { servidor: SERVIDOR, apiKey, evidenciaVersionId })
      expect(acceso?.proveedor).toBe(evidenciaVersionId === vigente ? 'drive' : 'convex')
    }
  })

  test('con API key pero sin el secreto de servidor: rechazado (no puede registrar un driveFileId arbitrario ni leerlo)', async () => {
    const { t, apiKey, serieId } = await preparar()
    await expect(t.mutation(api.agent.index.crearArchivoEvidencia, { servidor: '', apiKey, serieId, ...meta })).rejects.toThrow(/reservada al servidor/)
    const { archivoId } = await t.mutation(api.agent.index.crearArchivoEvidencia, { servidor: SERVIDOR, apiKey, serieId, ...meta })
    await expect(t.mutation(api.agent.index.registrarEvidenciaArchivo, { servidor: 'x'.repeat(40), apiKey, serieId, archivoId, driveFileId: 'drive-ajeno-0001', driveFolderId: 'c', tamano: 20, hash: null })).rejects.toThrow(/reservada al servidor/)
    const versionId = await t.mutation(api.agent.index.registrarEvidenciaArchivo, { servidor: SERVIDOR, apiKey, serieId, archivoId, driveFileId: 'drive-evidencia-01', driveFolderId: 'c', tamano: 20, hash: null })
    await expect(t.query(api.agent.index.accesoEvidencia, { servidor: '', apiKey, evidenciaVersionId: versionId })).rejects.toThrow(/reservada al servidor/)
  })

  test('mismos scopes que el resto de la API: sin calaire.agent.admin o con API key inválida, rechazado', async () => {
    const { t, apiKey, serieId } = await preparar(['calaire.agent.read'])
    await expect(t.mutation(api.agent.index.crearArchivoEvidencia, { servidor: SERVIDOR, apiKey, serieId, ...meta })).rejects.toThrow(/Scope/)
    await expect(t.mutation(api.agent.index.crearArchivoEvidencia, { servidor: SERVIDOR, apiKey: 'b'.repeat(40), serieId, ...meta })).rejects.toThrow(/API key invalida/)
  })

  test('valida tipo, tamaño y que el tamaño confirmado sea el declarado', async () => {
    const { t, apiKey, serieId } = await preparar()
    await expect(t.mutation(api.agent.index.crearArchivoEvidencia, { servidor: SERVIDOR, apiKey, serieId, ...meta, mimeType: 'text/html' })).rejects.toThrow(/Tipo de archivo/)
    await expect(t.mutation(api.agent.index.crearArchivoEvidencia, { servidor: SERVIDOR, apiKey, serieId, ...meta, tamano: 11 * 1024 * 1024 })).rejects.toThrow(/10 MB/)
    const { archivoId } = await t.mutation(api.agent.index.crearArchivoEvidencia, { servidor: SERVIDOR, apiKey, serieId, ...meta })
    await expect(t.mutation(api.agent.index.registrarEvidenciaArchivo, { servidor: SERVIDOR, apiKey, serieId, archivoId, driveFileId: 'drive-evidencia-01', driveFolderId: 'c', tamano: 21, hash: null })).rejects.toThrow(/no coincide/)
    await t.mutation(api.agent.index.descartarArchivoEvidencia, { servidor: SERVIDOR, apiKey, archivoId })
    expect((await t.run((ctx) => ctx.db.get(archivoId)))?.estado).toBe('retirado')
  })
})

test('las consultas de rondas para el equipo, los participantes y los agentes omiten la carpeta de certificados', async () => {
  const { t, apiKey, rondaId } = await preparar()
  await t.run(async (ctx) => {
    await ctx.db.patch(rondaId, { certificadosDriveFolderId: 'infra-certificados' })
    await ctx.db.insert('rondaParticipantes', {
      rondaId, workosUserId: 'participante', email: 'lab@test.example', invitadoAt: Date.now(), participantProfile: 'member',
    })
  })
  const participante = t.withIdentity({ subject: 'participante' })
  const admin = t.withIdentity({ subject: 'equipo', role: 'admin' })
  const respuestas: unknown[] = await Promise.all([
    admin.query(api.rondas.index.getRonda, { id: rondaId }),
    participante.query(api.rondas.index.getRondaByCodigo, { codigo: 'R-AG' }),
    admin.query(api.rondas.index.listRondas, {}),
    participante.query(api.rondas.index.listRondasParticipante, {}),
    t.query(api.agent.index.getRonda, { apiKey, id: rondaId }),
    t.query(api.agent.index.getRondaByCodigo, { apiKey, codigo: 'R-AG' }),
    t.query(api.agent.index.listRondas, { apiKey }),
  ])
  const [panel, panelAgente, expedientes] = await Promise.all([
    admin.query(api.sgc.index.getPanelSgc, { rondaId }),
    t.query(api.agent.index.getPanelSgc, { apiKey, rondaId }),
    admin.query(api.sgc.index.listExpedientesSgc, {}),
  ])
  expect(expedientes).toHaveLength(1)
  respuestas.push(panel?.ronda ?? null, panelAgente?.ronda ?? null, expedientes[0].ronda)
  for (const respuesta of respuestas) {
    const filas = Array.isArray(respuesta) ? respuesta : [respuesta]
    expect(filas).toHaveLength(1)
    expect(filas[0]).toMatchObject({ _id: rondaId, codigo: 'R-AG' })
    expect(filas[0]).not.toHaveProperty('certificadosDriveFolderId')
  }
})
