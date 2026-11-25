import { cronJobs } from 'convex/server'
import { internal } from './_generated/api'

const crons = cronJobs()

// 13:05 UTC = 08:05 en America/Bogota (UTC-5 todo el año).
crons.cron('recordatorios de hitos PT', '5 13 * * *', internal.pt.calendar.scheduleDailyReminders, {})

// F4 (punto 5): subidas pendientes con más de 24 h → `fallido`.
crons.interval('subidas de archivos abandonadas', { hours: 1 }, internal.archivos.limpieza.marcarSubidasAbandonadas, {})

export default crons
