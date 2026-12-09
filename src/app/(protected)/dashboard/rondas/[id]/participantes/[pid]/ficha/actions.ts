'use server'

import { requireAdminAuth } from '@/server/auth'
import { iniciarSubidaSegura } from '@/server/files'
import { getRonda, getParticipanteRondaResumen } from '@/server/rondas'
import {
  adminReplaceAcompanantes,
  adminReplaceAnalizadores,
  adminReplaceInstrumentos,
  FICHA_SCALAR_ALLOWLIST,
  type FichaScalarField,
  type AcompananteInput,
  type AnalizadorInput,
  type InstrumentoInput,
  adminUpsertFichaScalars,
} from '@/server/rondas/fichas'

const MAX_ACOMPANANTE_PDF_SIZE = 10 * 1024 * 1024

export async function adminGuardarCampoFichaAction(
  fichaId: string,
  field: string,
  value: string | boolean | null
): Promise<{ ok?: boolean; error?: string }> {
  await requireAdminAuth()

  if (!(FICHA_SCALAR_ALLOWLIST as readonly string[]).includes(field)) {
    return { error: 'Campo no permitido' }
  }

  try {
    await adminUpsertFichaScalars(fichaId, field as FichaScalarField, value)
    return { ok: true }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Error al guardar el campo'
    return { error: `No fue posible guardar el campo: ${msg}` }
  }
}

export async function adminGuardarListasAction(
  fichaId: string,
  acompanantes: AcompananteInput[],
  analizadores: AnalizadorInput[],
  instrumentos: InstrumentoInput[]
): Promise<{ ok?: boolean; error?: string }> {
  await requireAdminAuth()

  try {
    await Promise.all([
      adminReplaceAcompanantes(fichaId, acompanantes),
      adminReplaceAnalizadores(fichaId, analizadores),
      adminReplaceInstrumentos(fichaId, instrumentos),
    ])
    return { ok: true }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Error al guardar listas' }
  }
}

/** F3: el equipo sube el PDF de seguridad social y ARL en nombre del participante (Drive, visibilidad «participante»). */
export async function adminIniciarSubidaArlAction(
  rondaParticipanteId: string,
  meta: { nombre: string; mimeType: string; tamano: number }
): Promise<{ uploadId: string; tamanoTrozo: number } | { error: string }> {
  await requireAdminAuth()
  const resumen = await getParticipanteRondaResumen(rondaParticipanteId)
  if (!resumen) return { error: 'Participante no encontrado.' }
  const rondaId = resumen.ronda_id
  const ronda = rondaId ? await getRonda(rondaId) : null
  // Misma regla que `adminReplaceAcompanantes` en `convex/fichas/index.ts` (`assertRondaActiva`).
  if (!ronda) return { error: 'Ronda no encontrada' }
  if (ronda.estado !== 'activa') return { error: 'La ronda no está activa y no admite edición' }
  return iniciarSubidaSegura({
    ...meta,
    tiposPermitidos: ['application/pdf'],
    tamanoMaximo: MAX_ACOMPANANTE_PDF_SIZE,
    destino: {
      visibilidad: 'participante',
      rondaId,
      rondaParticipanteId,
      ruta: ['Rondas', ronda.codigo, 'Fichas', 'Seguridad social y ARL'],
    },
  })
}
