'use server'

import { revalidatePath } from 'next/cache'
import { redirect, unstable_rethrow } from 'next/navigation'
import { datosErrorArchivo, inferirMimeType, mensajeErrorArchivo } from '@/lib/archivos'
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
  const datos = await getPtCase(casoId).catch((error) => {
    unstable_rethrow(error)
    return null
  })
  if (!datos || datos.admin || datos.caso.rondaId !== ronda.id) throw new Error('No tiene acceso a este caso.')
  return { ronda, participante, caso: datos.caso }
}

/**
 * F4 (punto 2 y #8): prepara la subida por trozos de un documento del caso (máx. 15 MB).
 * El caso se valida antes de crear nada en Drive; la carpeta usa `caso.codigo`.
 */
export async function iniciarSubidaCasoAction(codigo: string, casoId: string, meta: { nombre: string; mimeType: string; tamano: number }) {
  try {
    const { ronda, participante, caso } = await casoParaSubida(codigo, casoId)
    if (caso.estado !== 'abierto' && caso.estado !== 'esperando_participante') throw new Error('El caso no admite documentos en este estado.')
    return await iniciarSubidaSegura({
      ...meta,
      mimeType: inferirMimeType(meta.nombre, meta.mimeType),
      tiposPermitidos: TIPOS_CASO,
      tamanoMaximo: TAMANO_MAXIMO_CASO,
      destino: { visibilidad: 'participante', rondaId: ronda.id, rondaParticipanteId: participante.id, entidadTipo: 'sgcCasos', ruta: ['Rondas', ronda.codigo, 'Casos', caso.codigo] },
    })
  } catch (error) {
    unstable_rethrow(error)
    return { ok: false as const, error: mensajeErrorArchivo(error, 'No fue posible preparar la subida.') }
  }
}

export async function uploadCaseDocumentAction(codigo: string, casoId: string, data: FormData) {
  const categoria = text(data, 'categoria')
  // El archivo ya está en Drive (subido por trozos); nombre, tipo y tamaño salen de Convex.
  const archivoId = text(data, 'archivo_id')
  try {
    if (!(CATEGORIAS_CASO as readonly string[]).includes(categoria)) throw new Error('Categoría inválida.')
    // Convex comprueba el estado del caso y reconoce reintentos de versiones ya registradas.
    await casoParaSubida(codigo, casoId)
    const archivo = await infoArchivoSubido(archivoId)
    if (!TIPOS_CASO.includes(archivo.mimeType) || archivo.tamano > TAMANO_MAXIMO_CASO) throw new Error('Solo se admiten PDF, imágenes, CSV y hojas de cálculo de hasta 15 MB.')
    await addPtCaseDocument({ casoId, categoria: categoria as CategoriaCaso, archivoId: archivo.archivoId, nombreArchivo: archivo.nombre, contentType: archivo.mimeType })
  } catch (error) {
    unstable_rethrow(error)
    // Un conflicto de vínculo identifica un archivo ya usado. En fallos ambiguos,
    // el retiro condicional comprueba en Convex que siga sin vincular.
    if (archivoId && datosErrorArchivo(error)?.codigo !== 409) await retirar(archivoId, { soloSinVincular: true }).catch((e) => console.error('[casos] no se retiró el archivo huérfano', archivoId, e))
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
