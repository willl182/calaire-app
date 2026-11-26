'use node'

import { v } from 'convex/values'
import { internalAction } from '../_generated/server'

// Ajustes Ola F (H2): papelera de Drive reintentable. Módulo de Node (solo actions):
// procesa los archivos retirados cuyo binario sigue pendiente de ir a la papelera.
// Esqueleto: la lógica se completa en el hito de ciclo de vida de archivos.
export const procesarPapeleraPendiente = internalAction({
  args: { ahora: v.optional(v.number()) },
  handler: async () => {
    return { procesados: 0, fallidos: 0 }
  },
})
