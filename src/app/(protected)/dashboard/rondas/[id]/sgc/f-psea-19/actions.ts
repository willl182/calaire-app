'use server'

import { revalidatePath } from 'next/cache'
import { unstable_rethrow } from 'next/navigation'
import { mensajeErrorArchivo } from '@/lib/archivos'
import { rutaDeRonda } from '@/server/archivos-rutas'
import { retirarArchivoHuerfano } from '@/server/archivos-compensacion'
import { iniciarSubidaSegura } from '@/server/files'
import { cargarActa } from '@/server/sgc'
import { pageUrl, requireAdmin } from '../_acciones/comunes'

type Meta = { nombre: string; mimeType: string; tamano: number }
type Tipo = 'docx' | 'pdf'

export async function iniciarSubidaF19Action(rondaId: string, tipo: Tipo, meta: Meta) {
  try {
    await requireAdmin()
    if (!meta.nombre.toLowerCase().endsWith(`.${tipo}`)) throw new Error(`Seleccione un archivo .${tipo}.`)
    return await iniciarSubidaSegura({
      ...meta,
      tiposPermitidos: [tipo === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
      tamanoMaximo: 25 * 1024 * 1024,
      destino: { visibilidad: 'interna', rondaId, ruta: await rutaDeRonda(rondaId, 'SGC', 'F-PSEA-19') },
    })
  } catch (error) {
    unstable_rethrow(error)
    return { ok: false as const, error: mensajeErrorArchivo(error, 'No fue posible preparar la subida del acta.') }
  }
}

export async function cargarActaAction(rondaId: string, tipo: Tipo, archivo: Meta & { archivoId: string }) {
  await requireAdmin()
  try {
    await cargarActa(rondaId, tipo, archivo)
  } catch (error) {
    unstable_rethrow(error)
    await retirarArchivoHuerfano(archivo.archivoId, 'f-psea-19/' + tipo)
    return { ok: false as const, error: mensajeErrorArchivo(error, 'No fue posible cargar el acta.') }
  }
  revalidatePath(pageUrl(rondaId))
  revalidatePath('/documentos')
  return { ok: true as const }
}
