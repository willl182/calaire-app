import { getSgcRondaDocumento, SGC_FORMATOS_FASE_1, type SgcFase, type SgcFormatoCodigo } from './catalog'

export function bloqueaCierreVigente(codigo: string, porDefecto: boolean) {
  return getSgcRondaDocumento(codigo)?.bloqueaCierre ?? porDefecto
}

export type SgcItemEstado = 'completo' | 'pendiente' | 'no_aplica' | 'advertencia'

export type SgcCoverageInput = {
  planFinalizado: boolean
  revisionFinalizada: boolean
  snapshotsPlan: number
  snapshotsRevision: number
  participantesEsperados: number
  participantesReclamados: number
  fichasEnviadasReclamados: number
  codigosDuplicados: string[]
  codigosProvisionales: string[]
  enviosFinales: number
  enviosEsperados: number
  evidenciasVigentes: Partial<Record<SgcFormatoCodigo, boolean>>
  justificacionesVigentes: Partial<Record<SgcFormatoCodigo, { razon: string; updatedAt: number; updatedBy: string }>>
  fPsea11NoAplica: boolean
  fPsea11Razon: string | null
  hitosBloqueantesPendientes: number
}

export type SgcChecklistItem = {
  codigo: SgcFormatoCodigo
  nombre: string
  fase: SgcFase
  modo: string
  critico: boolean
  bloqueaCierre: boolean
  estado: SgcItemEstado
  responsable: string
  ultimaActualizacion: string | null
  vinculo: string | null
  observaciones: string
  bloqueante: boolean
}

export function detectarCodigosProvisionales(codigos: Array<string | null | undefined>) {
  return codigos
    .filter((codigo): codigo is string => Boolean(codigo))
    .filter((codigo) => /^(pendiente|tmp|temp|provisional|sin-?codigo)/i.test(codigo.trim()))
}

export function derivarBloqueantes(items: SgcChecklistItem[]) {
  return items
    .filter((item) => item.bloqueante)
    .map((item) => `${item.codigo}: ${item.observaciones}`)
}

export function agruparChecklistPorFase(items: SgcChecklistItem[]) {
  return items.reduce<Record<SgcFase, SgcChecklistItem[]>>(
    (acc, item) => {
      acc[item.fase].push(item)
      return acc
    },
    { planeacion: [], convocatoria: [], ejecucion: [], evaluacion: [], cierre: [] }
  )
}

/** F-PSEA-05 y F-PSEA-05A comparten el criterio de la decisión 19 en el resumen y el cierre. */
export function cumplimientoCuposReclamados(input: Pick<
  SgcCoverageInput,
  'participantesReclamados' | 'fichasEnviadasReclamados' | 'justificacionesVigentes'
>) {
  const hayCuposReclamados = input.participantesReclamados > 0
  return {
    f05Ok: hayCuposReclamados || Boolean(input.justificacionesVigentes['F-PSEA-05']?.razon.trim()),
    f05aOk: (hayCuposReclamados && input.fichasEnviadasReclamados >= input.participantesReclamados) ||
      Boolean(input.justificacionesVigentes['F-PSEA-05A']?.razon.trim()),
  }
}

