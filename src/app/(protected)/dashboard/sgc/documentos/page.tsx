import Link from 'next/link'
import { redirect } from 'next/navigation'
import { canEditSgcMaestro, canViewSgcMaestro, requireAuth } from '@/server/auth'
import { normalizeHttpUrl } from '@/lib/safe-url'
import { listSgcMaestroWithStatus, type DocumentoSgc, type listSgcMaestro } from '@/server/sgc'
import { BackendOfflineBanner } from '@/components/ui/BackendOfflineBanner'
import { SgcHeader } from '@/components/ui/SgcHeader'
import { Alert } from '@/components/ui/Alert'
import { guardarDocumentoMaestroAction } from './actions'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { etiquetaVisible } from '@/lib/sgc/etiquetas'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Centro documental' }

type PageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

function versionFor(doc: DocumentoSgc, versiones: Awaited<ReturnType<typeof listSgcMaestro>>['versiones']) {
  return versiones.find((item) => item.documentoId === doc._id)
}

/** Vista simplificada del centro documental: código, nombre y archivo o enlace vigente. */
export default async function CentroDocumentalPage({ searchParams }: PageProps) {
  const auth = await requireAuth()
  if (!auth.user) redirect('/login')
  if (!canViewSgcMaestro(auth)) redirect('/denied?reason=role')

  const params = (await searchParams) ?? {}
  const result = await listSgcMaestroWithStatus({
    ambito: null,
    familia: null,
    estado: null,
    modoDiligenciamiento: null,
    texto: firstParam(params.q) ?? null,
  })
  const data = result.data
  const documentos = [...data.documentos].sort((a, b) => a.codigo.localeCompare(b.codigo, 'es', { numeric: true }))
  const canEdit = canEditSgcMaestro(auth)

  return (
    <div className="app-workspace min-w-0">
      <SgcHeader compact title="Centro documental" accent="Documentos del Sistema de Gestión" email={auth.user.email} />

      {result.offline && (
        <BackendOfflineBanner detail="El centro documental se muestra sin documentos mientras el servidor no responde." />
      )}

      <Alert tone="error" message={firstParam(params.error)} />

      <section className="sgc-filters">
        <form className="flex flex-wrap items-center gap-3">
          <input className="input min-w-0 flex-1" name="q" placeholder="Buscar por código o nombre" defaultValue={firstParam(params.q) ?? ''} />
          <SubmitButton className="btn-primary h-[44px] px-5">Buscar</SubmitButton>
        </form>
      </section>

      <section className="card overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-[0.1em] text-[var(--foreground-muted)]">
              <th className="px-5 py-3">Código</th>
              <th className="px-5 py-3">Nombre</th>
              <th className="px-5 py-3">Archivo</th>
              <th className="px-5 py-3" />
            </tr>
          </thead>
          <tbody>
            {documentos.map((doc) => {
              const vigente = versionFor(doc, data.versiones)?.vigente
              const enlace = normalizeHttpUrl(doc.fuenteEditableUrl)
              return (
                <tr key={doc._id} className="border-b border-[var(--border-soft)] last:border-0">
                  <td className="whitespace-nowrap px-5 py-3 font-semibold">{doc.codigo}</td>
                  <td className="px-5 py-3">{etiquetaVisible(doc.nombre)}</td>
                  <td className="px-5 py-3">
                    <div className="flex flex-wrap gap-3">
                      {vigente?.fileName && (
                        <a className="font-semibold text-[var(--pt-primary-dark)] underline" href={`/dashboard/sgc/documentos/${doc._id}/versiones/${vigente._id}/download`}>Descargar</a>
                      )}
                      {enlace && <a className="font-semibold text-[var(--pt-primary-dark)] underline" href={enlace} target="_blank" rel="noreferrer">Abrir enlace</a>}
                      {!vigente?.fileName && !enlace && <span className="text-[var(--foreground-muted)]">—</span>}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-5 py-3 text-right">
                    <Link className="btn-outline px-3 py-1 text-xs" href={`/dashboard/sgc/documentos/${doc._id}`}>Abrir</Link>
                  </td>
                </tr>
              )
            })}
            {documentos.length === 0 && (
              <tr><td colSpan={4} className="p-8 text-center text-[var(--foreground-muted)]">No hay documentos.</td></tr>
            )}
          </tbody>
        </table>
      </section>

      {canEdit && (
        <details className="card">
          <summary className="cursor-pointer px-5 py-4 text-lg font-semibold text-[var(--foreground)]">Agregar documento</summary>
          <form action={guardarDocumentoMaestroAction} className="grid gap-3 border-t border-[var(--border)] p-5 md:grid-cols-3">
            <input className="input" name="codigo" placeholder="Código (p. ej. F-PSEA-19)" aria-label="Código" required />
            <input className="input md:col-span-2" name="nombre" placeholder="Nombre" aria-label="Nombre" required />
            <input className="input md:col-span-3" name="fuente_editable_url" placeholder="Enlace (opcional)" aria-label="Enlace" />
            <input type="hidden" name="estado" value="vigente" />
            <input type="hidden" name="modo_diligenciamiento" value="solo_archivo" />
            <SubmitButton className="btn-primary justify-self-start">Agregar</SubmitButton>
          </form>
          <p className="px-5 pb-5 text-sm text-[var(--foreground-muted)]">Después de agregarlo, ábralo para subir su archivo.</p>
        </details>
      )}
    </div>
  )
}
