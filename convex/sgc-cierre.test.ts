// @vitest-environment edge-runtime

import { convexTest } from 'convex-test'
import { describe, expect, test, vi } from 'vitest'
import { api } from './_generated/api'
import type { Id } from './_generated/dataModel'
import schema from './schema'
import { tieneEvaluacionNativa } from './_lib/sgc/expediente'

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

/** Prepara los hechos nativos y diligencia los recursos manuales mediante el API público. */
async function sembrarRondaLista(t: T, estado: 'activa' | 'documentacion_pendiente' = 'documentacion_pendiente') {
  const admin = t.withIdentity(adminIdentity)
  const now = Date.now()
  // Una ronda nueva no puede nacer en documentación pendiente: se crea activa y, si la prueba
  // parte de documentación pendiente, se coloca directamente en ese estado.
  const rondaId = await admin.mutation(api.rondas.index.createRonda, { codigo: 'R-CIERRE', nombre: 'Ronda cierre', estado: 'activa' })
  if (estado === 'documentacion_pendiente') await t.run((ctx) => ctx.db.patch(rondaId, { estado }))
  await admin.mutation(api.rondas.index.addContaminante, { rondaId, contaminante: 'CO', niveles: 1, replicas: 2 })
  const participante = await admin.mutation(api.rondas.index.addParticipante, {
    rondaId, workosUserId: 'user_01PARTICIPANTE0001', email: 'lab@calaire.test', participantProfile: 'member', participantCode: 'P01',
  })
  await admin.mutation(api.rondas.index.addParticipante, {
    rondaId, workosUserId: 'pendiente:sin-reclamar', email: 'pendiente@calaire.test', participantProfile: 'member', participantCode: 'P02',
  })
  await t.run(async (ctx) => {
    // Datos de una ficha enviada y de los flujos de archivos, sin almacenamiento ni Drive reales.
    const fichaId = await ctx.db.insert('fichasRegistro', {
      rondaParticipanteId: participante,
      estacionamiento: false, decDatosCorrectos: true, decAceptaCondiciones: true,
      decCompromisos: true, decFirmaAutorizada: true, estado: 'enviado', createdAt: now, updatedAt: now,
    })
    await ctx.db.insert('fichasInstrumentos', {
      fichaId, sortOrder: 0, equipo: 'Calibrador', marcaModelo: 'Modelo', numeroSerie: 'S1', cantidad: 1,
    })
    const archivoId = await ctx.db.insert('archivos', {
      proveedor: 'drive', driveFileId: 'drive-informe', nombre: 'informe.pdf', mimeType: 'application/pdf', tamano: 10,
      rondaId, visibilidad: 'participante', estado: 'activo', subidoPor: adminIdentity.subject, subidoAt: now,
    })
    const base = { rondaId, createdAt: now, createdBy: 'admin', updatedAt: now, updatedBy: 'admin' }
    await ctx.db.insert('sgcActasInicio', {
      ...base, fecha: '2026-12-01', lugar: 'Calaire', textoInicio: '', estado: 'pdf_firmado_cargado',
      pdfArchivoId: archivoId, publicaParticipante: false,
    })
    await ctx.db.insert('sgcInstrumentosRonda', { ...base, estado: 'validado', revision: 1 })
    await ctx.db.insert('ptEvaluaciones', {
      rondaId, estado: estado === 'activa' ? 'borrador_validado' : 'publicada',
      informeArchivoId: archivoId, updatedAt: now, updatedBy: 'admin',
    })
  })
  await admin.mutation(api.sgc.index.actualizarExpediente, { rondaId })
  await admin.mutation(api.sgc.index.createHitoRonda, {
    rondaId, codigo: 'INICIO_RONDA', nombre: 'Inicio', fase: 'ejecucion', fechaObjetivo: '2026-12-01',
    fechaReal: '2026-12-01', estado: 'completado', responsable: 'Calaire', visibleParticipante: true,
    bloqueaCierre: true, formatoRelacionado: 'F-PSEA-19', notas: null,
  })
  await admin.mutation(api.sgc.index.createOrUpdatePlanRonda, { rondaId, bloques: {}, camposEstructurados: {} })
  await admin.mutation(api.sgc.index.finalizarPlanRonda, { rondaId })
  await admin.mutation(api.sgc.index.createOrUpdateRevisionDatos, { rondaId, checks: {}, metricas: {} })
  await admin.mutation(api.sgc.index.finalizarRevisionDatos, { rondaId })
  for (const formato of ['F-PSEA-08', 'F-PSEA-09', 'F-PSEA-10'] as const) {
    const serieId = await admin.mutation(api.sgc.index.createEvidenciaSeries, {
      rondaId, formato, nombre: formato, requerida: true, publicaParticipante: false, seccion: null,
    })
    const archivoId = await t.run((ctx) => ctx.db.insert('archivos', {
      proveedor: 'drive', driveFileId: `drive-${formato}`, nombre: `${formato}.pdf`, mimeType: 'application/pdf', tamano: 10,
      rondaId, visibilidad: 'interna', estado: 'activo', subidoPor: adminIdentity.subject, subidoAt: now,
    }))
    await admin.mutation(api.sgc.index.registrarEvidenciaVersion, {
      serieId, archivoId, fileName: `${formato}.pdf`, contentType: 'application/pdf', size: 10, hash: null,
    })
  }
  await admin.mutation(api.sgc.index.upsertJustificacion, {
    rondaId, formato: 'F-PSEA-12', alcance: 'ronda', razon: 'Sin ítems PT en la prueba.',
  })
  const { recursos } = await admin.query(api.sgc.index.getDriveTree, { rondaId })
  for (const recurso of recursos) {
    if (recurso.tipo === 'carpeta' || tieneEvaluacionNativa(recurso.codigo) || recurso.politica.obligatoriedad !== 'obligatorio') continue
    if (recurso.codigo === 'F-PSEA-20') {
      const archivoId = await t.run((ctx) => ctx.db.insert('archivos', {
        proveedor: 'drive', driveFileId: 'drive-rotulado', nombre: 'rotulado.pdf', mimeType: 'application/pdf', tamano: 10,
        rondaId, visibilidad: 'interna', estado: 'activo', subidoPor: adminIdentity.subject, subidoAt: now,
      }))
      await admin.mutation(api.sgc.index.upsertDriveRecurso, {
        rondaId, recursoId: recurso._id, parentId: recurso.parentId, codigo: recurso.codigo, nombre: recurso.nombre,
        tipo: recurso.tipo, fase: recurso.fase ?? null, formatoRelacionado: recurso.formatoRelacionado ?? null,
        webUrl: null, definitivo: { archivoId, tipo: 'archivo' },
      })
      // La Ola F habilita la confirmación por mutación para archivoId. Aquí se siembra el estado resultante.
      await t.run((ctx) => ctx.db.patch(recurso._id, { usadoEnRonda: true, estado: 'diligenciado' }))
      continue
    }
    await admin.mutation(api.sgc.index.upsertDriveRecurso, {
      rondaId, recursoId: recurso._id, parentId: recurso.parentId, codigo: recurso.codigo, nombre: recurso.nombre,
      tipo: recurso.tipo, fase: recurso.fase ?? null, formatoRelacionado: recurso.formatoRelacionado ?? null,
      webUrl: `https://docs.google.com/document/d/${recurso.codigo}/edit`, templateUrl: null, notas: null,
    })
    await admin.mutation(api.sgc.index.actualizarEstadoDriveRecurso, { recursoId: recurso._id, estado: 'diligenciado', notas: null })
  }
  await admin.mutation(api.sgc.index.aprobarDocumentoExpediente, { rondaId, codigo: 'F-PSEA-05', aprobado: true })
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

type Operacion = (t: T, rondaId: Id<'rondas'>) => Promise<unknown>
type Entrada = { nombre: string; pasarADocumentacion: Operacion; cerrar: Operacion }

const ENTRADAS: Entrada[] = [
  {
    nombre: 'panel SGC',
    pasarADocumentacion: (t, rondaId) => t.withIdentity(adminIdentity).mutation(api.sgc.index.transitionRondaToDocumentacionPendiente, { rondaId }),
    cerrar: (t, rondaId) => t.withIdentity(adminIdentity).mutation(api.sgc.index.transitionRondaToCerrada, { rondaId }),
  },
  {
    nombre: 'rondas.transitionRondaEstado',
    pasarADocumentacion: (t, id) => t.withIdentity(adminIdentity).mutation(api.rondas.index.transitionRondaEstado, { id, nextState: 'documentacion_pendiente' }),
    cerrar: (t, id) => t.withIdentity(adminIdentity).mutation(api.rondas.index.transitionRondaEstado, { id, nextState: 'cerrada' }),
  },
  {
    nombre: 'rondas.updateRondaEstado',
    pasarADocumentacion: (t, id) => t.withIdentity(adminIdentity).mutation(api.rondas.index.updateRondaEstado, { id, estado: 'documentacion_pendiente' }),
    cerrar: (t, id) => t.withIdentity(adminIdentity).mutation(api.rondas.index.updateRondaEstado, { id, estado: 'cerrada' }),
  },
  {
    nombre: 'agente.updateRondaEstado',
    pasarADocumentacion: (t, id) => t.mutation(api.agent.index.updateRondaEstado, { apiKey: API_KEY, id, estado: 'documentacion_pendiente' }),
    cerrar: (t, id) => t.mutation(api.agent.index.updateRondaEstado, { apiKey: API_KEY, id, estado: 'cerrada' }),
  },
  {
    nombre: 'transición documental del agente',
    pasarADocumentacion: (t, rondaId) => t.mutation(api.agent.index.transitionRondaToDocumentacionPendiente, { apiKey: API_KEY, rondaId }),
    cerrar: (t, rondaId) => t.mutation(api.agent.index.transitionRondaToCerrada, { apiKey: API_KEY, rondaId }),
  },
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

  test('de activa a cerrada con un cupo sin reclamar y documentos nativos sin enlace', async () => {
    vi.useFakeTimers()
    try {
      const t = nuevaPrueba()
      const { rondaId, admin } = await sembrarRondaLista(t, 'activa')
      const consulta = () => admin.query(api.sgc.index.getAvanceExpediente, { rondaId })
      const antes = await consulta()
      expect(antes.cierre.paraDocumentacionPendiente).toEqual([])
      expect(antes.cierre.avisosDocumentacionPendiente.map(({ codigo }) => codigo)).toEqual(['EVID-ENVIO'])
      expect(antes.cierre.paraAprobar.map((item) => item.codigo)).toEqual(['EVID-ENVIO'])
      const rotulado = antes.items.find((item) => item.codigo === 'F-PSEA-20')
      expect(rotulado).toMatchObject({ estado: 'completo', nivel: null })
      const panel = await admin.query(api.sgc.index.getPanelSgc, { rondaId })
      expect(panel?.driveCierre.pendientesCriticos.some((motivo) => motivo.includes('F-PSEA-20'))).toBe(false)
      const { recursos } = await admin.query(api.sgc.index.getDriveTree, { rondaId })
      const nativos = ['F-PSEA-03', 'F-PSEA-04', 'F-PSEA-05', 'F-PSEA-06', 'F-PSEA-13',
        'F-PSEA-19', 'F-PSEA-21', 'EVID-COM', 'EVID-ENVIO', 'EVID-CIERRE']
      for (const codigo of nativos) {
        const recurso = recursos.find((r) => r.codigo === codigo)!
        expect(recurso.webUrl).toBeFalsy()
        expect(recurso.estado).not.toBe('diligenciado')
      }
      expect(recursos.find((r) => r.codigo === 'F-PSEA-20')).toMatchObject({
        webUrl: null, usadoEnRonda: true, definitivo: { archivoId: expect.any(String) },
      })
      await admin.mutation(api.sgc.index.transitionRondaToDocumentacionPendiente, { rondaId })
      expect(await estadoRonda(t, rondaId)).toBe('documentacion_pendiente')
      await admin.mutation(api.pt.scores.publicarResultados, { rondaId })
      await t.finishAllScheduledFunctions(vi.runAllTimers)

      const sinAprobacion = await consulta()
      expect(sinAprobacion.cierre.paraAprobar).toEqual([])
      expect(sinAprobacion.cierre.paraCerrar.map((item) => item.codigo)).toEqual(['EVID-CIERRE'])
      await admin.mutation(api.sgc.index.aprobarDocumentoExpediente, { rondaId, codigo: 'EVID-CIERRE', aprobado: true })
      const aprobado = await consulta()
      expect(aprobado.cierre.paraCerrar).toEqual([])
      expect(aprobado.porcentaje).toBe(100)
      await admin.mutation(api.sgc.index.transitionRondaToCerrada, { rondaId })
      expect(await estadoRonda(t, rondaId)).toBe('cerrada')
    } finally {
      vi.useRealTimers()
    }
  })

  test('el cierre indica destinos accionables y deduplica los pendientes documentales', async () => {
    const t = nuevaPrueba()
    const { rondaId, admin } = await sembrarRondaLista(t)
    await t.run(async (ctx) => {
      const rows = await Promise.all([
        ctx.db.query('sgcPlanRonda').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).first(),
        ctx.db.query('sgcRevisionDatos').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).first(),
        ctx.db.query('sgcHitosRonda').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).first(),
        ctx.db.query('fichasRegistro').first(),
      ])
      const [plan, revision, hito, ficha] = rows
      await ctx.db.patch(plan!._id, { estado: 'borrador' })
      await ctx.db.patch(revision!._id, { estado: 'borrador' })
      await ctx.db.patch(hito!._id, { estado: 'pendiente' })
      await ctx.db.patch(ficha!._id, { estado: 'borrador' })
      const participantes = await ctx.db.query('rondaParticipantes').withIndex('by_ronda', (q) => q.eq('rondaId', rondaId)).collect()
      for (const [index, participante] of participantes.entries()) {
        await ctx.db.patch(participante._id, { workosUserId: `pendiente:lab-${index}`, participantCode: 'DUP' })
      }
    })
    const { cierre } = await admin.query(api.sgc.index.getAvanceExpediente, { rondaId })
    const base = `/dashboard/rondas/${rondaId}`
    expect(cierre.paraAprobar).toEqual(expect.arrayContaining([
      expect.objectContaining({ codigo: 'F-PSEA-06', responsable: 'coordinador', destino: `${base}/sgc/f-psea-06` }),
      expect.objectContaining({ codigo: 'F-PSEA-05A', destino: `${base}/participantes` }),
      expect.objectContaining({ clave: 'cupos_reclamados', codigo: 'F-PSEA-05', destino: `${base}/participantes` }),
      expect.objectContaining({ clave: 'codigos_definitivos', codigo: 'F-PSEA-07', destino: `${base}/participantes` }),
      expect.objectContaining({ codigo: 'F-PSEA-13', destino: `${base}/sgc/f-psea-13` }),
      expect.objectContaining({ clave: 'hitos', destino: `${base}/sgc#hitos` }),
    ]))
    expect(cierre.paraAprobar.filter((item) => item.codigo === 'F-PSEA-06')).toHaveLength(1)
    expect(cierre.paraAprobar.filter((item) => item.codigo === 'F-PSEA-13')).toHaveLength(1)
  })

  test('el resumen SGC usa solo cupos reclamados y sus fichas, igual que el checklist de cierre', async () => {
    const t = nuevaPrueba()
    const { rondaId, admin } = await sembrarRondaLista(t)
    const resumen = async () => (await admin.query(api.sgc.index.listRondasSgcResumen, {})).find((ronda) => ronda._id === rondaId)!
    const estados = async () => (await resumen()).checklist
      .filter(({ codigo }) => codigo === 'F-PSEA-05' || codigo === 'F-PSEA-05A')
      .map(({ estado }) => estado)
    expect(await estados()).toEqual(['completo', 'completo'])
    expect((await resumen()).checklist.find(({ codigo }) => codigo === 'F-PSEA-05A')?.vinculo).toBe('1/1 fichas')

    const reclamadoId = await t.run(async (ctx) => {
      const ficha = (await ctx.db.query('fichasRegistro').first())!
      const participantes = await ctx.db.query('rondaParticipantes').withIndex('by_ronda', (q) => q.eq('rondaId', rondaId)).collect()
      const pendiente = participantes.find((p) => p.workosUserId.startsWith('pendiente:'))!
      await ctx.db.patch(ficha._id, { rondaParticipanteId: pendiente._id })
      return ficha.rondaParticipanteId
    })
    expect(await estados()).toEqual(['completo', 'pendiente'])
    expect((await resumen()).checklist.find(({ codigo }) => codigo === 'F-PSEA-05A')?.vinculo).toBe('0/1 fichas')

    await t.run((ctx) => ctx.db.patch(reclamadoId, { workosUserId: 'pendiente:lab' }))
    expect(await estados()).toEqual(['pendiente', 'pendiente'])
    for (const formato of ['F-PSEA-05', 'F-PSEA-05A'] as const) {
      await admin.mutation(api.sgc.index.upsertJustificacion, { rondaId, formato, alcance: 'ronda', razon: 'Cupos sin reclamar justificados.' })
    }
    expect(await estados()).toEqual(['completo', 'completo'])
  })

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
})

