'use node'

import { v } from 'convex/values'
import { internal } from '../_generated/api'
import { internalAction } from '../_generated/server'
import { buscarArchivosPorCalaireId, driveConfigurado, DriveHttpError, moverAPapeleraDrive } from '../_lib/driveNode'

// Ajustes Ola F (H2): papelera de Drive reintentable. Módulo de Node (solo actions):
// procesa por lotes los archivos `retirado` o `fallido` cuyo binario sigue pendiente de
// enviarse a la papelera de Google Drive. Si no hay `driveFileId` (p. ej. confirmación
// perdida en `fallido`), espera al menos 30 min desde `retiradoAt` (M1) y busca el
// binario por `appProperties.calaireArchivoId`.

const LOTE_PAPELERA = 50

export async function enviarAPapeleraIdempotente(driveFileId: string) {
  try {
    await moverAPapeleraDrive(driveFileId)
  } catch (error) {
    // 404 significa que el binario ya no existe en Drive: se da por resuelto.
    if (error instanceof DriveHttpError && error.status === 404) return
    throw error
  }
}

export const procesarPapeleraPendiente = internalAction({
  args: { ahora: v.optional(v.number()), cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // Si Convex no tiene credenciales de Drive configuradas, no hace nada y conserva
    // las tareas pendientes sin incrementar intentos ni fallar.
    if (!driveConfigurado()) return { procesados: 0, fallidos: 0 }

    const ahora = args.ahora ?? Date.now()
    const { pendientes, cursor } = await ctx.runQuery(internal.archivos.limpieza.listarPapeleraPendiente, {
      limite: LOTE_PAPELERA, ahora, cursor: args.cursor,
    })
    let procesados = 0
    let fallidos = 0

    for (const archivo of pendientes) {
      try {
        if (archivo.driveFileId) {
          await enviarAPapeleraIdempotente(archivo.driveFileId)
          await ctx.runMutation(internal.archivos.limpieza.marcarPapeleraCompletada, {
            archivoId: archivo._id, ahora, driveFileId: archivo.driveFileId,
          })
        } else {
          const encontrados = await buscarArchivosPorCalaireId(String(archivo._id))
          if (encontrados.length === 0) {
            const cerrada = await ctx.runMutation(internal.archivos.limpieza.registrarBusquedaVaciaPapelera, {
              archivoId: archivo._id, ahora,
            })
            if (cerrada) procesados += 1
            continue
          }
          for (const driveId of encontrados) {
            await enviarAPapeleraIdempotente(driveId)
          }
          await ctx.runMutation(internal.archivos.limpieza.marcarPapeleraCompletada, {
            archivoId: archivo._id,
            ahora,
            driveFileId: encontrados[0],
          })
        }
        procesados += 1
      } catch (error) {
        await ctx.runMutation(internal.archivos.limpieza.registrarFalloPapelera, {
          archivoId: archivo._id,
          error: error instanceof Error ? error.message : 'Error al enviar a la papelera de Drive.',
        })
        fallidos += 1
      }
    }

    if (cursor) {
      await ctx.scheduler.runAfter(0, internal.archivos.papelera.procesarPapeleraPendiente, { ahora, cursor })
    }

    return { procesados, fallidos }
  },
})
