import Link from 'next/link'
import { redirect } from 'next/navigation'

import { BackendOfflineBanner } from '@/components/ui/BackendOfflineBanner'
import { etiquetaVisible } from '@/lib/sgc/etiquetas'
import { isAdmin, requireAuth } from '@/server/auth'
import { getMyPtReport, listRondasParticipanteWithStatus } from '@/server/rondas'
import { listDriveRecursosParticipanteWithStatus } from '@/server/sgc'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Documentos' }

const fila =
  'flex items-center justify-between rounded border border-[var(--border)] bg-[var(--card)] p-3 text-sm hover:border-[var(--pt-primary)] hover:no-underline'

/** Lo que el participante ve de cada ronda: calendario, cronograma, acta, instructivo de embalaje e informe de resultados. */
export default async function DocumentosParticipantePage() {
  const auth = await requireAuth()
  if (!auth.user) redirect('/login')
  if (isAdmin(auth)) redirect('/dashboard')

  const rondasResult = await listRondasParticipanteWithStatus(auth.user.id)
  const rondas = rondasResult.data.filter((ronda) => ronda.estado !== 'borrador')
  const datos = await Promise.all(
    rondas.map(async (ronda) => {
      const conInforme = ronda.estado === 'documentacion_pendiente' || ronda.estado === 'cerrada'
      const [documentos, informe] = await Promise.all([
        listDriveRecursosParticipanteWithStatus(ronda.id),
        conInforme ? getMyPtReport(ronda.id).catch(() => null) : Promise.resolve(null),
      ])
      return { ronda, documentos, informeDisponible: Boolean(informe?.url) }
    }),
  )
  const offline = rondasResult.offline || datos.some((item) => item.documentos.offline)

  return (
    <main className="mx-auto w-full max-w-4xl space-y-6 px-6 py-8">
      <header className="header-bar px-8 py-6">
        <h1 className="text-2xl font-bold text-[var(--foreground)]">Documentos de la ronda</h1>
        <p className="mt-1 text-sm text-[var(--foreground-muted)]">Calendario, cronograma, acta de inicio, instructivo de embalaje e informe de resultados.</p>
      </header>

      {offline && <BackendOfflineBanner detail="Los documentos se muestran vacíos temporalmente." />}

      {datos.length === 0 && !offline && (
        <section className="card p-6 text-sm text-[var(--foreground-muted)]">Todavía no hay documentos disponibles.</section>
      )}

      {datos.map(({ ronda, documentos, informeDisponible }) => (
        <section key={ronda.id} className="card grid gap-3 p-6">
          <div>
            <h2 className="text-lg font-semibold text-[var(--foreground)]">{ronda.nombre}</h2>
            <p className="text-sm text-[var(--foreground-muted)]">{ronda.codigo}</p>
          </div>
          <Link href="/calendario" className={fila}>
            <span className="font-medium">Calendario de la ronda</span>
            <span className="text-xs text-[var(--pt-primary-dark)]">Ver</span>
          </Link>
          {documentos.data.map((documento) => (
            <a key={documento._id} href={documento.definitivo?.webUrl ?? '#'} className={fila} target="_blank" rel="noreferrer">
              <span className="font-medium">{documento.codigo} · {etiquetaVisible(documento.nombre)}
                {documento.codigo === 'F-PSEA-19' && (documento.definitivo?.tipo === 'docx' ? ' · Word para revisión' : ' · PDF firmado')}
              </span>
              <span className="text-xs text-[var(--pt-primary-dark)]">Descargar</span>
            </a>
          ))}
          {informeDisponible && (
            <a href={`/ronda/${ronda.codigo}/resultados/informe`} className={fila}>
              <span className="font-medium">Informe de resultados</span>
              <span className="text-xs text-[var(--pt-primary-dark)]">Descargar</span>
            </a>
          )}
        </section>
      ))}
    </main>
  )
}