describe('paso a documentación pendiente en todas las entradas', () => {
  test.each(ENTRADAS)('$nombre: un pendiente documental permite avanzar e impide cerrar', async (entrada) => {
    const t = nuevaPrueba()
    await sembrarAgente(t)
    const { rondaId, admin } = await sembrarRondaLista(t, 'activa')
    const planId = await t.run(async (ctx) => {
      const plan = await ctx.db.query('sgcPlanRonda').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).first()
      const revision = await ctx.db.query('sgcRevisionDatos').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).first()
      await ctx.db.patch(plan!._id, { estado: 'borrador' })
      await ctx.db.patch(revision!._id, { estado: 'borrador' })
      return plan!._id
    })
    const { recursos } = await admin.query(api.sgc.index.getDriveTree, { rondaId })
    const salidas = recursos.find((recurso) => recurso.codigo === 'EVID-SALIDAS')!
    await admin.mutation(api.sgc.index.actualizarEstadoDriveRecurso, { recursoId: salidas._id, estado: 'creado', notas: null })

    await expect(entrada.pasarADocumentacion(t, rondaId)).rejects.toThrow(/documentación pendiente.*F-PSEA-06/)
    expect(await estadoRonda(t, rondaId)).toBe('activa')
    await t.run((ctx) => ctx.db.patch(planId, { estado: 'finalizado' }))

    const { cierre } = await admin.query(api.sgc.index.getAvanceExpediente, { rondaId })
    expect(cierre.paraDocumentacionPendiente).toEqual([])
    expect(cierre.avisosDocumentacionPendiente.map(({ codigo }) => codigo)).toEqual(['EVID-SALIDAS', 'F-PSEA-13', 'EVID-ENVIO'])
    await entrada.pasarADocumentacion(t, rondaId)
    expect(await estadoRonda(t, rondaId)).toBe('documentacion_pendiente')
    await expect(entrada.cerrar(t, rondaId)).rejects.toThrow(/No se puede cerrar.*EVID-SALIDAS.*F-PSEA-13.*EVID-ENVIO.*EVID-CIERRE/)
    expect(await estadoRonda(t, rondaId)).toBe('documentacion_pendiente')
  })
})

