'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { subirArchivoServidor } from '@/server/files'
import { addPtCaseDocument, addPtCaseMessage, createPtCase, getRondaByCodigo, getRondaParticipantePT, submitPtCase } from '@/server/rondas'

function text(data: FormData, key: string) { return String(data.get(key) ?? '').trim() }

export async function createCaseAction(codigo: string, rondaId: string, data: FormData) {
  const tipo = text(data, 'tipo')
  if (!['consulta', 'queja', 'apelacion'].includes(tipo)) throw new Error('Tipo de caso inválido.')
  const id = await createPtCase({ rondaId, tipo: tipo as 'consulta' | 'queja' | 'apelacion', titulo: text(data, 'titulo'), descripcion: text(data, 'descripcion') })
  redirect(`/ronda/${codigo}/casos/${id}`)
}

export async function uploadCaseDocumentAction(codigo: string, casoId: string, data: FormData) {
  const file = data.get('archivo')
  const categoria = text(data, 'categoria')
  if (!(file instanceof File) || !file.size) throw new Error('Seleccione un archivo.')
  if (file.size > 15 * 1024 * 1024) throw new Error('El archivo supera el límite de 15 MB.')
  const allowedTypes = new Set([
    'application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/csv',
    'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ])
  if (!allowedTypes.has(file.type)) throw new Error('Solo se admiten PDF, imágenes, CSV y hojas de cálculo.')
  if (!['analisis_causa', 'plan_accion', 'implementacion', 'verificacion_eficacia'].includes(categoria)) throw new Error('Categoría inválida.')
  const ronda = await getRondaByCodigo(codigo)
  const participante = ronda ? await getRondaParticipantePT(ronda.id) : null
  if (!ronda || !participante) throw new Error('No tiene acceso a este caso.')
  // F3: documento del caso en Drive, visible solo para el participante y el equipo.
  const { archivoId } = await subirArchivoServidor({
    nombre: file.name,
    mimeType: file.type,
    contenido: file,
    tiposPermitidos: [...allowedTypes],
    tamanoMaximo: 15 * 1024 * 1024,
    destino: { visibilidad: 'participante', rondaId: ronda.id, rondaParticipanteId: participante.id, ruta: ['Rondas', ronda.codigo, 'Casos', casoId] },
  })
  await addPtCaseDocument({ casoId, categoria: categoria as 'analisis_causa' | 'plan_accion' | 'implementacion' | 'verificacion_eficacia', archivoId, nombreArchivo: file.name, contentType: file.type })
  revalidatePath(`/ronda/${codigo}/casos/${casoId}`)
}

export async function submitCaseAction(codigo: string, casoId: string) {
  await submitPtCase(casoId)
  revalidatePath(`/ronda/${codigo}/casos/${casoId}`)
}

export async function messageCaseAction(codigo: string, casoId: string, data: FormData) {
  await addPtCaseMessage(casoId, text(data, 'texto'))
  revalidatePath(`/ronda/${codigo}/casos/${casoId}`)
}
