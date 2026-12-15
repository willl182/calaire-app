'use server'

// Pestaña SGC simplificada: fechas del calendario del participante y carga directa del acta.
import { revalidatePath } from 'next/cache'
import { unstable_rethrow } from 'next/navigation'
import { actualizarHitoRonda, crearHitoRonda } from '@/server/sgc'
import { pageUrl, parseHitoEstado, parseText, redirectWith, requireAdmin } from './comunes'

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/

function leerFecha(formData: FormData) {
  const fecha = parseText(formData, 'fecha_objetivo')
  if (!FECHA_RE.test(fecha)) throw new Error('Indique una fecha válida.')
  return fecha
}

/** Agrega una fecha al calendario de la ronda; el participante la ve en su Calendario. */
export async function agregarFechaAction(formData: FormData) {
  await requireAdmin()
  const rondaId = parseText(formData, 'ronda_id')
  try {
    const nombre = parseText(formData, 'nombre')
    if (!nombre) throw new Error('Indique el nombre de la fecha.')
    await crearHitoRonda({
      rondaId,
      codigo: parseText(formData, 'codigo') || `FECHA-${Date.now().toString(36).toUpperCase()}`,
      nombre,
      fase: parseText(formData, 'fase') || 'ronda',
      fechaObjetivo: leerFecha(formData),
      fechaReal: null,
      estado: 'pendiente',
      responsable: 'Coordinacion',
      visibleParticipante: true,
      bloqueaCierre: false,
      formatoRelacionado: null,
      notas: null,
    })
    revalidatePath(pageUrl(rondaId))
    redirectWith(rondaId, 'success', 'Fecha agregada.')
  } catch (error) {
    unstable_rethrow(error)
    redirectWith(rondaId, 'error', error instanceof Error ? error.message : 'No fue posible agregar la fecha.')
  }
}

/** Cambia nombre o fecha (y la deja visible) o la quita del calendario del participante. */
export async function guardarFechaAction(formData: FormData) {
  await requireAdmin()
  const rondaId = parseText(formData, 'ronda_id')
  const quitar = parseText(formData, 'accion') === 'quitar'
  try {
    await actualizarHitoRonda({
      hitoId: parseText(formData, 'hito_id'),
      codigo: parseText(formData, 'codigo'),
      nombre: parseText(formData, 'nombre') || parseText(formData, 'nombre_actual'),
      fase: parseText(formData, 'fase') || 'ronda',
      fechaObjetivo: quitar ? parseText(formData, 'fecha_actual') || null : leerFecha(formData),
      fechaReal: parseText(formData, 'fecha_real') || null,
      estado: parseHitoEstado(parseText(formData, 'estado')),
      responsable: parseText(formData, 'responsable') || 'Coordinacion',
      visibleParticipante: !quitar,
      bloqueaCierre: parseText(formData, 'bloquea_cierre') === 'on',
      formatoRelacionado: parseText(formData, 'formato_relacionado') || null,
      notas: parseText(formData, 'notas') || null,
    })
    revalidatePath(pageUrl(rondaId))
    redirectWith(rondaId, 'success', quitar ? 'Fecha quitada del calendario del participante.' : 'Fecha guardada.')
  } catch (error) {
    unstable_rethrow(error)
    redirectWith(rondaId, 'error', error instanceof Error ? error.message : 'No fue posible guardar la fecha.')
  }
}
