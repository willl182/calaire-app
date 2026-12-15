'use server'

import { revalidatePath } from 'next/cache'
import { redirect, unstable_rethrow } from 'next/navigation'
import { api } from '@/convex/_generated/api'
import type { Id } from '@/convex/_generated/dataModel'
import { isAdmin, requireAuth } from '@/server/auth'
import { authedMutation } from '@/server/convex'
import { importPtScoreDraft, previewPtScoreImport, publishPtResults, registrarPtGeneralReport } from '@/server/rondas'
import { rutaDeRonda } from '@/server/archivos-rutas'
import { retirarArchivoHuerfano } from '@/server/archivos-compensacion'
import { iniciarSubidaSegura, infoArchivoSubido } from '@/server/files'
import { mensajeErrorArchivo, TAMANO_MAXIMO_CSV_PUNTAJES } from '@/lib/archivos'
import { parsePtScoresCsv } from '@/server/rondas/pt-scores-csv'

async function admin() { const auth = await requireAuth(); if (!isAdmin(auth)) redirect('/denied?reason=role') }
function url(id: string, key: 'error' | 'success', message: string) { return `/dashboard/rondas/${id}/resultados?${key}=${encodeURIComponent(message)}` }

export async function importPtScoresAction(formData: FormData) {
  await admin()
  const rondaId = String(formData.get('ronda_id') ?? '')
  try {
    const file = formData.get('csv')
    if (!(file instanceof File) || file.size === 0) throw new Error('Seleccione un CSV.')
    if (file.size > TAMANO_MAXIMO_CSV_PUNTAJES) throw new Error('El CSV excede el máximo de 3 MB.')
    const textoCsv = await file.text()
    if (textoCsv.includes('\0')) throw new Error('El CSV contiene bytes nulos. Guarde el archivo como UTF-8 e intente de nuevo.')
    const parsed = parsePtScoresCsv(textoCsv)
    if (parsed.errors.length) throw new Error(parsed.errors.slice(0, 5).map((error) => `Fila ${error.fila}, ${error.campo}: ${error.mensaje}`).join(' | '))
    const preview = await previewPtScoreImport(rondaId, parsed.rows)
    if (preview.errores.length) throw new Error(preview.errores.slice(0, 5).map((error) => `Fila ${error.fila}, ${error.campo}: ${error.mensaje}`).join(' | '))
    await importPtScoreDraft(rondaId, parsed.rows)
    revalidatePath(`/dashboard/rondas/${rondaId}/resultados`)
    redirect(url(rondaId, 'success', `${parsed.rows.length} puntajes importados como borrador.`))
  } catch (error) {
    if (error && typeof error === 'object' && 'digest' in error) throw error
    redirect(url(rondaId, 'error', mensajeErrorArchivo(error, 'No se pudo importar el CSV.')))
  }
}

export async function uploadPtReportAction(formData: FormData) {
  await admin()
  const rondaId = String(formData.get('ronda_id') ?? '')
  const archivoId = String(formData.get('archivo_id') ?? '').trim()
  try {
    // F4 (punto 2): subido por trozos con `iniciarSubidaInformePtAction`; metadatos de Convex.
    const archivo = await infoArchivoSubido(archivoId)
    if (archivo.mimeType !== 'application/pdf') throw new Error('El informe debe ser PDF.')
    await registrarPtGeneralReport(rondaId, archivo)
    revalidatePath(`/dashboard/rondas/${rondaId}/resultados`)
    redirect(url(rondaId, 'success', 'Informe general registrado.'))
  } catch (error) {
    if (error && typeof error === 'object' && 'digest' in error) throw error
    await retirarArchivoHuerfano(archivoId, 'resultados')
    redirect(url(rondaId, 'error', mensajeErrorArchivo(error, 'No se pudo subir el informe.')))
  }
}

/** F4 (punto 2): prepara la subida por trozos del informe general (PDF interno hasta publicar, máx. 20 MB). */
export async function iniciarSubidaInformePtAction(rondaId: string, meta: { nombre: string; mimeType: string; tamano: number }) {
  try {
    await admin()
    return await iniciarSubidaSegura({
      ...meta,
      tiposPermitidos: ['application/pdf'],
      tamanoMaximo: 20 * 1024 * 1024,
      destino: { visibilidad: 'interna', rondaId, entidadTipo: 'ptEvaluaciones', ruta: await rutaDeRonda(rondaId, 'Resultados PT') },
    })
  } catch (error) {
    unstable_rethrow(error)
    return { ok: false as const, error: mensajeErrorArchivo(error, 'No fue posible preparar la subida del informe.') }
  }
}

export async function publishPtResultsAction(formData: FormData) {
  await admin()
  const rondaId = String(formData.get('ronda_id') ?? '')
  try {
    if (formData.get('confirmacion') !== 'PUBLICAR') throw new Error('Escriba PUBLICAR para confirmar la operación irreversible.')
    await publishPtResults(rondaId)
    revalidatePath(`/dashboard/rondas/${rondaId}/resultados`)
    redirect(url(rondaId, 'success', 'Resultados publicados de forma irreversible.'))
  } catch (error) {
    if (error && typeof error === 'object' && 'digest' in error) throw error
    redirect(url(rondaId, 'error', mensajeErrorArchivo(error, 'No se pudo publicar.')))
  }
}

export async function retryPtCertificatesAction(formData: FormData) {
  await admin()
  const rondaId = String(formData.get('ronda_id') ?? '')
  try {
    const { reprogramados } = await authedMutation(api.pt.certificates.retryRoundCertificates, {
      rondaId: rondaId as Id<'rondas'>,
    })
    revalidatePath(`/dashboard/rondas/${rondaId}/resultados`)
    const mensaje =
      reprogramados > 0
        ? `Se reprogramaron ${reprogramados} informe${reprogramados === 1 ? '' : 's'} de resultados.`
        : 'No hay informes de resultados fallidos ni atascados para reintentar.'
    redirect(url(rondaId, 'success', mensaje))
  } catch (error) {
    unstable_rethrow(error)
    redirect(url(rondaId, 'error', error instanceof Error ? error.message : 'No se pudieron reintentar los informes de resultados.'))
  }
}