describe('bloqueos operativos del paso a documentación pendiente', () => {
  const codigosDefinitivos = {
    clave: 'codigos_definitivos', codigo: 'F-PSEA-07', motivo: 'Verifique que los códigos sean únicos y definitivos.',
  }
  const planFinalizado = {
    clave: 'plan_finalizado', codigo: 'F-PSEA-06', motivo: 'Finalice el plan de ronda y genere su copia de control.',
  }

  test.each([
    {
      nombre: 'participantes esperados',
      justificaciones: ['F-PSEA-05', 'F-PSEA-05A'],
      // Sin cupos, F-PSEA-07 también queda pendiente porque exige al menos uno.
      bloqueos: [{ clave: 'cupos_registrados', codigo: null, motivo: 'Debe identificar participantes esperados.' }, codigosDefinitivos],
      retirar: (t, rondaId) => t.run(async (ctx) => {
        const participantes = await ctx.db.query('rondaParticipantes').withIndex('by_ronda', (q) => q.eq('rondaId', rondaId)).collect()
        for (const participante of participantes) await ctx.db.delete(participante._id)
      }),
    },
    {
      nombre: 'F-PSEA-06 sin finalizar',
      bloqueos: [planFinalizado],
      retirar: (t, rondaId) => t.run(async (ctx) => {
        const plan = await ctx.db.query('sgcPlanRonda').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).first()
        await ctx.db.patch(plan!._id, { estado: 'borrador' })
      }),
    },
    {
      nombre: 'F-PSEA-06 finalizado sin copia de control',
      bloqueos: [planFinalizado],
      retirar: (t, rondaId) => t.run(async (ctx) => {
        const copias = await ctx.db.query('sgcRegistroSnapshots').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).collect()
        await ctx.db.delete(copias.find((copia) => copia.tipoRegistro === 'plan_ronda')!._id)
      }),
    },
    {
      nombre: 'F-PSEA-05 sin cupo reclamado',
      justificaciones: ['F-PSEA-05A'],
      bloqueos: [{
        clave: 'cupos_reclamados', codigo: 'F-PSEA-05',
        motivo: 'Debe haber al menos un cupo reclamado o una justificación F-PSEA-05.',
      }],
      retirar: (t) => t.run(async (ctx) => {
        const ficha = (await ctx.db.query('fichasRegistro').first())!
        await ctx.db.patch(ficha.rondaParticipanteId, { workosUserId: 'pendiente:lab' })
      }),
    },
    {
      nombre: 'F-PSEA-05A sin ficha enviada',
      bloqueos: [{
        clave: 'fichas_enviadas', codigo: 'F-PSEA-05A',
        motivo: 'Complete las fichas de los cupos reclamados o registre una justificación F-PSEA-05A.',
      }],
      retirar: (t) => t.run(async (ctx) => {
        const ficha = (await ctx.db.query('fichasRegistro').first())!
        await ctx.db.patch(ficha._id, { estado: 'borrador' })
      }),
    },
    {
      nombre: 'F-PSEA-07 con código provisional',
      bloqueos: [codigosDefinitivos],
      retirar: (t) => t.run(async (ctx) => {
        const ficha = (await ctx.db.query('fichasRegistro').first())!
        await ctx.db.patch(ficha.rondaParticipanteId, { participantCode: 'provisional-lab' })
      }),
    },
    {
      nombre: 'F-PSEA-12 sin envío final ni justificación',
      bloqueos: [{
        clave: 'envios_finales', codigo: 'F-PSEA-12',
        motivo: 'Complete los envíos finales o registre una justificación F-PSEA-12.',
      }],
      retirar: (t, rondaId) => t.run(async (ctx) => {
        const justificacion = await ctx.db.query('sgcJustificaciones')
          .withIndex('by_rondaId_and_formato', (q) => q.eq('rondaId', rondaId).eq('formato', 'F-PSEA-12')).first()
        await ctx.db.patch(justificacion!._id, { estado: 'retirada' })
      }),
    },
  ] satisfies Array<{
    nombre: string
    justificaciones?: Array<'F-PSEA-05' | 'F-PSEA-05A'>
    bloqueos: Array<{ clave: string; codigo: string | null; motivo: string }>
    retirar: Operacion
  }>)('$nombre impide la transición', async ({ justificaciones = [], bloqueos, retirar }) => {
    const t = nuevaPrueba()
    const { rondaId, admin } = await sembrarRondaLista(t, 'activa')
    for (const formato of justificaciones) {
      await admin.mutation(api.sgc.index.upsertJustificacion, { rondaId, formato, alcance: 'ronda', razon: 'Cupos sin reclamar justificados.' })
    }

    const consultar = async () => (await admin.query(api.sgc.index.getAvanceExpediente, { rondaId })).cierre
    const antes = await consultar()
    expect(antes.paraDocumentacionPendiente).toEqual([])
    expect(antes.avisosDocumentacionPendiente.map(({ codigo }) => codigo)).toEqual(['EVID-ENVIO'])

    await retirar(t, rondaId)
    const { paraDocumentacionPendiente } = await consultar()
    expect(paraDocumentacionPendiente.map(({ clave, codigo, motivo }) => ({ clave, codigo, motivo }))).toEqual(bloqueos)
    const motivos = bloqueos.map(({ codigo, motivo }) => codigo ? `${codigo}: ${motivo}` : motivo).join(' ')
    await expect(admin.mutation(api.sgc.index.transitionRondaToDocumentacionPendiente, { rondaId })).rejects.toMatchObject({
      message: `No se puede pasar a documentación pendiente. Faltan: ${motivos}`,
    })
    expect(await estadoRonda(t, rondaId)).toBe('activa')
  })
})

describe('alta de ronda: no nace en un estado documental', () => {
  test('createRonda (rondas y agente) rechaza documentación pendiente y cerrada', async () => {
    const t = nuevaPrueba()
    await sembrarAgente(t)
    const admin = t.withIdentity(adminIdentity)
    for (const estado of ['documentacion_pendiente', 'cerrada'] as const) {
      await expect(admin.mutation(api.rondas.index.createRonda, { codigo: `R-${estado}`, nombre: 'x', estado })).rejects.toThrow(/solo puede crearse en borrador o activa/)
      await expect(t.mutation(api.agent.index.createRonda, { apiKey: API_KEY, codigo: `A-${estado}`, nombre: 'x', estado })).rejects.toThrow(/solo puede crearse en borrador o activa/)
    }
    await expect(admin.mutation(api.rondas.index.createRonda, { codigo: 'R-BORRADOR', nombre: 'x', estado: 'borrador' })).resolves.toBeTruthy()
  })
})
