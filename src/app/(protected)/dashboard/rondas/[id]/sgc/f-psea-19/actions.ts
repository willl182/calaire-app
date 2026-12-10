'use server'

import { mensajeErrorArchivo } from '@/lib/archivos'

import { unstable_rethrow } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { canEditSgcMaestro, requireAuth } from '@/server/auth'
import { rutaDeRonda } from '@/server/archivos-rutas'
import { retirarArchivoHuerfano } from '@/server/archivos-compensacion'
import { iniciarSubidaSegura, subirArchivoServidor } from '@/server/files'
import { getActaInicio, getPanelSgc, registrarArchivoActaInicio } from '@/server/sgc'
import { crearActaInicioDocx } from '@/server/sgc/exports'

const path = (rondaId: string) => `/dashboard/rondas/${rondaId}/sgc/f-psea-19`

async function requireEditor() {
  const auth = await requireAuth()
  if (!canEditSgcMaestro(auth)) throw new Error('Rol sin permiso para editar F-PSEA-19.')
}

const MAX_PDF_F19 = 25 * 1024 * 1024

/** F2: prepara la subida por trozos del PDF firmado (interno hasta que se publique el acta). */
export async function iniciarSubidaF19Action(rondaId: string, meta: { nombre: string; mimeType: string; tamano: number }) {
  try {
    await requireEditor()
    return await iniciarSubidaSegura({
      ...meta,
      tiposPermitidos: ['application/pdf'],
      tamanoMaximo: MAX_PDF_F19,
      destino: { visibilidad: 'interna', rondaId, ruta: await rutaDeRonda(rondaId, 'SGC', 'F-PSEA-19') },
    })
  } catch (error) {
    unstable_rethrow(error)
    return { ok: false as const, error: mensajeErrorArchivo(error, 'No fue posible preparar la subida del acta.') }
  }
}

export async function registrarPdfFirmadoF19Action(rondaId: string, args: { actaId: string; archivoId: string; fileName: string; contentType: string; size: number }) {
  try {
    await requireEditor()
    if (args.contentType !== 'application/pdf') throw new Error('El acta firmada debe ser PDF.')
    const fileName = args.fileName.trim()
    if (!fileName || !fileName.toLowerCase().endsWith('.pdf')) throw new Error('El acta firmada debe tener nombre de archivo .pdf.')
    if (!Number.isFinite(args.size) || args.size <= 0 || args.size > MAX_PDF_F19) throw new Error('PDF vacio o superior a 25 MB.')
    if (!args.archivoId.trim() || !args.actaId.trim()) throw new Error('Referencia de acta o archivo invalida.')
    // La validacion definitiva (contentType y tamano del objeto almacenado) ocurre en Convex.
    await registrarArchivoActaInicio({ ...args, fileName, contentType: 'application/pdf', tipo: 'pdf' })
  } catch (error) {
    unstable_rethrow(error)
    await retirarArchivoHuerfano(args.archivoId, 'f-psea-19/pdf')
    return { ok: false as const, error: mensajeErrorArchivo(error, 'No fue posible registrar el PDF firmado.') }
  }
  revalidatePath(path(rondaId))
  return { ok: true as const }
}

export async function generarDocxF19Action(rondaId: string) {
  let archivoId: string | undefined
  try {
    await requireEditor()
    const [acta, panel] = await Promise.all([getActaInicio(rondaId), getPanelSgc(rondaId)])
    if (!acta || !panel) throw new Error('Acta o ronda no disponible.')
    const bytes = await crearActaInicioDocx({
      rondaCodigo: panel.ronda.codigo,
      rondaNombre: panel.ronda.nombre,
      fecha: acta.fecha,
      lugar: acta.lugar,
      textoInicio: acta.textoInicio,
      metodoValorAsignado: acta.metodoValorAsignado,
      firmantes: acta.firmantes,
      equipos: acta.equipos,
    })
    const contentType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    const fileName = `F-PSEA-19_${panel.ronda.codigo}.docx`
    const archivo = await subirArchivoServidor({
      nombre: fileName,
      mimeType: contentType,
      contenido: bytes,
      destino: { visibilidad: 'interna', rondaId, ruta: await rutaDeRonda(rondaId, 'SGC', 'F-PSEA-19') },
    })
    archivoId = archivo.archivoId
    await registrarArchivoActaInicio({ actaId: acta._id, archivoId, fileName, contentType, size: bytes.byteLength, tipo: 'docx' })
    revalidatePath(path(rondaId))
    return { ok: true as const }
  } catch (error) {
    unstable_rethrow(error)
    await retirarArchivoHuerfano(archivoId, 'f-psea-19/docx')
    return { ok: false as const, error: mensajeErrorArchivo(error, 'No fue posible generar el DOCX del acta.') }
  }
}
