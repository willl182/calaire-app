'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { inferirMimeType, mensajeErrorArchivo } from '@/lib/archivos'
import { iniciarSubidaSegura, infoArchivoSubido, retirar } from '@/server/files'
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

/**
 * F4 (punto 2 y #8): prepara la subida por trozos de un documento del caso (máx. 15 MB).
 * El caso se valida antes de crear nada en Drive; la carpeta usa `caso.codigo`.
 */
export async function iniciarSubidaCasoAction(codigo: string, casoId: string, meta: { nombre: string; mimeType: string; tamano: number }) {
  try {
    const { ronda, participante, caso } = await casoParaSubida(codigo, casoId)
    return await iniciarSubidaSegura({
      ...meta,
      mimeType: inferirMimeType(meta.nombre, meta.mimeType),
      tiposPermitidos: TIPOS_CASO,
      tamanoMaximo: TAMANO_MAXIMO_CASO,
      destino: { visibilidad: 'participante', rondaId: ronda.id, rondaParticipanteId: participante.id, entidadTipo: 'sgcCasos', ruta: ['Rondas', ronda.codigo, 'Casos', caso.codigo] },
    })
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'No fue posible preparar la subida.' }
  }
}

export async function uploadCaseDocumentAction(codigo: string, casoId: string, data: FormData) {
  const categoria = text(data, 'categoria')
  // El archivo ya está en Drive (subido por trozos); nombre, tipo y tamaño salen de Convex.
  const archivoId = text(data, 'archivo_id')
  try {
    if (!(CATEGORIAS_CASO as readonly string[]).includes(categoria)) throw new Error('Categoría inválida.')
    // El caso puede haberse cerrado entre la subida y el envío: se vuelve a validar aquí dentro.
    await casoParaSubida(codigo, casoId)
    const archivo = await infoArchivoSubido(archivoId)
    if (!TIPOS_CASO.includes(archivo.mimeType) || archivo.tamano > TAMANO_MAXIMO_CASO) throw new Error('Solo se admiten PDF, imágenes, CSV y hojas de cálculo de hasta 15 MB.')
    await addPtCaseDocument({ casoId, categoria: categoria as CategoriaCaso, archivoId: archivo.archivoId, nombreArchivo: archivo.nombre, contentType: archivo.mimeType })
  } catch (error) {
    // F4 (#8): el archivo aún no está vinculado: se retira (solo si es propio y sin vincular)
    // para no dejarlo huérfano en Drive.
    if (archivoId) await retirar(archivoId, { soloSinVincular: true }).catch((e) => console.error('[casos] no se retiró el archivo huérfano', archivoId, e))
    return { ok: false as const, error: mensajeErrorArchivo(error, 'No fue posible registrar la versión.') }
  }
  revalidatePath(`/ronda/${codigo}/casos/${casoId}`)
  return { ok: true as const }
}

export async function submitCaseAction(codigo: string, casoId: string) {
  await submitPtCase(casoId)
  revalidatePath(`/ronda/${codigo}/casos/${casoId}`)
}

export async function messageCaseAction(codigo: string, casoId: string, data: FormData) {
  await addPtCaseMessage(casoId, text(data, 'texto'))
  revalidatePath(`/ronda/${codigo}/casos/${casoId}`)
}
