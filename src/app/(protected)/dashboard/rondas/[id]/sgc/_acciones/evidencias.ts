'use server'

// Acciones de evidencias y justificaciones.
import { revalidatePath } from 'next/cache'
import { redirect, unstable_rethrow } from 'next/navigation'
import { rutaDeRonda } from '@/server/archivos-rutas'
import { retirarArchivoHuerfano } from '@/server/archivos-compensacion'
import { iniciarSubidaSegura, infoArchivoSubido } from '@/server/files'
import { TIPOS_PERMITIDOS_POR_DEFECTO } from '@/lib/archivos'
import {
  getSgcDownloadUrl,
  guardarJustificacionSgc,
  registrarEvidenciaVersion,
  retirarJustificacionSgc,
  retirarEvidenciaVersion,
} from '@/server/sgc'
import { assertEvidenciaVersionBelongsToRonda, pageUrl, parseFormatoJustificable, parseText, redirectWith, requireAdmin } from './comunes'

export async function subirEvidenciaAction(formData: FormData) {
  await requireAdmin()
  const rondaId = parseText(formData, 'ronda_id')
  const formatoFocus = parseText(formData, 'formato_focus')
  const archivoId = parseText(formData, 'archivo_id')
  try {
    const serieId = parseText(formData, 'serie_id')
    // F4 (punto 2): subido por trozos con `iniciarSubidaEvidenciaAction`; metadatos de Convex.
    const archivo = await infoArchivoSubido(archivoId)
    await registrarEvidenciaVersion({
      serieId,
      archivoId: archivo.archivoId,
      fileName: archivo.nombre,
      contentType: archivo.mimeType,
      size: archivo.tamano,
      hash: null,
    })
    revalidatePath(pageUrl(rondaId))
    redirectWith(rondaId, 'success', 'Evidencia registrada.', formatoFocus)
  } catch (error) {
    unstable_rethrow(error)
    await retirarArchivoHuerfano(archivoId, 'sgc/evidencias')
    redirectWith(rondaId, 'error', error instanceof Error ? error.message : 'No fue posible registrar la evidencia.', formatoFocus)
  }
}

/** F4 (punto 2): prepara la subida por trozos de una evidencia (interna, máx. 10 MB). */
export async function iniciarSubidaEvidenciaAction(rondaId: string, meta: { nombre: string; mimeType: string; tamano: number }) {
  await requireAdmin()
  return iniciarSubidaSegura({
    ...meta,
    tiposPermitidos: TIPOS_PERMITIDOS_POR_DEFECTO,
    tamanoMaximo: 10 * 1024 * 1024,
    destino: { visibilidad: 'interna', rondaId, entidadTipo: 'sgcEvidenciaVersiones', ruta: await rutaDeRonda(rondaId, 'SGC', 'Evidencias') },
  })
}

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
    redirectWith(rondaId, 'success', 'Justificación SGC registrada.', formatoFocus)
  } catch (error) {
    unstable_rethrow(error)
    redirectWith(rondaId, 'error', error instanceof Error ? error.message : 'No fue posible registrar la justificación.', formatoFocus)
  }
}

export async function retirarJustificacionAction(formData: FormData) {
  await requireAdmin()
  const rondaId = parseText(formData, 'ronda_id')
  const formatoFocus = parseText(formData, 'formato_focus')
  try {
    await retirarJustificacionSgc(parseText(formData, 'justificacion_id'), parseText(formData, 'motivo'))
    revalidatePath(pageUrl(rondaId))
    redirectWith(rondaId, 'success', 'Justificación SGC retirada.', formatoFocus)
  } catch (error) {
    unstable_rethrow(error)
    redirectWith(rondaId, 'error', error instanceof Error ? error.message : 'No fue posible retirar la justificación.', formatoFocus)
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
