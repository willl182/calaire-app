import Link from 'next/link'
import { tieneEvaluacionNativa } from '@/server/sgc/expediente'
import { definitivoEsArchivoSubido, esRecursoVisibleParaParticipante } from '@/server/sgc/drive-visibility'
import type { SgcAvanceItem, SgcDriveRecurso } from '@/server/sgc'
import {
  aprobarDocumentoExpedienteAction,
  cambiarEstadoDriveAction,
  cambiarVisibilidadDriveAction,
  crearDriveGoogleAction,
} from './actions'
import { SubmitButton } from '@/components/ui/SubmitButton'

type Props = {
  item: SgcAvanceItem
  recurso: SgcDriveRecurso | undefined
  rondaId: string
  rondaCodigo: string
  rondaNombre: string
  detalleHref: string | null
  driveGoogleReady: boolean
  tienePlantillaDrive: boolean
}

/** Documentos con exportación CSV autollenada desde la app (B2). */
export const EXPORTABLES_CSV = new Set(['F-PSEA-01', 'F-PSEA-02', 'F-PSEA-04'])
/** Documentos con aprobación explícita del coordinador (decisiones 5 y 17). */
const APROBABLES: Record<string, { aprobar: string; retirar: string }> = {
  'F-PSEA-05': { aprobar: 'Marcar revisado', retirar: 'Quitar revisado' },
  'EVID-CIERRE': { aprobar: 'Aprobar cierre', retirar: 'Retirar aprobación' },
}
/** Registros nativos que se diligencian en la app (panel de detalle). */
const REGISTROS_NATIVOS = new Set(['F-PSEA-06', 'F-PSEA-13'])
const PAGINAS_PROPIAS: Record<string, string> = {
  'F-PSEA-19': 'Gestionar acta',
  'F-PSEA-21': 'Gestionar instrumentos',
  'F-PSEA-03': 'Ver participantes',
}
const cls = 'btn-primary px-3 py-1 text-xs'
const clsSec = 'btn-outline px-3 py-1 text-xs'

function DescargaCsv({ codigo, rondaId }: { codigo: string; rondaId: string }) {
  return (
    <a
      className={clsSec}
      href={`/dashboard/rondas/${rondaId}/sgc/exportar/${encodeURIComponent(codigo)}`}
      download
      aria-label={`Descargar ${codigo} en CSV generado desde la app`}
    >
      Descargar CSV
    </a>
  )
}

/**
 * Una sola acción principal por documento, según su estado:
 * Crear en Drive → Diligenciar → Cargar definitivo → Publicar.
 * Las demás operaciones quedan en "Más opciones" (panel de detalle).
 */
