import type { Doc, Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import {
  calcularAvanceExpediente,
  combinarPendientesCierre,
  type EstadosNativosExpediente,
  type PendienteCierre,
} from '../_lib/sgc/expediente'
import { informePublicadoDisponible } from '../_lib/archivoRef'
import { collectAutomaticos } from './autollenado'
import { collectChecklistPendientes, collectCoverage } from './shared'

// Precondición única de las transiciones documentales de la ronda (activa → documentación
// pendiente → cerrada). Todas las entradas que escriben esos estados la usan: el panel SGC,
// las mutaciones de rondas y las de la API de agente. Así nadie puede cerrar sin la
// aprobación vigente de EVID-CIERRE (decisión 17).
//
// Sin dependencia circular: los bloqueantes «para aprobar» EVID-CIERRE no incluyen a
// EVID-CIERRE; la aprobación es una condición aparte que solo se exige para cerrar.

type Ctx = QueryCtx | MutationCtx

export const MOTIVO_SIN_APROBACION_CIERRE =
  'falta la aprobación del cierre por el coordinador (decisión 17).'

export type EvaluacionTransicionesDocumentales = {
  /** Lo que impide pasar de activa a documentación pendiente. */
  paraDocumentacionPendiente: PendienteCierre[]
  /** Pendientes de cierre informativos en el paso desde activa. */
  avisosDocumentacionPendiente: PendienteCierre[]
  /** Lo que impide aprobar EVID-CIERRE (todo el checklist, sin EVID-CIERRE). */
  paraAprobar: PendienteCierre[]
  /** `paraAprobar` más la aprobación vigente de EVID-CIERRE. */
  paraCerrar: PendienteCierre[]
  aprobacionCierre: { aprobado: boolean; aprobadoAt: number | null; aprobadoPor: string | null }
  advertencias: number
  pendientesCriticos: number
}

export async function collectAvanceDocumental(ctx: Ctx, rondaId: Id<'rondas'>) {
  const [recursos, coverage, acta, relaciones, evaluacion, automaticos] = await Promise.all([
    ctx.db.query('sgcDriveRecursos').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).collect(),
    collectCoverage(ctx, rondaId),
    ctx.db.query('sgcActasInicio').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).first(),
    ctx.db.query('sgcInstrumentosRonda').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).collect(),
    ctx.db.query('ptEvaluaciones').withIndex('by_rondaId', (q) => q.eq('rondaId', rondaId)).first(),
    collectAutomaticos(ctx, rondaId),
  ])
  const relacion = relaciones.sort((a, b) => b.updatedAt - a.updatedAt)[0]
  const nativos: EstadosNativosExpediente = {
    planFinalizado: coverage.planFinalizado,
    revisionFinalizada: coverage.revisionFinalizada,
    participantesReclamados: coverage.participantesReclamados,
    actaInicioEstado: acta?.estado ?? null,
    relacionInstrumentosEstado: relacion?.estado ?? null,
    informePublicado: informePublicadoDisponible(evaluacion),
    automaticos,
  }
  const checklist = collectChecklistPendientes(coverage, String(rondaId))
  const avance = calcularAvanceExpediente(String(rondaId), recursos, nativos, checklist)
  return { avance, checklist, recursos, participantesEsperados: coverage.participantesEsperados }
}

