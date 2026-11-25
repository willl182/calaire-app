// @vitest-environment edge-runtime

import { convexTest } from 'convex-test'
import { describe, expect, test } from 'vitest'
import { api } from './_generated/api'
import type { Id } from './_generated/dataModel'
import schema from './schema'

// Precondición única del cierre (decisión 17): ninguna entrada que escribe `cerrada` puede
// cerrar sin la aprobación vigente de EVID-CIERRE. Se prueba cada entrada con la aprobación
// ausente, retirada y vigente.

const modules = import.meta.glob('./**/*.ts')
delete modules['./sgc-cierre.test.ts']

const adminIdentity = { subject: 'admin-sgc', email: 'admin@calaire.test', role: 'admin' }
const API_KEY = 'c'.repeat(40)

async function sha256(value: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

const nuevaPrueba = () => convexTest(schema, modules)
type T = ReturnType<typeof nuevaPrueba>

/**
 * Ronda en documentación pendiente con todo el checklist cumplido: un cupo reclamado con
 * ficha enviada, plan y revisión finalizados con snapshot, evidencias F-08/09/10 vigentes,
 * F-12 justificado y todos los documentos del expediente diligenciados con enlace.
 */
async function sembrarRondaLista(t: T, estado: 'activa' | 'documentacion_pendiente' = 'documentacion_pendiente') {
  const admin = t.withIdentity(adminIdentity)
  const now = Date.now()
  const rondaId = await t.run(async (ctx) => {
    const id = await ctx.db.insert('rondas', { codigo: `R-CIERRE-${now}`, nombre: 'Ronda cierre', estado, createdAt: now })
    const participante = await ctx.db.insert('rondaParticipantes', {
      rondaId: id,
      workosUserId: 'user_01PARTICIPANTE0001',
      email: 'lab@calaire.test',
      invitadoAt: now,
      claimedAt: now,
      participantProfile: 'member',
      participantCode: 'P01',
      replicateCode: 2,
    })
    await ctx.db.insert('fichasRegistro', {
      rondaParticipanteId: participante,
      estacionamiento: false,
      decDatosCorrectos: true,
      decAceptaCondiciones: true,
      decCompromisos: true,
      decFirmaAutorizada: true,
      estado: 'enviado',
      createdAt: now,
      updatedAt: now,
    })
    const base = { createdAt: now, createdBy: 'admin', updatedAt: now, updatedBy: 'admin' }
    const plan = await ctx.db.insert('sgcPlanRonda', { rondaId: id, estado: 'finalizado', bloques: {}, camposEstructurados: {}, ...base })
    await ctx.db.insert('sgcRegistroSnapshots', { rondaId: id, tipoRegistro: 'plan_ronda', registroId: String(plan), version: 1, payload: {}, createdAt: now, createdBy: 'admin' })
    const revision = await ctx.db.insert('sgcRevisionDatos', { rondaId: id, estado: 'finalizado', checks: {}, metricas: {}, finalizadoAt: now, finalizadoBy: 'admin', ...base })
    await ctx.db.insert('sgcRegistroSnapshots', { rondaId: id, tipoRegistro: 'revision_datos', registroId: String(revision), version: 1, payload: {}, createdAt: now, createdBy: 'admin' })
    for (const formato of ['F-PSEA-08', 'F-PSEA-09', 'F-PSEA-10']) {
      const serieId = await ctx.db.insert('sgcEvidenciaSeries', { rondaId: id, formato, nombre: formato, requerida: true, publicaParticipante: false, ...base })
      await ctx.db.insert('sgcEvidenciaVersiones', { serieId, rondaId: id, version: 1, estado: 'vigente', fileName: `${formato}.pdf`, contentType: 'application/pdf', size: 10, ...base })
    }
    await ctx.db.insert('sgcJustificaciones', { rondaId: id, formato: 'F-PSEA-12', alcance: 'ronda', razon: 'Sin ítems PT en la prueba.', estado: 'vigente', ...base })
    return id
  })
  await admin.mutation(api.sgc.index.actualizarExpediente, { rondaId })
  await t.run(async (ctx) => {
    const recursos = await ctx.db.query('sgcDriveRecursos').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).collect()
    for (const recurso of recursos) {
      if (recurso.tipo === 'carpeta') continue
      await ctx.db.patch(recurso._id, { estado: 'diligenciado', webUrl: `https://drive.google.com/${recurso.codigo}` })
    }
  })
  return { rondaId, admin }
}

async function sembrarAgente(t: T) {
  const apiKeyHash = await sha256(API_KEY)
  await t.run(async (ctx) => {
    const claimId = await ctx.db.insert('agentAuthClaims', {
      claimTokenHash: 'c', claimViewTokenHash: 'v', email: 'agent@lab.test', status: 'claimed', claimExpiresAt: Date.now() + 1e6,
      scopes: ['calaire.agent.admin'], createdAt: Date.now(), updatedAt: Date.now(),
    })
    await ctx.db.insert('agentApiKeys', {
      apiKeyHash, claimId, email: 'agent@lab.test', scopes: ['calaire.agent.admin'], expiresAt: Date.now() + 1e6, createdAt: Date.now(),
    })
  })
}

type Entrada = { nombre: string; cerrar: (t: T, rondaId: Id<'rondas'>) => Promise<unknown> }