export function AccionPrincipal({ item, recurso, rondaId, rondaCodigo, rondaNombre, detalleHref, driveGoogleReady, tienePlantillaDrive }: Props) {
  const csv = EXPORTABLES_CSV.has(item.codigo) ? <DescargaCsv codigo={item.codigo} rondaId={rondaId} /> : null

  const aprobable = APROBABLES[item.codigo]
  if (aprobable) {
    if (!recurso) return <span className="text-xs text-muted">Actualice el expediente para registrar la aprobación.</span>
    const aprobado = Boolean(recurso.aprobadoAt)
    const bloqueado = !aprobado && ['bloqueado', 'faltan_datos'].includes(item.subestado ?? '')
    return (
      <form action={aprobarDocumentoExpedienteAction} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="ronda_id" value={rondaId} />
        <input type="hidden" name="codigo" value={item.codigo} />
        <input type="hidden" name="aprobado" value={aprobado ? 'false' : 'true'} />
        <SubmitButton className={aprobado ? clsSec : cls} disabled={bloqueado}>
          {aprobado ? aprobable.retirar : aprobable.aprobar}
        </SubmitButton>
      </form>
    )
  }

  const propia = PAGINAS_PROPIAS[item.codigo]
  if (propia) {
    return <Link className={item.estado === 'completo' ? clsSec : cls} href={item.destino}>{propia}</Link>
  }

  if (REGISTROS_NATIVOS.has(item.codigo)) {
    return <Link className={item.estado === 'completo' ? clsSec : cls} href={item.destino}>{item.estado === 'completo' ? 'Ver registro' : 'Diligenciar en la app'}</Link>
  }
  if (item.codigo === 'F-PSEA-11' && detalleHref) {
    return <Link className={clsSec} href={detalleHref}>{item.estado === 'completo' ? 'Ver registro' : 'Diligenciar en la app'}</Link>
  }
  if (tieneEvaluacionNativa(item.codigo)) {
    return csv ?? (item.estado !== 'completo' && <span className="text-xs text-muted">Se completa automáticamente</span>)
  }
  if (!recurso || item.estado === 'no_aplica') return csv

  if (item.estado === 'pendiente' && ['retirado', 'reemplazado', 'no_aplica'].includes(recurso.estado)) {
    return <>{csv}{detalleHref && <Link className={cls} href={detalleHref}>Gestionar recurso</Link>}</>
  }

  const archivoSubido = definitivoEsArchivoSubido(recurso.definitivo)
  if (item.codigo === 'F-PSEA-20') {
    if (archivoSubido && recurso.usadoEnRonda) return <span className="text-xs text-muted">Definitivo cargado</span>
    return detalleHref && (
      <Link className={cls} href={detalleHref}>{archivoSubido ? 'Confirmar uso en ronda' : 'Cargar definitivo'}</Link>
    )
  }

  const editable = recurso.webUrl?.trim()
  if (!editable && !archivoSubido && (recurso.estado === 'pendiente' || recurso.estado === 'creado' || recurso.estado === 'diligenciado')) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {csv}
        {driveGoogleReady && tienePlantillaDrive ? (
          <form action={crearDriveGoogleAction} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="ronda_id" value={rondaId} />
            <input type="hidden" name="ronda_codigo" value={rondaCodigo} />
            <input type="hidden" name="ronda_nombre" value={rondaNombre} />
            <SubmitButton className={cls}>Crear en Drive</SubmitButton>
            <span className="text-xs text-muted">Crea las carpetas y copia las plantillas disponibles para toda la ronda.</span>
          </form>
        ) : detalleHref && <Link className={cls} href={detalleHref}>Registrar enlace</Link>}
      </div>
    )
  }

  if (item.estado === 'en_proceso' && (editable || archivoSubido)) {
    return (
      <div className="flex flex-wrap gap-2">
        {csv}
        {editable && (
          <a className={cls} href={editable} target="_blank" rel="noreferrer" aria-label={`Diligenciar ${item.codigo} en Google Drive (abre en otra pestaña)`}>
            Diligenciar
          </a>
        )}
        <form action={cambiarEstadoDriveAction}>
          <input type="hidden" name="ronda_id" value={rondaId} />
          <input type="hidden" name="recurso_id" value={recurso._id} />
          <input type="hidden" name="estado" value="diligenciado" />
          <SubmitButton className={clsSec}>Marcar diligenciado</SubmitButton>
        </form>
      </div>
    )
  }

  const publicado = esRecursoVisibleParaParticipante(recurso)
  const puedePublicar = !publicado &&
    esRecursoVisibleParaParticipante({ ...recurso, publicaParticipante: true })
  return (
    <div className="flex flex-wrap items-center gap-2">
      {csv}
      {publicado && <span className="rounded-md bg-success-soft px-2 py-1 text-xs font-semibold text-success-strong">Publicado</span>}
      {puedePublicar && (
        <form action={cambiarVisibilidadDriveAction}>
          <input type="hidden" name="ronda_id" value={rondaId} />
          <input type="hidden" name="recurso_id" value={recurso._id} />
          <input type="hidden" name="publica_participante" value="true" />
          <SubmitButton className={clsSec} aria-label={`Publicar ${item.codigo} a participantes`}>Publicar</SubmitButton>
        </form>
      )}
      {!archivoSubido && recurso.definitivo && <span className="text-xs text-muted">Enlace definitivo interno</span>}
      {!archivoSubido && detalleHref && <Link className={cls} href={detalleHref}>Cargar definitivo</Link>}
    </div>
  )
}
