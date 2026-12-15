'use client'

import { useRouter } from 'next/navigation'
import { SubidaArchivo } from '@/components/ui/SubidaArchivo'
import { cargarActaAction, iniciarSubidaF19Action } from './f-psea-19/actions'

export function CargarActa({ rondaId, word, pdf }: { rondaId: string; word: string | null; pdf: string | null }) {
  const router = useRouter()
  function carga(tipo: 'docx' | 'pdf', etiqueta: string) {
    return (
      <SubidaArchivo
        etiqueta={etiqueta}
        accept={`.${tipo}`}
        tamanoMaximo={25 * 1024 * 1024}
        iniciar={(meta) => iniciarSubidaF19Action(rondaId, tipo, meta)}
        onSubido={async (archivo) => {
          const resultado = await cargarActaAction(rondaId, tipo, archivo)
          if (!resultado.ok) return resultado
          router.refresh()
        }}
      />
    )
  }
  return (
    <>
      <p className="text-sm text-[var(--foreground-muted)]">
        {pdf ? 'Al cargar otro PDF firmado, se publica en lugar del anterior.' :
          'Al cargar el Word, lo compartes con los participantes de la ronda. El PDF firmado lo reemplaza automáticamente.'}
      </p>
      {(word || pdf) && <div className="flex flex-wrap gap-4">
        {word && <a className="text-sm underline" href={`/api/sgc/archivos/acta/${rondaId}/docx`}>Word · {word}</a>}
        {pdf && <a className="text-sm underline" href={`/api/sgc/archivos/acta/${rondaId}/pdf_firmado_interno`}>PDF firmado · {pdf}</a>}
      </div>}
      <div className="flex flex-wrap gap-4">
        {!pdf && carga('docx', word ? 'Reemplazar Word' : 'Cargar Word')}
        {carga('pdf', pdf ? 'Reemplazar PDF firmado' : 'Cargar PDF firmado')}
      </div>
    </>
  )
}
