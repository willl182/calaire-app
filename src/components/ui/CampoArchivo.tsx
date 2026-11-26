'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { descartarArchivoSubidoAction } from '@/app/_acciones/archivos'
import type { ResultadoInicio } from '@/lib/subir-archivo'
import { SubidaArchivo } from './SubidaArchivo'

type Props = {
  /** Server action que decide carpeta, entidad y permisos (siempre en el servidor). */
  iniciar: (meta: { nombre: string; mimeType: string; tamano: number }) => Promise<ResultadoInicio>
  /** Nombre del campo oculto con el id del archivo subido (por defecto `archivo_id`). */
  nombre?: string
  etiqueta: string
  /** Texto visible que describe el campo (se usa como etiqueta del grupo). */
  descripcion: string
  accept?: string
  tamanoMaximo?: number
  requerido?: boolean
  disabled?: boolean
  className?: string
}

/**
 * F4 (punto 2): campo de archivo para formularios con server action. El archivo se
 * sube por trozos a `/api/archivos/subidas` (sin el límite de cuerpo de las server
 * actions) y el formulario solo envía `archivo_id`. El servidor toma nombre, tipo y
 * tamaño del registro en Convex, nunca del formulario.
 */
export function CampoArchivo({ iniciar, nombre = 'archivo_id', etiqueta, descripcion, accept, tamanoMaximo, requerido = true, disabled, className }: Props) {
  const descripcionId = useId()
  const inputId = useId()
  const avisoId = useId()
  const ancla = useRef<HTMLInputElement>(null)
  const [archivo, setArchivo] = useState<{ id: string; nombre: string } | null>(null)
  const [aviso, setAviso] = useState('')
  const [resetKey, setResetKey] = useState(0)
  const subido = useRef<string | null>(null)
  const subiendo = useRef(false)

  function descartarSiPendiente(archivoId: string | null) {
    if (!archivoId) return
    void descartarArchivoSubidoAction(archivoId).catch(() => undefined)
  }

  // Si el componente se desmonta con un archivo subido y sin enviar, se descarta en
  // segundo plano. En un envío normal `subido.current` ya se limpió en `alEnviar`.
  useEffect(() => () => {
    descartarSiPendiente(subido.current)
    subido.current = null
  }, [])

  useEffect(() => {
    const form = ancla.current?.form
    if (!form) return
    // Corre antes que el manejador de React (que escucha en la raíz) y cancela el envío
    // si falta el archivo o si hay una subida en curso; React no ejecuta la acción si preventDefault.
    const alEnviar = (evento: SubmitEvent) => {
      if (evento.defaultPrevented) return
      if (subiendo.current) {
        evento.preventDefault()
        setAviso('Espere a que termine la subida del archivo antes de enviar.')
        return
      }
      if (requerido && !subido.current) {
        evento.preventDefault()
        setAviso('Suba el archivo antes de continuar.')
        document.getElementById(inputId)?.focus()
        return
      }
      // El id ya va en el FormData; se limpia junto con el estado visual de SubidaArchivo
      // para no reutilizarlo ni dejar un «se subió correctamente» engañoso si la pantalla no recarga.
      const teniaArchivo = subido.current !== null
      subido.current = null
      queueMicrotask(() => {
        setArchivo(null)
        setAviso('')
        if (teniaArchivo) setResetKey((k) => k + 1)
      })
    }
    form.addEventListener('submit', alEnviar)
    return () => form.removeEventListener('submit', alEnviar)
  }, [requerido, inputId])

  return (
    <div className={`grid gap-1 ${className ?? ''}`} role="group" aria-labelledby={descripcionId}>
      <span id={descripcionId} className="text-sm font-semibold">
        {descripcion}
        {requerido ? <span className="sr-only"> (obligatorio)</span> : null}
      </span>
      <input ref={ancla} type="hidden" name={nombre} value={archivo?.id ?? ''} />
      <SubidaArchivo
        key={resetKey}
        inputId={inputId}
        etiqueta={etiqueta}
        ariaLabel={`${etiqueta}: ${descripcion}`}
        ariaDescribedBy={aviso ? avisoId : undefined}
        accept={accept}
        tamanoMaximo={tamanoMaximo}
        disabled={disabled}
        iniciar={iniciar}
        onSeleccion={() => {
          const anterior = subido.current
          subido.current = null
          setArchivo(null)
          setAviso('')
          descartarSiPendiente(anterior)
        }}
        onSubiendoCambio={(enCurso) => {
          subiendo.current = enCurso
        }}
        onSubido={(r) => {
          const anterior = subido.current
          subido.current = r.archivoId
          setArchivo({ id: r.archivoId, nombre: r.nombre })
          setAviso('')
          if (anterior && anterior !== r.archivoId) descartarSiPendiente(anterior)
        }}
      />
      {aviso ? (
        <p id={avisoId} className="text-sm text-[var(--danger,#b91c1c)]" role="alert">
          {aviso}
        </p>
      ) : null}
    </div>
  )
}