function evaluarTransiciones(
  rondaId: Id<'rondas'>,
  { avance, checklist, recursos, participantesEsperados }: Awaited<ReturnType<typeof collectAvanceDocumental>>
): EvaluacionTransicionesDocumentales {
  const evidCierre = recursos.find((recurso) => recurso.tipo !== 'carpeta' && recurso.codigo === 'EVID-CIERRE')
  const aprobado = Boolean(evidCierre?.aprobadoAt)
  const paraAprobar = combinarPendientesCierre(avance.bloqueantes, checklist)
  // Decisión del usuario (2026-11-25): al pasar a documentación pendiente solo bloquean los requisitos operativos.
  const paraDocumentacionPendiente: PendienteCierre[] = checklist.filter((pendiente) => pendiente.paraDocumentacionPendiente)
  const codigosOperativosPendientes = new Set(paraDocumentacionPendiente.map(({ codigo }) => codigo))
  const avisosDocumentacionPendiente = paraAprobar.filter(({ codigo }) => !codigosOperativosPendientes.has(codigo))
  const base = `/dashboard/rondas/${rondaId}`
  if (participantesEsperados === 0) {
    paraDocumentacionPendiente.unshift({
      clave: 'cupos_registrados',
      codigo: null,
      motivo: 'Debe identificar participantes esperados.',
      responsable: 'coordinador',
      destino: `${base}/participantes`,
    })
  }
  return {
    paraDocumentacionPendiente,
    avisosDocumentacionPendiente,
    paraAprobar,
    paraCerrar: aprobado ? paraAprobar : [...paraAprobar, {
      clave: 'aprobacion_cierre',
      codigo: 'EVID-CIERRE',
      motivo: MOTIVO_SIN_APROBACION_CIERRE,
      responsable: 'coordinador',
      destino: `${base}/sgc#doc-EVID-CIERRE`,
    }],
    aprobacionCierre: {
      aprobado,
      aprobadoAt: evidCierre?.aprobadoAt ?? null,
      aprobadoPor: evidCierre?.aprobadoPor ?? null,
    },
    advertencias: avance.advertencias.length,
    pendientesCriticos: avance.criticos.length,
  }
}

export async function evaluarTransicionesDocumentales(ctx: Ctx, rondaId: Id<'rondas'>) {
  return evaluarTransiciones(rondaId, await collectAvanceDocumental(ctx, rondaId))
}

export async function collectAvanceConCierre(ctx: Ctx, rondaId: Id<'rondas'>) {
  const documental = await collectAvanceDocumental(ctx, rondaId)
  return { ...documental.avance, cierre: evaluarTransiciones(rondaId, documental) }
}

export function describirPendientesCierre(pendientes: readonly PendienteCierre[]) {
  return pendientes.map(({ codigo, motivo }) => codigo ? `${codigo}: ${motivo}` : motivo).join(' ')
}

/**
 * Lanza si la ronda no puede pasar al estado documental pedido. Solo actúa sobre las dos
 * transiciones con precondición documental; las demás (borrador → activa, reabrir) las
 * validan sus propias reglas.
 */
export async function assertTransicionDocumental(
  ctx: Ctx,
  ronda: Pick<Doc<'rondas'>, '_id' | 'estado'>,
  siguiente: Doc<'rondas'>['estado']
) {
  if (siguiente === ronda.estado) return null
  if (siguiente === 'documentacion_pendiente' && ronda.estado === 'activa') {
    const evaluacion = await evaluarTransicionesDocumentales(ctx, ronda._id)
    if (evaluacion.paraDocumentacionPendiente.length > 0) {
      throw new Error(`No se puede pasar a documentación pendiente. Faltan: ${describirPendientesCierre(evaluacion.paraDocumentacionPendiente)}`)
    }
    return evaluacion
  }
  if (siguiente === 'cerrada') {
    const evaluacion = await evaluarTransicionesDocumentales(ctx, ronda._id)
    if (evaluacion.paraCerrar.length > 0) throw new Error(`No se puede cerrar. Faltan: ${describirPendientesCierre(evaluacion.paraCerrar)}`)
    return evaluacion
  }
  return null
}

/**
 * Una ronda nueva no puede nacer en un estado documental: «documentación pendiente» y
 * «cerrada» solo se alcanzan por transición, con la precondición de `assertTransicionDocumental`.
 */
export function assertEstadoInicialRonda(estado: string) {
  if (estado === 'documentacion_pendiente' || estado === 'cerrada') {
    throw new Error('Una ronda nueva solo puede crearse en borrador o activa; documentación pendiente y cerrada se alcanzan por transición.')
  }
}
