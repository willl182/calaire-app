import type { Doc, Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import {
  collectChecklistFaltantes,
  collectChecklistFaltantesDocumentacionPendiente,
  collectCoverage,
  collectDriveCierreCalidad,
} from './shared'

// Precondición única de las transiciones documentales de la ronda (activa → documentación
// pendiente → cerrada). Todas las entradas que escriben esos estados la usan: el panel SGC,
// las mutaciones de rondas y las de la API de agente. Así nadie puede cerrar sin la
// aprobación vigente de EVID-CIERRE (decisión 17).
//
// Sin dependencia circular: los bloqueantes «para aprobar» EVID-CIERRE no incluyen a
// EVID-CIERRE; la aprobación es una condición aparte que solo se exige para cerrar.

type Ctx = QueryCtx | MutationCtx

export const MOTIVO_SIN_APROBACION_CIERRE =
  'EVID-CIERRE: falta la aprobación del cierre por el coordinador (decisión 17).'

export type EvaluacionTransicionesDocumentales = {
  /** Lo que impide pasar de activa a documentación pendiente. */
  paraDocumentacionPendiente: string[]
  /** Lo que impide aprobar EVID-CIERRE (todo el checklist, sin EVID-CIERRE). */
  paraAprobar: string[]
  /** `paraAprobar` más la aprobación vigente de EVID-CIERRE. */
  paraCerrar: string[]
  aprobacionCierre: { aprobado: boolean; aprobadoAt: number | null; aprobadoPor: string | null }
  driveAdvertencias: number
  drivePendientesCriticos: number
}

async function recursoEvidCierre(ctx: Ctx, rondaId: Id<'rondas'>) {
  return ctx.db
    .query('sgcDriveRecursos')
    .withIndex('by_rondaId_and_codigo', (q) => q.eq('rondaId', rondaId).eq('codigo', 'EVID-CIERRE'))
    .first()
}

export async function evaluarTransicionesDocumentales(
  ctx: Ctx,
  rondaId: Id<'rondas'>
): Promise<EvaluacionTransicionesDocumentales> {
  const [coverage, driveCierre, evidCierre] = await Promise.all([
    collectCoverage(ctx, rondaId),
    collectDriveCierreCalidad(ctx, rondaId),
    recursoEvidCierre(ctx, rondaId),
  ])
  // EVID-CIERRE se arma con el checklist y se aprueba aparte: no puede bloquearse a sí mismo.
  const driveSinCierre = driveCierre.bloqueantes.filter((mensaje) => !mensaje.startsWith('EVID-CIERRE'))
  const sinParticipantes = coverage.participantesEsperados === 0 ? ['Debe identificar participantes esperados.'] : []
  const paraAprobar = [...collectChecklistFaltantes(coverage), ...driveSinCierre]
  const aprobado = Boolean(evidCierre?.aprobadoAt)
  return {
    paraDocumentacionPendiente: [
      ...sinParticipantes,
      ...collectChecklistFaltantesDocumentacionPendiente(coverage),
      ...driveSinCierre,
    ],
    paraAprobar,
    paraCerrar: aprobado ? paraAprobar : [...paraAprobar, MOTIVO_SIN_APROBACION_CIERRE],
    aprobacionCierre: {
      aprobado,
      aprobadoAt: evidCierre?.aprobadoAt ?? null,
      aprobadoPor: evidCierre?.aprobadoPor ?? null,
    },
    driveAdvertencias: driveCierre.advertencias.length,
    drivePendientesCriticos: driveCierre.pendientesCriticos.length,
  }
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
      throw new Error(`No se puede pasar a documentación pendiente. Faltan: ${evaluacion.paraDocumentacionPendiente.join(', ')}.`)
    }
    return evaluacion
  }
  if (siguiente === 'cerrada') {
    const evaluacion = await evaluarTransicionesDocumentales(ctx, ronda._id)
    if (evaluacion.paraCerrar.length > 0) throw new Error(`No se puede cerrar. Faltan: ${evaluacion.paraCerrar.join(', ')}.`)
    return evaluacion
  }
  return null
}