export function calcularChecklistSgc(input: SgcCoverageInput): SgcChecklistItem[] {
  const { f05Ok, f05aOk } = cumplimientoCuposReclamados(input)
  return SGC_FORMATOS_FASE_1.map((formato) => {
    let estado: SgcItemEstado = 'pendiente'
    let observaciones = formato.descripcion
    let vinculo: string | null = null
    let responsable = 'Coordinacion SGC'
    let ultimaActualizacion: string | null = null
    const justificacion = input.justificacionesVigentes[formato.codigo]

    if (formato.codigo === 'F-PSEA-03' || formato.codigo === 'F-PSEA-06') {
      const completo = input.planFinalizado && input.snapshotsPlan > 0
      estado = completo ? 'completo' : 'pendiente'
      vinculo = 'Plan de ronda'
      observaciones = completo
        ? `Plan finalizado con ${input.snapshotsPlan} snapshot(s).`
        : 'Plan pendiente de finalizar o sin snapshot.'
    } else if (formato.codigo === 'F-PSEA-05') {
      estado = f05Ok ? 'completo' : 'pendiente'
      vinculo = `${input.participantesReclamados}/${input.participantesEsperados} cupos reclamados`
      observaciones = justificacion?.razon.trim()
        ? `Justificado: ${justificacion.razon}`
        : f05Ok
        ? 'Hay al menos un cupo reclamado.'
        : 'Debe haber al menos un cupo reclamado o una justificación F-PSEA-05.'
      if (justificacion?.razon.trim()) {
        responsable = justificacion.updatedBy
        ultimaActualizacion = new Date(justificacion.updatedAt).toISOString()
      }
    } else if (formato.codigo === 'F-PSEA-05A') {
      estado = f05aOk ? 'completo' : 'pendiente'
      vinculo = `${input.fichasEnviadasReclamados}/${input.participantesReclamados} fichas`
      observaciones = justificacion?.razon.trim()
        ? `Justificado: ${justificacion.razon}`
        : f05aOk ? 'Fichas de los cupos reclamados enviadas.' : 'Complete las fichas de los cupos reclamados o registre una justificación F-PSEA-05A.'
      if (justificacion?.razon.trim()) {
        responsable = justificacion.updatedBy
        ultimaActualizacion = new Date(justificacion.updatedAt).toISOString()
      }
    } else if (formato.codigo === 'F-PSEA-07') {
      const completo =
        input.participantesEsperados > 0 &&
        input.codigosDuplicados.length === 0 &&
        input.codigosProvisionales.length === 0
      estado = completo ? 'completo' : 'pendiente'
      vinculo = 'Codigos de participante'
      observaciones = completo
        ? 'Codigos unicos y no provisionales.'
        : 'Hay codigos faltantes, duplicados o provisionales.'
    } else if (formato.codigo === 'F-PSEA-12') {
      const completo = input.enviosEsperados === 0 || input.enviosFinales >= input.enviosEsperados
      estado = completo || justificacion ? 'completo' : 'pendiente'
      vinculo = `${input.enviosFinales}/${input.enviosEsperados} envios finales`
      observaciones = justificacion
        ? `Justificado: ${justificacion.razon}`
        : completo ? 'Envios finales cubiertos.' : 'Hay envios finales pendientes.'
      if (justificacion) {
        responsable = justificacion.updatedBy
        ultimaActualizacion = new Date(justificacion.updatedAt).toISOString()
      }
    } else if (formato.codigo === 'F-PSEA-13') {
      const completo = input.revisionFinalizada && input.snapshotsRevision > 0
      estado = completo ? 'completo' : 'pendiente'
      vinculo = 'Revision de datos'
      observaciones = completo
        ? `Revision finalizada con ${input.snapshotsRevision} snapshot(s).`
        : 'Revision pendiente o sin snapshot.'
    } else if (formato.codigo === 'F-PSEA-14') {
      const vigente = Boolean(input.evidenciasVigentes['F-PSEA-14'])
      if (vigente) {
        estado = 'completo'
        vinculo = 'Evidencia vigente'
        observaciones = 'Evidencia de queja, NC o accion correctiva cargada.'
      } else if (justificacion) {
        estado = 'no_aplica'
        vinculo = 'No aplica'
        observaciones = `No aplica: ${justificacion.razon}`
        responsable = justificacion.updatedBy
        ultimaActualizacion = new Date(justificacion.updatedAt).toISOString()
      } else {
        estado = 'pendiente'
        observaciones = 'Cargue la evidencia del caso o documente que no aplica.'
      }
    } else if (formato.codigo === 'F-PSEA-11') {
      const completo = input.fPsea11NoAplica && Boolean(input.fPsea11Razon?.trim())
      estado = completo ? 'no_aplica' : 'pendiente'
      vinculo = 'No aplica'
      observaciones = completo ? input.fPsea11Razon! : 'Debe documentarse la razon de no aplica.'
    } else {
      const vigente = Boolean(input.evidenciasVigentes[formato.codigo])
      estado = vigente ? 'completo' : 'pendiente'
      vinculo = vigente ? 'Evidencia vigente' : null
      observaciones = vigente ? 'Evidencia vigente cargada.' : 'Falta evidencia vigente.'
    }

    if (formato.codigo === 'F-PSEA-12' && input.hitosBloqueantesPendientes > 0) {
      estado = estado === 'completo' ? 'advertencia' : estado
      observaciones = `${observaciones} Hay ${input.hitosBloqueantesPendientes} hito(s) bloqueante(s) pendiente(s).`
    }

    return {
      codigo: formato.codigo,
      nombre: formato.nombre,
      fase: formato.fase,
      modo: formato.modo,
      critico: formato.critico,
      bloqueaCierre: formato.bloqueaCierre,
      estado,
      responsable,
      ultimaActualizacion,
      vinculo,
      observaciones,
      // La politica de cierre sale del catalogo del expediente cuando el formato esta en el:
      // los "si aplica" (F-PSEA-11, F-PSEA-14) no bloquean el cierre (decisiones 13 y 16).
      bloqueante: bloqueaCierreVigente(formato.codigo, formato.bloqueaCierre) && (estado === 'pendiente' || estado === 'advertencia'),
    }
  })
}
