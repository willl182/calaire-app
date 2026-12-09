import 'server-only'
import { fetchQuery } from 'convex/nextjs'
import { api } from '@/convex/_generated/api'
import type { Id } from '@/convex/_generated/dataModel'
import { consultarDescarga } from '@/server/files'

export function resolverDescargaSgc(tipo: string, id: string, archivo: string) {
  return consultarDescarga(async (token, servidor) => {
    const opciones = { token }
    if (tipo === 'recurso' && archivo === 'definitivo') {
      return fetchQuery(api.sgc.index.getDriveRecursoDefinitivoDescarga, { servidor, recursoId: id as Id<'sgcDriveRecursos'> }, opciones)
    }
    if (tipo === 'acta' && (archivo === 'docx' || archivo === 'pdf_firmado' || archivo === 'pdf_firmado_interno')) {
      return fetchQuery(api.sgc.index.getActaInicioArchivoDescarga, { servidor, rondaId: id as Id<'rondas'>, tipo: archivo }, opciones)
    }
    if (tipo === 'evidencia' && archivo === 'version') {
      return fetchQuery(api.sgc.index.getEvidenciaVersionDescarga, { servidor, evidenciaVersionId: id as Id<'sgcEvidenciaVersiones'> }, opciones)
    }
    if (tipo === 'instrumentos' && (archivo === 'pdf' || archivo === 'xlsx')) {
      return fetchQuery(api.sgc.index.getExportacionInstrumentosDescarga, { servidor, rondaId: id as Id<'rondas'>, tipo: archivo }, opciones)
    }
    if (tipo === 'foto' && (archivo === 'general' || archivo === 'placa_serial')) {
      return fetchQuery(api.sgc.index.getFotoInstrumentoDescarga, { servidor, itemId: id as Id<'sgcInstrumentosRondaItems'>, tipo: archivo }, opciones)
    }
    return null
  })
}
