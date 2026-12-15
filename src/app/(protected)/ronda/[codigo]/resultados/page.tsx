import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'

import { requireAuth } from '@/server/auth'
import { exigirAccesoParticipanteRonda, getMyPtCertificate, getMyPtResults, getRondaByCodigo } from '@/server/rondas'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Resultados' }

/** El participante solo ve y descarga el informe de resultados publicado. */
export default async function ParticipantResultsPage({ params }: { params: Promise<{ codigo: string }> }) {
  await requireAuth()
  const { codigo } = await params
  const ronda = await getRondaByCodigo(codigo)
  if (!ronda) notFound()
  await exigirAccesoParticipanteRonda(ronda.id)

  const data = await getMyPtResults(ronda.id)
  if (data.estado !== 'publicada') redirect(`/ronda/${codigo}`)
  const certificado = await getMyPtCertificate(ronda.id).catch(() => null)

  return (
    <main className="min-h-screen bg-[var(--background)] px-6 py-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="header-bar px-8 py-6">
          <Link href="/mi-dashboard" className="text-sm font-medium text-info-strong">← Volver a mi panel</Link>
          <h1 className="mt-4 text-2xl font-bold">Informe de resultados · {ronda.codigo}</h1>
          {data.publicadaAt && (
            <p className="mt-2 text-sm text-[var(--foreground-muted)]">
              Publicado el {new Intl.DateTimeFormat('es-CO', { dateStyle: 'long' }).format(new Date(data.publicadaAt))}.
            </p>
          )}
          <div className="mt-5 flex flex-wrap gap-3">
            <a className="btn-primary inline-flex" href={`/ronda/${codigo}/resultados/informe`}>Descargar informe general</a>
            {certificado?.url && <a className="btn-primary inline-flex" href={certificado.url}>Descargar informe de resultados</a>}
          </div>
        </header>
      </div>
    </main>
  )
}
