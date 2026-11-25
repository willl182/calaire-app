'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { inferirMimeType } from '@/lib/archivos'
import { retirar, subirArchivoServidor } from '@/server/files'
import { addPtCaseDocument, addPtCaseMessage, createPtCase, getPtCase, getRondaByCodigo, getRondaParticipantePT, submitPtCase } from '@/server/rondas'

function text(data: FormData, key: string) { return String(data.get(key) ?? '').trim() }

export async function createCaseAction(codigo: string, rondaId: string, data: FormData) {
  const tipo = text(data, 'tipo')
  if (!['consulta', 'queja', 'apelacion'].includes(tipo)) throw new Error('Tipo de caso inválido.')
  const id = await createPtCase({ rondaId, tipo: tipo as 'consulta' | 'queja' | 'apelacion', titulo: text(data, 'titulo'), descripcion: text(data, 'descripcion') })
  redirect(`/ronda/${codigo}/casos/${id}`)
}

const CATEGORIAS_CASO = ['analisis_causa', 'plan_accion', 'implementacion', 'verificacion_eficacia'] as const
type CategoriaCaso = (typeof CATEGORIAS_CASO)[number]
const TAMANO_MAXIMO_CASO = 15 * 1024 * 1024
const TIPOS_CASO = [
  'application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/csv',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]

/**
 * F4 (#8): antes de tocar Drive se comprueba que el caso exista, sea del participante
 * (la query de Convex lo exige), pertenezca a la ronda y admita documentos.
 */
async function casoParaSubida(codigo: string, casoId: string) {
  const ronda = await getRondaByCodigo(codigo)
  const participante = ronda ? await getRondaParticipantePT(ronda.id) : null
  if (!ronda || !participante) throw new Error('No tiene acceso a este caso.')
  const datos = await getPtCase(casoId).catch(() => null)
  if (!datos || datos.admin || datos.caso.rondaId !== ronda.id) throw new Error('No tiene acceso a este caso.')
  if (datos.caso.estado !== 'abierto' && datos.caso.estado !== 'esperando_participante') throw new Error('El caso no admite documentos en este estado.')
  return { ronda, participante, caso: datos.caso }
}

export async function uploadCaseDocumentAction(codigo: string, casoId: string, data: FormData) {
  const file = data.get('archivo')
  const categoria = text(data, 'categoria')
  if (!(file instanceof File) || !file.size) throw new Error('Seleccione un archivo.')
  if (file.size > TAMANO_MAXIMO_CASO) throw new Error('El archivo supera el límite de 15 MB.')
  const mimeType = inferirMimeType(file.name, file.type)
  if (!TIPOS_CASO.includes(mimeType)) throw new Error('Solo se admiten PDF, imágenes, CSV y hojas de cálculo.')
  if (!(CATEGORIAS_CASO as readonly string[]).includes(categoria)) throw new Error('Categoría inválida.')
  const { ronda, participante, caso } = await casoParaSubida(codigo, casoId)
  // F3: documento del caso en Drive, visible solo para el participante y el equipo.
  const { archivoId } = await subirArchivoServidor({
    nombre: file.name,
    mimeType,
    contenido: file,
    tiposPermitidos: TIPOS_CASO,
    tamanoMaximo: TAMANO_MAXIMO_CASO,
    destino: { visibilidad: 'participante', rondaId: ronda.id, rondaParticipanteId: participante.id, entidadTipo: 'sgcCasos', ruta: ['Rondas', ronda.codigo, 'Casos', caso.codigo] },
  })
  try {
    await addPtCaseDocument({ casoId, categoria: categoria as CategoriaCaso, archivoId, nombreArchivo: file.name, contentType: mimeType })
  } catch (error) {
    // El archivo aún no está vinculado: se retira para no dejarlo huérfano en Drive.
    await retirar(archivoId).catch((e) => console.error('[casos] no se retiró el archivo huérfano', archivoId, e))
    throw error
  }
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
