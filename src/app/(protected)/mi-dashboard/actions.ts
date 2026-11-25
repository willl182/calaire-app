'use server'

import { revalidatePath } from 'next/cache'
import { redirect, unstable_rethrow } from 'next/navigation'
import { createComentarioRonda, marcarNotificacionLeida } from '@/server/sgc'

function parseText(formData: FormData, key: string) {
  return String(formData.get(key) ?? '').trim()
}

export async function crearComentarioParticipanteAction(formData: FormData) {
  const rondaId = parseText(formData, 'ronda_id')
  try {
    await createComentarioRonda(rondaId, parseText(formData, 'mensaje'))
    revalidatePath('/mi-dashboard')
    redirect(`/mi-dashboard?success=${encodeURIComponent('Comentario enviado.')}`)
  } catch (error) {
    unstable_rethrow(error)
    redirect(`/mi-dashboard?error=${encodeURIComponent(error instanceof Error ? error.message : 'No fue posible enviar el comentario.')}`)
  }
}

export async function marcarNotificacionLeidaAction(formData: FormData) {
  try {
    await marcarNotificacionLeida(parseText(formData, 'notificacion_id'))
    revalidatePath('/mi-dashboard')
    redirect(`/mi-dashboard?success=${encodeURIComponent('Notificación marcada como leída.')}`)
  } catch (error) {
    unstable_rethrow(error)
    redirect(`/mi-dashboard?error=${encodeURIComponent(error instanceof Error ? error.message : 'No fue posible actualizar la notificación.')}`)
  }
}
