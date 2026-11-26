import { tieneArchivoRef } from '../../../convex/_lib/archivoRef'
import { evaluarRotulado } from '../../../convex/_lib/sgc/expediente'

export function normalizeCodigoDocumento(codigo: string) {
  return codigo.trim().toUpperCase()
}

export type DriveCierreRecursoInput = {
  codigo: string
  estado: string
  webUrl?: string | null
  notas?: string | null
  definitivo?: { webUrl?: string | null; storageId?: string | null; archivoId?: string | null } | null
  usadoEnRonda?: boolean | null
  critico?: boolean | null
  bloqueaCierre?: boolean | null
}

export type DriveCierreEtapaInput = {
  documentos: readonly {
    codigo: string
    nombre: string
    evaluacionNativa?: boolean
    noAplicaSinJustificacion?: boolean
    critico?: boolean | null
    bloqueaCierre?: boolean | null
  }[]
}

export type DriveCierreCalidad = {
  totalDocumentos: number
  recursosDocumentales: number
  bloqueantes: string[]
  pendientesCriticos: string[]
  advertencias: string[]
}

/**
 * Clasifica los pendientes documentales del explorador de Drive en bloqueantes,
 * pendientes críticos y advertencias según la política de cada documento.
 * `evaluarTransicionesDocumentales` aplica la regla de transición en Convex.
 * Desde activa, pasar a documentación pendiente exige los requisitos operativos
 * y muestra los pendientes documentales como avisos. Para cerrar deben cumplirse
 * todos los requisitos operativos y documentales exigibles y estar vigente la
 * aprobación de EVID-CIERRE.
 */
export function evaluateDriveCierreCalidad(
  documentos: readonly DriveCierreRecursoInput[],
  etapas: readonly DriveCierreEtapaInput[]
): DriveCierreCalidad {
  const totalDocumentos = etapas.reduce((total, etapa) => total + etapa.documentos.length, 0)
  if (documentos.length === 0) {
    return {
      totalDocumentos,
      recursosDocumentales: 0,
      bloqueantes: ['Expediente Drive no inicializado: inicialice o repare el expediente documental antes de cerrar.'],
      pendientesCriticos: [],
      advertencias: [],
    }
  }

  const byCodigo = new Map(documentos.map((recurso) => [normalizeCodigoDocumento(recurso.codigo), recurso]))
  const bloqueantes: string[] = []
  const pendientesCriticos: string[] = []
  const advertencias: string[] = []

  const reportarPendiente = (
    mensaje: string,
    politica: Pick<DriveCierreRecursoInput, 'critico' | 'bloqueaCierre'>
  ) => {
    const bloqueaCierre = politica.bloqueaCierre ?? true
    if (bloqueaCierre) bloqueantes.push(mensaje)
    else if (politica.critico === true) pendientesCriticos.push(mensaje)
    else advertencias.push(mensaje)
  }

  for (const etapa of etapas) {
    for (const documento of etapa.documentos) {
      if (documento.evaluacionNativa) continue
      const codigo = normalizeCodigoDocumento(documento.codigo)
      const recurso = byCodigo.get(codigo)
      const label = `${codigo} ${documento.nombre}`
      if (!recurso) {
        reportarPendiente(`${label}: recurso Drive faltante`, documento)
        continue
      }

      const tieneJustificacion = Boolean(recurso.notas?.trim())

      if (recurso.estado === 'retirado') {
        reportarPendiente(`${label}: recurso retirado`, recurso)
        continue
      }

      if (recurso.estado === 'no_aplica') {
        if (!tieneJustificacion && !documento.noAplicaSinJustificacion) reportarPendiente(`${label}: no aplica sin justificacion`, recurso)
        continue
      }

      if (codigo === 'F-PSEA-20') {
        const rotulado = evaluarRotulado(recurso)
        if (rotulado.estado !== 'completo') reportarPendiente(`${label}: ${rotulado.motivo}`, recurso)
        continue
      }

      const archivoSubido = tieneArchivoRef(recurso.definitivo?.storageId, recurso.definitivo?.archivoId)
      const tieneDocumento = archivoSubido || Boolean(recurso.webUrl?.trim())
      const tieneDefinitivo = archivoSubido || Boolean(recurso.definitivo?.webUrl?.trim())

      if (recurso.estado === 'reemplazado') {
        if (!tieneDocumento || !tieneJustificacion) {
          reportarPendiente(`${label}: reemplazado sin archivo o enlace vigente, o sin motivo`, recurso)
        }
        continue
      }

      if (!tieneDocumento) {
        reportarPendiente(`${label}: falta enlace editable`, recurso)
        continue
      }

      const completo = recurso.estado === 'diligenciado'
      if (recurso.critico === true && !completo) {
        reportarPendiente(`${label}: formato critico no diligenciado`, recurso)
        continue
      }

      if ((recurso.estado === 'diligenciado' || recurso.estado === 'creado') && !tieneDefinitivo) {
        advertencias.push(`${label}: definitivo recomendado ausente`)
      }
    }
  }

  return {
    totalDocumentos,
    recursosDocumentales: documentos.length,
    bloqueantes,
    pendientesCriticos,
    advertencias,
  }
}
