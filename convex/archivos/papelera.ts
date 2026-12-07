'use node'

import { v } from 'convex/values'
import { internal } from '../_generated/api'
import { internalAction } from '../_generated/server'
import { buscarArchivosPorCalaireId, driveConfigurado, DriveHttpError, moverAPapeleraDrive } from '../_lib/driveNode'
import { ESPERA_BUSQUEDA_DRIVE_MS } from './vinculo'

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
  args: { ahora: v.optional(v.number()) },
  handler: async (ctx, args) => {
    // Si Convex no tiene credenciales de Drive configuradas, no hace nada y conserva
    // las tareas pendientes sin incrementar intentos ni fallar.
    if (!driveConfigurado()) return { procesados: 0, fallidos: 0 }

    const ahora = args.ahora ?? Date.now()
    const pendientes = await ctx.runQuery(internal.archivos.limpieza.listarPapeleraPendiente, { limite: LOTE_PAPELERA })
    let procesados = 0
    let fallidos = 0
    let diferidos = 0

    for (const archivo of pendientes) {
      // Defensa en profundidad: nunca tocar un registro que no sea `retirado` o `fallido`.
      if (archivo.estado !== 'retirado' && archivo.estado !== 'fallido') continue
      try {
        if (archivo.driveFileId) {
          await enviarAPapeleraIdempotente(archivo.driveFileId)
          await ctx.runMutation(internal.archivos.limpieza.marcarPapeleraCompletada, {
            archivoId: archivo._id, ahora, driveFileId: archivo.driveFileId,
          })
        } else {
          // M1: esperar al menos 30 min desde `retiradoAt` antes de buscar por `calaireArchivoId`,
          // para evitar marcar completada una subida cuyo último trozo aún está en vuelo.
          const desde = archivo.papeleraUltimaBusquedaVaciaAt ?? archivo.retiradoAt ?? archivo.subidoAt
          if (ahora - desde < ESPERA_BUSQUEDA_DRIVE_MS) {
            diferidos += 1
            continue
          }
          const encontrados = await buscarArchivosPorCalaireId(String(archivo._id))
          if (encontrados.length === 0) {
            const cerrada = await ctx.runMutation(internal.archivos.limpieza.registrarBusquedaVaciaPapelera, {
              archivoId: archivo._id, ahora,
            })
            if (cerrada) procesados += 1
            else diferidos += 1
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

    // Si llenó el lote sin fallos ni diferidos, drena el siguiente lote en otra acción;
    // si hubo fallos o diferidos, espera a la próxima corrida del cron para evitar bucles apretados.
    if (pendientes.length === LOTE_PAPELERA && fallidos === 0 && diferidos === 0 && procesados > 0) {
      await ctx.scheduler.runAfter(0, internal.archivos.papelera.procesarPapeleraPendiente, { ahora: args.ahora })
    }

    return { procesados, fallidos }
  },
})
