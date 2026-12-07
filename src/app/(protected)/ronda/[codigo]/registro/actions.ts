'use server'

import { unstable_rethrow } from 'next/navigation'
import { datosErrorArchivo, mensajeErrorArchivo } from '@/lib/archivos'
import { signOut } from '@workos-inc/authkit-nextjs'

import { buildAbsoluteAppUrl } from '@/lib/app-url'
import { requireAuth, isAdmin } from '@/server/auth'
import { getRondaByCodigo, getRondaParticipantePT, isInvitado } from '@/server/rondas'
import { iniciarSubidaSegura } from '@/server/files'
import {
  getOrCreateFicha,
  getFichaByRondaParticipante,
  upsertFichaScalars,
  replaceAcompanantes,
  replaceAnalizadores,
  replaceInstrumentos,
  submitFicha,
  FICHA_SCALAR_ALLOWLIST,
  type FichaScalarField,
  type AcompananteInput,
  type AnalizadorInput,
  type InstrumentoInput,
} from '@/server/rondas/fichas'

const MAX_ACOMPANANTE_PDF_SIZE = 10 * 1024 * 1024
const RONDA_NO_ACTIVA_ERROR = 'La ronda no está activa y no admite edición'

function assertRondaActiva(estado: string) {
  if (estado !== 'activa') return { error: RONDA_NO_ACTIVA_ERROR }
  return null
}

async function resolveRondaParticipante(codigoRonda: string) {
  const auth = await requireAuth()
  if (!auth.user) return { error: 'No autenticado' as const }

  const ronda = await getRondaByCodigo(codigoRonda)
  if (!ronda) return { error: 'Ronda no encontrada' as const }

  const invitado = await isInvitado(ronda.id)
  if (!invitado && !isAdmin(auth)) return { error: 'No autorizado' as const }

  const rp = await getRondaParticipantePT(ronda.id)
  if (!rp) return { error: 'Participante no encontrado' as const }

  return { auth, ronda, rp }
}

export async function guardarCampoFichaAction(
  codigoRonda: string,
  field: string,
  value: string | boolean | null
): Promise<{ ok?: boolean; error?: string }> {
  try {
    const result = await resolveRondaParticipante(codigoRonda)
    if ('error' in result) return { error: result.error }

    if (!(FICHA_SCALAR_ALLOWLIST as readonly string[]).includes(field)) {
      return { error: 'Campo no permitido' }
    }

    const estadoError = assertRondaActiva(result.ronda.estado)
    if (estadoError) return estadoError

    const ficha = await getOrCreateFicha(result.rp.id)
    await upsertFichaScalars(ficha.id, field as FichaScalarField, value)
    return { ok: true }
  } catch (error) {
    unstable_rethrow(error)
    return { error: mensajeErrorArchivo(error, 'No fue posible guardar el campo.') }
  }
}

export async function guardarListasAction(
  codigoRonda: string,
  acompanantes: AcompananteInput[],
  analizadores: AnalizadorInput[],
  instrumentos: InstrumentoInput[]
): Promise<{ ok?: boolean; error?: string; archivoArlCaducado?: string }> {
  try {
    const result = await resolveRondaParticipante(codigoRonda)
    if ('error' in result) return { error: result.error }

    const estadoError = assertRondaActiva(result.ronda.estado)
    if (estadoError) return estadoError

    const ficha = await getOrCreateFicha(result.rp.id)

    await replaceAcompanantes(ficha.id, acompanantes)
    await Promise.all([
      replaceAnalizadores(ficha.id, analizadores),
      replaceInstrumentos(ficha.id, instrumentos),
    ])

    return { ok: true }
  } catch (error) {
    unstable_rethrow(error)
    const datos = datosErrorArchivo(error)
    return {
      error: mensajeErrorArchivo(error, 'No fue posible guardar las listas.'),
      ...(datos?.codigo === 410 && datos.archivoId ? { archivoArlCaducado: datos.archivoId } : {}),
    }
  }
}

/**
 * F2: prepara la subida por trozos del PDF de seguridad social y ARL. El archivo
 * queda en Drive con visibilidad «participante» (solo el participante y el equipo).
 */
export async function iniciarSubidaArlAction(
  codigoRonda: string,
  meta: { nombre: string; mimeType: string; tamano: number }
): Promise<{ uploadId: string; tamanoTrozo: number } | { ok?: false; error: string }> {
  try {
    const result = await resolveRondaParticipante(codigoRonda)
    if ('error' in result) return { error: result.error ?? 'No autorizado' }

    const estadoError = assertRondaActiva(result.ronda.estado)
    if (estadoError) return estadoError

    return await iniciarSubidaSegura({
      ...meta,
      tiposPermitidos: ['application/pdf'],
      tamanoMaximo: MAX_ACOMPANANTE_PDF_SIZE,
      destino: {
        visibilidad: 'participante',
        rondaId: result.ronda.id,
        rondaParticipanteId: result.rp.id,
        ruta: ['Rondas', result.ronda.codigo, 'Fichas', 'Seguridad social y ARL'],
      },
    })
  } catch (error) {
    unstable_rethrow(error)
    return { ok: false as const, error: mensajeErrorArchivo(error, 'No fue posible preparar la subida del soporte ARL.') }
  }
}

export async function enviarFichaFinalAction(
  codigoRonda: string
): Promise<{ ok?: boolean; error?: string; errores?: string[] }> {
  try {
    const result = await resolveRondaParticipante(codigoRonda)
    if ('error' in result) return { error: result.error }

    const estadoError = assertRondaActiva(result.ronda.estado)
    if (estadoError) return { error: 'La ronda no está activa y no admite envíos' }

    const ficha = await getFichaByRondaParticipante(result.rp.id)
    if (!ficha) return { error: 'No existe la ficha de registro' }
    if (ficha.estado !== 'borrador') return { error: 'La ficha ya fue enviada' }

    const errores: string[] = []
    if (!ficha.nombre_laboratorio?.trim()) errores.push('Nombre del laboratorio es requerido')
    if (!ficha.nombre_responsable?.trim()) errores.push('Nombre del responsable es requerido')
    if (!ficha.cargo?.trim()) errores.push('Cargo es requerido')
    if (!ficha.ciudad?.trim()) errores.push('Ciudad es requerida')
    if (!ficha.dec_datos_correctos) errores.push('Debe confirmar que los datos son correctos')
    if (!ficha.dec_acepta_condiciones) errores.push('Debe aceptar las condiciones de participación')
    if (!ficha.dec_compromisos) errores.push('Debe aceptar los compromisos del participante')
    if (!ficha.dec_procedimientos_calaire) errores.push('Debe confirmar que seguirá los procedimientos internos de Calaire')
    if (!ficha.dec_firma_autorizada) errores.push('Debe confirmar que el responsable está autorizado por la dirección del laboratorio')
    if (!ficha.nombre_firma?.trim()) errores.push('Nombre del responsable autorizado es requerido')

    if (errores.length > 0) return { errores }

    await submitFicha(ficha.id)
    return { ok: true }
  } catch (error) {
    unstable_rethrow(error)
    return { error: mensajeErrorArchivo(error, 'No fue posible enviar la ficha.') }
  }
}

export async function cerrarSesionParticipanteAction() {
  await signOut({ returnTo: buildAbsoluteAppUrl('/login') })
}
