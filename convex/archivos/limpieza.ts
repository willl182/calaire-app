import { v } from 'convex/values'
import { internal } from '../_generated/api'
import { internalMutation } from '../_generated/server'

// F4 (punto 5): las subidas `pendiente` abandonadas (pestaña cerrada, red caída,
// certificado cuya action falló) se marcan `fallido` a las 24 h. Drive descarta por sí
// mismo las sesiones resumables sin terminar (caducan a la semana) y no crea el archivo
// hasta recibir el último trozo, así que no queda binario que mandar a la papelera.

export const ANTIGUEDAD_MAXIMA_MS = 24 * 60 * 60 * 1000
const LOTE = 200

export const marcarSubidasAbandonadas = internalMutation({
  args: { ahora: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const ahora = args.ahora ?? Date.now()
    const limite = ahora - ANTIGUEDAD_MAXIMA_MS
    const viejas = await ctx.db
      .query('archivos')
      .withIndex('by_estado_and_subidoAt', (q) => q.eq('estado', 'pendiente').lt('subidoAt', limite))
      .take(LOTE)
    for (const archivo of viejas) {
      await ctx.db.patch(archivo._id, { estado: 'fallido', driveSesionUrl: null, retiradoAt: ahora, retiradoPor: 'sistema:subida-abandonada' })
    }
    // Si quedan más, se continúa en otra transacción (evita límites de lectura/escritura).
    if (viejas.length === LOTE) await ctx.scheduler.runAfter(0, internal.archivos.limpieza.marcarSubidasAbandonadas, { ahora })
    return { marcadas: viejas.length }
  },
})
