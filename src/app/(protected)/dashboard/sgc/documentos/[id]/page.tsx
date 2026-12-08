import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { canEditSgcMaestro, canViewSgcMaestro, requireAuth } from '@/server/auth'
import { normalizeHttpUrl } from '@/lib/safe-url'
import { getDocumentoMaestro } from '@/server/sgc'
import { crearRegistroDerivadoAction, guardarDocumentoMaestroAction, iniciarSubidaVersionOficialAction, registrarVersionOficialAction } from '../actions'
import { CampoArchivo } from '@/components/ui/CampoArchivo'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { Alert } from '@/components/ui/Alert'
import { etiquetaVisible } from '@/lib/sgc/etiquetas'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Documento SGC' }

type PageProps = {
  params: Promise<{ id: string }>
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

function fmtDate(value?: string | number | null) {
  if (!value) return 'Sin fecha'
  if (typeof value === 'number') return new Date(value).toLocaleDateString('es-CO')
  return value
}

/**
 * Ficha simplificada: código, nombre, archivo vigente y enlace. Los demás metadatos del
 * documento maestro se conservan tal cual (campos ocultos) al guardar código, nombre o enlace.
 */
export default async function DocumentoDetallePage({ params, searchParams }: PageProps) {
  const auth = await requireAuth()
  if (!auth.user) redirect('/login')
  if (!canViewSgcMaestro(auth)) redirect('/denied?reason=role')
  const { id } = await params
  const messages = (await searchParams) ?? {}
  const detalle = await getDocumentoMaestro(id)
  if (!detalle) notFound()
  const { documento, versionVigente, versiones, registros, requisitos } = detalle
  const canEdit = canEditSgcMaestro(auth)
  const enlace = normalizeHttpUrl(documento.fuenteEditableUrl)
  const anteriores = versiones.filter((version) => version._id !== versionVigente?._id)
  const descarga = (versionId: string) => `/dashboard/sgc/documentos/${documento._id}/versiones/${versionId}/download`

  return (
    <div className="grid min-w-0 gap-6">
      <header className="header-bar px-6 py-5">
        <Link className="text-sm font-medium text-[var(--pt-primary-dark)] underline-offset-4 hover:underline" href="/dashboard/sgc/documentos">Centro documental</Link>
        <h1 className="mt-2 text-2xl font-semibold text-[var(--foreground)]">{etiquetaVisible(documento.nombre)}</h1>
        <p className="mt-1 text-sm font-semibold text-[var(--foreground-muted)]">{documento.codigo}</p>
      </header>

      <Alert tone="success" message={firstParam(messages.success)} />
      <Alert tone="error" message={firstParam(messages.error)} />

      <section className="card p-5">
        <dl className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-xs uppercase tracking-[0.12em] text-[var(--foreground-muted)]">Archivo</dt>
            <dd className="mt-1">
              {versionVigente?.fileName ? (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-medium">{versionVigente.fileName}</span>
                  <a className="btn-primary px-4 py-2 text-sm" href={descarga(versionVigente._id)}>Descargar</a>
                </div>
              ) : (
                <span className="text-sm text-[var(--foreground-muted)]">Sin archivo cargado.</span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-[0.12em] text-[var(--foreground-muted)]">Enlace</dt>
            <dd className="mt-1">
              {enlace ? (
                <a className="btn-outline px-4 py-2 text-sm" href={enlace} target="_blank" rel="noreferrer">Abrir enlace</a>
              ) : (
                <span className="text-sm text-[var(--foreground-muted)]">Sin enlace.</span>
              )}
            </dd>
          </div>
        </dl>
      </section>

      {canEdit && (
        <section className="grid gap-4 lg:grid-cols-2">
          <div className="card p-5">
            <h2 className="text-lg font-semibold">Subir archivo nuevo</h2>
            <p className="mt-1 text-sm text-[var(--foreground-muted)]">Reemplaza el archivo actual. El anterior queda guardado en «Archivos anteriores».</p>
            <form action={registrarVersionOficialAction} className="mt-4 grid gap-3">
              <input type="hidden" name="documento_id" value={documento._id} />
              <input type="hidden" name="estado" value="vigente" />
              <CampoArchivo
                descripcion="PDF, Word, Excel, CSV, texto o imagen de hasta 10 MB."
                etiqueta="Elegir archivo"
                accept=".pdf,.docx,.xlsx,.csv,.md,.markdown,.txt,.png,.jpg,.jpeg"
                tamanoMaximo={10 * 1024 * 1024}
                iniciar={iniciarSubidaVersionOficialAction}
              />
              <SubmitButton className="btn-primary justify-self-start">Subir archivo</SubmitButton>
            </form>
          </div>

          <div className="card p-5">
            <h2 className="text-lg font-semibold">Editar</h2>
            <form action={guardarDocumentoMaestroAction} className="mt-4 grid gap-3">
              <input type="hidden" name="documento_id" value={documento._id} />
              <label className="grid gap-1 text-sm font-medium">Código<input className="input" name="codigo" defaultValue={documento.codigo} required /></label>
              <label className="grid gap-1 text-sm font-medium">Nombre<input className="input" name="nombre" defaultValue={documento.nombre} required /></label>
              <label className="grid gap-1 text-sm font-medium">Enlace (opcional)<input className="input" name="fuente_editable_url" defaultValue={documento.fuenteEditableUrl ?? ''} placeholder="https://…" /></label>
              <input type="hidden" name="familia" value={documento.familia ?? 'OTRO'} />
              <input type="hidden" name="estado" value={documento.estado} />
              <input type="hidden" name="ambito" value={documento.ambito ?? ''} />
              <input type="hidden" name="proceso" value={documento.proceso} />
              <input type="hidden" name="responsable" value={documento.responsable ?? documento.propietario} />
              <input type="hidden" name="modo_diligenciamiento" value={documento.modoDiligenciamiento ?? 'no_diligenciable'} />
              <input type="hidden" name="visibilidad" value={documento.visibilidad ?? 'interna'} />
              <input type="hidden" name="modo_control" value={documento.modoControl ?? 'app_oficial'} />
              <input type="hidden" name="ubicacion_fuente" value={documento.ubicacionFuente ?? ''} />
              <input type="hidden" name="subproceso" value={documento.subproceso ?? ''} />
              <input type="hidden" name="retencion" value={documento.retencion ?? ''} />
              <input type="hidden" name="notas" value={documento.notas ?? ''} />
              <SubmitButton className="btn-primary justify-self-start">Guardar</SubmitButton>
            </form>
          </div>
        </section>
      )}

      <details className="card">
        <summary className="cursor-pointer px-5 py-4 text-base font-semibold">Archivos anteriores ({anteriores.length})</summary>
        <div className="space-y-2 border-t border-[var(--border-soft)] p-5">
          {anteriores.map((version) => (
            <div key={version._id} className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-soft)] bg-white px-4 py-3 text-sm">
              <span>{version.fileName ?? 'Sin archivo'} · {fmtDate(version.createdAt)}</span>
              {version.fileName && <a className="font-semibold text-[var(--pt-primary-dark)] underline" href={descarga(version._id)}>Descargar</a>}
            </div>
          ))}
          {anteriores.length === 0 && <p className="text-sm text-[var(--foreground-muted)]">No hay archivos anteriores.</p>}
        </div>
      </details>

      {(canEdit || registros.length > 0 || requisitos.length > 0) && (
        <details className="card">
          <summary className="cursor-pointer px-5 py-4 text-base font-semibold text-[var(--foreground-muted)]">Opciones avanzadas</summary>
          <div className="grid gap-4 border-t border-[var(--border-soft)] p-5 lg:grid-cols-2">
            <div>
              <h3 className="font-semibold">Registros derivados</h3>
              <div className="mt-3 space-y-2">
                {registros.map((registro) => {
                  const externalUrl = normalizeHttpUrl(registro.externalUrl)
                  return (
                    <div key={registro._id} className="rounded-lg border border-[var(--border-soft)] bg-white p-3 text-sm">
                      <div className="font-semibold">{registro.codigo}</div>
                      <div className="text-[var(--foreground-muted)]">{etiquetaVisible(registro.nombre)} · {registro.entidadTipo} · {registro.estado}</div>
                      {registro.externalSystem === 'pt_app' && externalUrl && <a className="mt-1 inline-flex text-[var(--pt-primary-dark)] underline" href={externalUrl} target="_blank" rel="noreferrer">pt_app externo</a>}
                    </div>
                  )
                })}
                {registros.length === 0 && <p className="text-sm text-[var(--foreground-muted)]">Sin registros derivados.</p>}
              </div>
              <h3 className="mt-5 font-semibold">Requisitos relacionados</h3>
              <div className="mt-3 space-y-2">
                {requisitos.map(({ relacion, requisito }) => (
                  <div key={relacion._id} className="rounded-lg bg-[var(--surface-muted)] px-3 py-2 text-sm">
                    <span className="font-semibold">{requisito.norma} {requisito.clausula}</span> · {relacion.estadoCobertura}
                  </div>
                ))}
                {requisitos.length === 0 && <p className="text-sm text-[var(--foreground-muted)]">Sin relaciones normativas verificadas.</p>}
              </div>
            </div>

            {canEdit && (
              <div>
                <h3 className="font-semibold">Crear registro derivado</h3>
                <form action={crearRegistroDerivadoAction} className="mt-3 grid gap-3">
                  <input type="hidden" name="documento_id" value={documento._id} />
                  <input type="hidden" name="version_base_id" value={versionVigente?._id ?? ''} />
                  <input className="input" name="codigo" placeholder="Código del registro" aria-label="Código del registro" required />
                  <input className="input" name="nombre" placeholder="Nombre del registro" aria-label="Nombre del registro" required />
                  <select className="input" name="entidad_tipo" defaultValue="ronda" aria-label="Tipo de entidad del registro">
                    <option value="ronda">Ronda</option><option value="equipo">Equipo</option><option value="proveedor">Proveedor</option><option value="auditoria">Auditoria</option><option value="caso">Caso</option><option value="transversal">Transversal</option>
                  </select>
                  <input className="input" name="ronda_id" placeholder="Id ronda si aplica" aria-label="Id de ronda si aplica" />
                  <input className="input" name="entidad_ref" placeholder="Referencia operacional" aria-label="Referencia operacional" />
                  <SubmitButton className="btn-outline justify-self-start">Crear registro</SubmitButton>
                </form>
              </div>
            )}
          </div>
        </details>
      )}
    </div>
  )
}
