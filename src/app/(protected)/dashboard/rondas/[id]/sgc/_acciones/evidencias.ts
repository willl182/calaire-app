'use server'

// Acciones de evidencias y justificaciones.
import { revalidatePath } from 'next/cache'
import { redirect, unstable_rethrow } from 'next/navigation'
import {
  getSgcDownloadUrl,
  guardarJustificacionSgc,
  retirarJustificacionSgc,
  retirarEvidenciaVersion,
} from '@/server/sgc'
import { assertEvidenciaVersionBelongsToRonda, pageUrl, parseFormatoJustificable, parseText, redirectWith, requireAdmin } from './comunes'

export async function retirarEvidenciaAction(formData: FormData) {
  await requireAdmin()
  const rondaId = parseText(formData, 'ronda_id')
  const formatoFocus = parseText(formData, 'formato_focus')
  try {
    const evidenciaVersionId = parseText(formData, 'evidencia_version_id')
    await assertEvidenciaVersionBelongsToRonda(evidenciaVersionId, rondaId)
    await retirarEvidenciaVersion(evidenciaVersionId, parseText(formData, 'motivo'))
    revalidatePath(pageUrl(rondaId))
    redirectWith(rondaId, 'success', 'Evidencia retirada.', formatoFocus)
  } catch (error) {
    unstable_rethrow(error)
    redirectWith(rondaId, 'error', error instanceof Error ? error.message : 'No fue posible retirar la evidencia.', formatoFocus)
  }
}

export async function guardarJustificacionAction(formData: FormData) {
  await requireAdmin()
  const rondaId = parseText(formData, 'ronda_id')
  const formatoFocus = parseText(formData, 'formato_focus')
  try {
    await guardarJustificacionSgc(
      rondaId,
      parseFormatoJustificable(parseText(formData, 'formato')),
      parseText(formData, 'alcance') || 'ronda',
      parseText(formData, 'razon')
    )
    revalidatePath(pageUrl(rondaId))
    redirectWith(rondaId, 'success', 'Justificacion SGC registrada.', formatoFocus)
  } catch (error) {
    unstable_rethrow(error)
    redirectWith(rondaId, 'error', error instanceof Error ? error.message : 'No fue posible registrar la justificacion.', formatoFocus)
  }
}

export async function retirarJustificacionAction(formData: FormData) {
  await requireAdmin()
  const rondaId = parseText(formData, 'ronda_id')
  const formatoFocus = parseText(formData, 'formato_focus')
  try {
    await retirarJustificacionSgc(parseText(formData, 'justificacion_id'), parseText(formData, 'motivo'))
    revalidatePath(pageUrl(rondaId))
    redirectWith(rondaId, 'success', 'Justificacion SGC retirada.', formatoFocus)
  } catch (error) {
    unstable_rethrow(error)
    redirectWith(rondaId, 'error', error instanceof Error ? error.message : 'No fue posible retirar la justificacion.', formatoFocus)
  }
}

export async function descargarEvidenciaAction(formData: FormData) {
  const rondaId = parseText(formData, 'ronda_id')
  const formatoFocus = parseText(formData, 'formato_focus')
  await requireAdmin()
  let url: string | null = null
  try {
    const evidenciaVersionId = parseText(formData, 'evidencia_version_id')
    await assertEvidenciaVersionBelongsToRonda(evidenciaVersionId, rondaId)
    url = await getSgcDownloadUrl(evidenciaVersionId)
    if (!url) {
      redirectWith(rondaId, 'error', 'No fue posible generar la URL de descarga.', formatoFocus)
    }
  } catch (error) {
    unstable_rethrow(error)
    redirectWith(rondaId, 'error', error instanceof Error ? error.message : 'No fue posible generar la URL de descarga.', formatoFocus)
  }
  redirect(url)
}
