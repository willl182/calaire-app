'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { generarDocxF19Action, iniciarSubidaF19Action, registrarPdfFirmadoF19Action } from './actions'
import { SubidaArchivo } from '@/components/ui/SubidaArchivo'

export default function ActaArchivos({ rondaId, actaId, docxUrl, pdfUrl }: { rondaId: string; actaId: string; docxUrl?: string | null; pdfUrl?: string | null }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const generate = () => startTransition(async () => {
    setError('')
    setSuccess('')
    try {
      await generarDocxF19Action(rondaId)
      setSuccess('DOCX listo para descargar.')
      router.refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No fue posible generar DOCX.')
    }
  })
  return <section className="card grid gap-4 p-6"><h2 className="font-semibold">Archivos del acta</h2>{error && <p className="rounded border border-danger-border bg-danger-soft p-2 text-sm text-danger-strong" role="alert">{error}</p>}{success && <p className="text-sm text-success-strong" role="status">{success}</p>}<div className="flex flex-wrap gap-3"><button className="btn-primary" type="button" disabled={pending} onClick={generate}>{pending ? 'Generando…' : 'Generar DOCX para firma'}</button>{docxUrl && <a className="btn-outline" href={docxUrl}>Descargar DOCX</a>}</div><div className="grid gap-2 text-sm font-medium"><span id="acta-pdf-firmado">PDF firmado y escaneado</span><SubidaArchivo ariaDescribedBy="acta-pdf-firmado" etiqueta="Elegir PDF firmado" accept="application/pdf,.pdf" tamanoMaximo={25 * 1024 * 1024} iniciar={(meta) => iniciarSubidaF19Action(rondaId, meta)} onSubido={async (archivo) => { setError(''); await registrarPdfFirmadoF19Action(rondaId, { actaId, archivoId: archivo.archivoId, fileName: archivo.nombre, contentType: archivo.mimeType, size: archivo.tamano }); router.refresh() }} /></div>{pdfUrl && <a className="btn-outline justify-self-start" href={pdfUrl}>Descargar PDF firmado</a>}<p className="text-xs text-[var(--foreground-muted)]">El PDF se guarda en Google Drive a través de la aplicación. Reemplazar el PDF despublica el acta hasta una nueva revisión.</p></section>
}
