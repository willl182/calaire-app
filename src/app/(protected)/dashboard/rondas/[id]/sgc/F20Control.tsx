'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import type { SgcDriveRecurso } from '@/server/sgc'
import { iniciarSubidaF20Action, marcarUsoF20Action, registrarDefinitivoF20Action } from './actions'
import { SubidaArchivo } from '@/components/ui/SubidaArchivo'

export default function F20Control({ rondaId, recurso }: { rondaId: string; recurso: SgcDriveRecurso }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState('')
  const run = (task: () => ReturnType<typeof marcarUsoF20Action>) => startTransition(async () => {
    setError('')
    try {
      const resultado = await task()
      if (!resultado.ok) setError(resultado.error)
      else router.refresh()
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Operación fallida.') }
  })
  const hasFile = Boolean(recurso.definitivo && ('storageId' in recurso.definitivo || 'archivoId' in recurso.definitivo))
  return <section className="rounded-lg border border-warning-border bg-warning-soft p-3"><div className="text-xs font-semibold uppercase tracking-wide text-warning-strong">Control F-PSEA-20 · siempre interno</div>{error && <p className="mt-2 text-xs text-danger-strong" role="alert">{error}</p>}<div className="mt-3 grid gap-2 text-xs font-semibold"><span id="f20-archivo">Archivo de rotulado anónimo</span><SubidaArchivo ariaDescribedBy="f20-archivo" etiqueta="Elegir archivo" disabled={pending} iniciar={(meta) => iniciarSubidaF20Action(rondaId, meta)} onSubido={async (archivo) => { setError(''); const resultado = await registrarDefinitivoF20Action({ rondaId, recursoId: recurso._id, parentId: recurso.parentId, codigo: recurso.codigo, nombre: recurso.nombre, fase: recurso.fase, tipo: recurso.tipo, formatoRelacionado: recurso.formatoRelacionado, webUrl: recurso.webUrl, templateUrl: recurso.templateUrl, notas: recurso.notas, archivoId: archivo.archivoId, fileName: archivo.nombre, contentType: archivo.mimeType, size: archivo.tamano }); if (!resultado.ok) return resultado; router.refresh() }} /></div><div className="mt-3 flex flex-wrap items-center gap-3"><button type="button" className="btn-outline px-3 py-1 text-xs" disabled={!hasFile || pending} onClick={() => run(() => marcarUsoF20Action(rondaId, recurso._id, !recurso.usadoEnRonda))}>{recurso.usadoEnRonda ? 'Retirar confirmación de uso' : 'Confirmar usado en ronda'}</button><span className="text-xs text-warning-strong">{recurso.usadoEnRonda ? 'Uso confirmado' : 'Uso no confirmado'}</span></div><p className="mt-2 text-xs text-warning-strong">Reemplazar archivo reinicia confirmación. Documento nunca puede publicarse.</p></section>
}