const ENTRADAS: Entrada[] = [
  { nombre: 'panel SGC', cerrar: (t, rondaId) => t.withIdentity(adminIdentity).mutation(api.sgc.index.transitionRondaToCerrada, { rondaId }) },
  { nombre: 'rondas.transitionRondaEstado', cerrar: (t, id) => t.withIdentity(adminIdentity).mutation(api.rondas.index.transitionRondaEstado, { id, nextState: 'cerrada' }) },
  { nombre: 'rondas.updateRondaEstado', cerrar: (t, id) => t.withIdentity(adminIdentity).mutation(api.rondas.index.updateRondaEstado, { id, estado: 'cerrada' }) },
  { nombre: 'agente.updateRondaEstado', cerrar: (t, id) => t.mutation(api.agent.index.updateRondaEstado, { apiKey: API_KEY, id, estado: 'cerrada' }) },
  { nombre: 'agente.transitionRondaToCerrada', cerrar: (t, rondaId) => t.mutation(api.agent.index.transitionRondaToCerrada, { apiKey: API_KEY, rondaId }) },
]

async function estadoRonda(t: T, rondaId: Id<'rondas'>) {
  return t.run(async (ctx) => (await ctx.db.get(rondaId))?.estado)
}

describe('cierre: aprobación vigente de EVID-CIERRE en todas las entradas', () => {
  for (const entrada of ENTRADAS) {
    test(`${entrada.nombre}: sin aprobación no cierra`, async () => {
      const t = nuevaPrueba()
      await sembrarAgente(t)
      const { rondaId } = await sembrarRondaLista(t)
      await expect(entrada.cerrar(t, rondaId)).rejects.toThrow(/EVID-CIERRE: falta la aprobación/)
      expect(await estadoRonda(t, rondaId)).toBe('documentacion_pendiente')
    })

    test(`${entrada.nombre}: con la aprobación retirada no cierra`, async () => {
      const t = nuevaPrueba()
      await sembrarAgente(t)
      const { rondaId, admin } = await sembrarRondaLista(t)
      await admin.mutation(api.sgc.index.aprobarDocumentoExpediente, { rondaId, codigo: 'EVID-CIERRE', aprobado: true })
      await admin.mutation(api.sgc.index.aprobarDocumentoExpediente, { rondaId, codigo: 'EVID-CIERRE', aprobado: false })
      await expect(entrada.cerrar(t, rondaId)).rejects.toThrow(/EVID-CIERRE: falta la aprobación/)
      expect(await estadoRonda(t, rondaId)).toBe('documentacion_pendiente')
    })

    test(`${entrada.nombre}: con la aprobación vigente cierra`, async () => {
      const t = nuevaPrueba()
      await sembrarAgente(t)
      const { rondaId, admin } = await sembrarRondaLista(t)
      await admin.mutation(api.sgc.index.aprobarDocumentoExpediente, { rondaId, codigo: 'EVID-CIERRE', aprobado: true })
      await entrada.cerrar(t, rondaId)
      expect(await estadoRonda(t, rondaId)).toBe('cerrada')
    })
  }

  test('aprobar EVID-CIERRE no depende de su propia aprobación (sin dependencia circular)', async () => {
    const t = nuevaPrueba()
    const { rondaId, admin } = await sembrarRondaLista(t)
    // EVID-CIERRE está sin aprobar y aun así se puede aprobar: no se cuenta como bloqueante de sí mismo.
    await expect(admin.mutation(api.sgc.index.aprobarDocumentoExpediente, { rondaId, codigo: 'EVID-CIERRE', aprobado: true })).resolves.toEqual({ aprobado: true })
  })

  test('con un bloqueante del checklist no se puede aprobar ni cerrar', async () => {
    const t = nuevaPrueba()
    const { rondaId, admin } = await sembrarRondaLista(t)
    await t.run(async (ctx) => {
      const plan = await ctx.db.query('sgcPlanRonda').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).first()
      await ctx.db.patch(plan!._id, { estado: 'borrador' })
    })
    await expect(admin.mutation(api.sgc.index.aprobarDocumentoExpediente, { rondaId, codigo: 'EVID-CIERRE', aprobado: true })).rejects.toThrow(/No se puede aprobar el cierre/)
    await expect(admin.mutation(api.sgc.index.transitionRondaToCerrada, { rondaId })).rejects.toThrow(/No se puede cerrar/)
  })

  test('pasar a documentación pendiente usa la misma regla en el panel y en las mutaciones de ronda', async () => {
    const t = nuevaPrueba()
    await sembrarAgente(t)
    const { rondaId } = await sembrarRondaLista(t, 'activa')
    await t.run(async (ctx) => {
      const plan = await ctx.db.query('sgcPlanRonda').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).first()
      await ctx.db.patch(plan!._id, { estado: 'borrador' })
    })
    const admin = t.withIdentity(adminIdentity)
    await expect(admin.mutation(api.rondas.index.transitionRondaEstado, { id: rondaId, nextState: 'documentacion_pendiente' })).rejects.toThrow(/documentación pendiente/)
    await expect(t.mutation(api.agent.index.transitionRondaToDocumentacionPendiente, { apiKey: API_KEY, rondaId })).rejects.toThrow(/documentación pendiente/)
    await t.run(async (ctx) => {
      const plan = await ctx.db.query('sgcPlanRonda').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).first()
      await ctx.db.patch(plan!._id, { estado: 'finalizado' })
    })
    await admin.mutation(api.sgc.index.transitionRondaToDocumentacionPendiente, { rondaId })
    expect(await estadoRonda(t, rondaId)).toBe('documentacion_pendiente')
  })
})
