import { cronJobs } from 'convex/server'
import { internal } from './_generated/api'
import { CORTE_HUERFANOS_MS } from './archivos/limpieza'

const crons = cronJobs()

// 13:05 UTC = 08:05 en America/Bogota (UTC-5 todo el año).
crons.cron('recordatorios de hitos PT', '5 13 * * *', internal.pt.calendar.scheduleDailyReminders, {})

// F4 (punto 5) + H2: subidas pendientes con más de 24 h → `fallido` (con verificación en Drive).
crons.interval('subidas de archivos abandonadas', { hours: 1 }, internal.archivos.limpieza.marcarSubidasAbandonadas, {})

// H2 (punto 5) + I2: archivos activos de Drive sin vincular con más de 24 h → `retirado`
// (solo confirmados desde el corte del hito; los anteriores se revisan en modo `dryRun`).
crons.interval('archivos activos sin vincular', { hours: 1 }, internal.archivos.limpieza.retirarHuerfanosSinVincular, {
  soloConfirmadosDesde: CORTE_HUERFANOS_MS,
})

// H2 (puntos 4 y 6): envío reintentable a la papelera de Drive de retirados y fallidos.
crons.interval('papelera pendiente de Google Drive', { minutes: 15 }, internal.archivos.papelera.procesarPapeleraPendiente, {})

export default crons
