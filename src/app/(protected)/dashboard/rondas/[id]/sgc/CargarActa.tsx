'use client'

import { useRouter } from 'next/navigation'
import { SubidaArchivo } from '@/components/ui/SubidaArchivo'
import { iniciarSubidaF19Action } from './f-psea-19/actions'
import { cargarActaPdfAction } from './actions'

/** Botón único para el acta: sube el PDF y queda publicado al participante. */
export function CargarActa({ rondaId, hayActa }: { rondaId: string; hayActa: boolean }) {
  const router = useRouter()
  return (
    <SubidaArchivo
      etiqueta={hayActa ? 'Reemplazar PDF' : 'Cargar PDF'}
      accept="application/pdf,.pdf"
      tamanoMaximo={25 * 1024 * 1024}
      iniciar={(meta) => iniciarSubidaF19Action(rondaId, meta)}
      onSubido={async (archivo) => {
        const resultado = await cargarActaPdfAction(rondaId, archivo)
        if (!resultado.ok) return resultado
        router.refresh()
      }}
    />
  )
}
