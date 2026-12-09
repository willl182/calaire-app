import { NextResponse } from 'next/server'

import { isAdmin, requireAuth } from '@/server/auth'
import { getRonda, listParticipantesPT } from '@/server/rondas'
import { buildEquiposPtAppCsv, getEquiposExportSgc } from '@/server/sgc/exports-autollenado'

/** Tabla de instrumentación (equipos de las fichas F-PSEA-03 enviadas) en el formato que lee pt_app. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth()
  if (!auth.user || !isAdmin(auth)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 403 })
  }

  const { id: rondaId } = await params
  const [ronda, equipos, participantes] = await Promise.all([
    getRonda(rondaId),
    getEquiposExportSgc(rondaId),
    listParticipantesPT(rondaId),
  ])
  if (!ronda || !equipos) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 })
  }

  const referencias = new Set(
    participantes
      .filter((p) => p.participant_profile === 'member_special' && p.participant_code)
      .map((p) => p.participant_code as string)
  )

  return new NextResponse(buildEquiposPtAppCsv(equipos, referencias), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${ronda.codigo.toLowerCase()}-equipos-pt.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}
