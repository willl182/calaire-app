import { redirect } from 'next/navigation'
import { withAuth } from '@workos-inc/authkit-nextjs'

import { Footer } from '@/components/Footer'
import { isAdmin } from '@/server/auth'
import { listRondasParticipante } from '@/server/rondas'

import { ParticipantTopNav } from './ParticipantTopNav'

export default async function ProtectedLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const auth = await withAuth({ ensureSignedIn: true }).catch(() => null)
  if (!auth?.user) redirect('/login')

  const admin = isAdmin(auth)
  const rondas = admin ? [] : await listRondasParticipante(auth.user.id)
  const hasRondas = rondas.length > 0
  // «Cargar resultados»: directo a la captura si hay una sola ronda activa; con varias, a la
  // lista de rondas (cada una tiene su botón «Cargar datos»).
  const activas = rondas.filter((ronda) => ronda.estado === 'activa')
  const cargarHref = activas.length === 1 ? `/ronda/${activas[0].codigo}` : activas.length > 1 ? '/mi-dashboard' : null

  return (
    <div className="flex flex-col min-h-screen bg-[var(--background)]">
      {!admin && <ParticipantTopNav hasRondas={hasRondas} cargarHref={cargarHref} />}
      <div className="flex-1">
        {children}
      </div>
      <Footer />
    </div>
  )
}
