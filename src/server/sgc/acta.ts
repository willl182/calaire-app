// F-PSEA-19: acta de inicio (convex/sgc/actaInicio).
import { fetchMutation, fetchQuery } from 'convex/nextjs'
import { api } from '@/convex/_generated/api'
import type { Id } from '@/convex/_generated/dataModel'
import { getConvexToken } from '@/server/convex'
export async function getActaInicio(rondaId: string) {
  const token = await getConvexToken('operar SGC')
  return fetchQuery(api.sgc.index.getActaInicio, { rondaId: rondaId as Id<'rondas'> }, { token })
}

export async function getActaInicioDownloadUrl(rondaId: string, tipo: 'docx' | 'pdf_firmado' | 'pdf_firmado_interno') {
  const token = await getConvexToken('operar SGC')
  return fetchQuery(api.sgc.index.getActaInicioDownloadUrl, { rondaId: rondaId as Id<'rondas'>, tipo }, { token })
}

export async function cargarActa(rondaId: string, tipo: 'docx' | 'pdf', archivo: { archivoId: string; nombre: string; mimeType: string; tamano: number }) {
  const token = await getConvexToken('operar SGC')
  return fetchMutation(api.sgc.index.cargarActa, {
    rondaId: rondaId as Id<'rondas'>, tipo, archivoId: archivo.archivoId as Id<'archivos'>,
    fileName: archivo.nombre, contentType: archivo.mimeType, size: archivo.tamano,
  }, { token })
}
