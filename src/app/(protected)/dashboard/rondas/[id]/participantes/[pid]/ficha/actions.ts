'use server'

import { mensajeErrorArchivo } from '@/lib/archivos'

import { unstable_rethrow } from 'next/navigation'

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
  try {
    await requireAdminAuth()
    await Promise.all([
      adminReplaceAcompanantes(fichaId, acompanantes),
      adminReplaceAnalizadores(fichaId, analizadores),
      adminReplaceInstrumentos(fichaId, instrumentos),
    ])
    return { ok: true }
  } catch (e) {
    unstable_rethrow(e)
    return { ok: false, error: mensajeErrorArchivo(e, 'No fue posible guardar las listas.') }
  }
}

/** F3: el equipo sube el PDF de seguridad social y ARL en nombre del participante (Drive, visibilidad «participante»). */
export async function adminIniciarSubidaArlAction(
  rondaParticipanteId: string,
  meta: { nombre: string; mimeType: string; tamano: number }
): Promise<{ uploadId: string; tamanoTrozo: number } | { ok?: false; error: string }> {
  try {
    await requireAdminAuth()
    const resumen = await getParticipanteRondaResumen(rondaParticipanteId)
    if (!resumen) return { error: 'Participante no encontrado.' }
    const rondaId = resumen.ronda_id
    const ronda = rondaId ? await getRonda(rondaId) : null
    // Misma regla que `adminReplaceAcompanantes` en `convex/fichas/index.ts` (`assertRondaActiva`).
    if (!ronda) return { error: 'Ronda no encontrada' }
    if (ronda.estado !== 'activa') return { error: 'La ronda no está activa y no admite edición' }
    return await iniciarSubidaSegura({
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
  } catch (error) {
    unstable_rethrow(error)
    return { ok: false as const, error: mensajeErrorArchivo(error, 'No fue posible preparar la subida del soporte ARL.') }
  }
}
