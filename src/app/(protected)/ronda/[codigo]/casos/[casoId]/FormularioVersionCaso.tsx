'use client'

import { useActionState } from 'react'
import { CampoArchivo } from '@/components/ui/CampoArchivo'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { iniciarSubidaCasoAction, uploadCaseDocumentAction } from '../actions'

export function FormularioVersionCaso({ codigo, casoId, categoria, etiqueta }: {
  codigo: string
  casoId: string
  categoria: string
  etiqueta: string
}) {
  const [resultado, guardar, pendiente] = useActionState(
    (_anterior: Awaited<ReturnType<typeof uploadCaseDocumentAction>> | null, datos: FormData) =>
      uploadCaseDocumentAction(codigo, casoId, datos),
    null,
  )
  return (
    <form action={guardar}>
      <input type="hidden" name="categoria" value={categoria} />
      <CampoArchivo
        descripcion={`Archivo para ${etiqueta}. Guarde los CSV como UTF-8.`}
        etiqueta="Elegir archivo"
        accept=".pdf,.png,.jpg,.jpeg,.webp,.csv,.xls,.xlsx"
        tamanoMaximo={15 * 1024 * 1024}
        disabled={pendiente}
        iniciar={iniciarSubidaCasoAction.bind(null, codigo, casoId)}
      />
      {resultado && !resultado.ok && <p role="alert" className="text-sm text-danger-strong">{resultado.error}</p>}
      <SubmitButton className="btn-outline mt-2 min-h-[44px]" pendingLabel="Registrando…">Agregar versión</SubmitButton>
    </form>
  )
}
