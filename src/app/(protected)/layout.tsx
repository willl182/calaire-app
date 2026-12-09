import { redirect } from 'next/navigation'
import { withAuth } from '@workos-inc/authkit-nextjs'

import { Footer } from '@/components/Footer'
import { isAdmin } from '@/server/auth'
import { getRondaParticipanteLandingPath, listRondasParticipante } from '@/server/rondas'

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
  // Acceso directo a la carga de resultados de la ronda activa (ficha primero si falta).
  const rondaActiva = rondas.find((ronda) => ronda.estado === 'activa')
  const cargarHref = rondaActiva ? getRondaParticipanteLandingPath(rondaActiva) : null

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
