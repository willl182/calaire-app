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
  const envioPendiente = useRef(false)

  function descartarSiPendiente(archivoId: string | null) {
    if (!archivoId) return
    void descartarArchivoSubidoAction(archivoId).catch(() => undefined)
  }

  // Si el componente se desmonta con un archivo subido y sin enviar, se descarta en
  // segundo plano. En un envío normal `subido.current` se limpia cuando se construye el
  // `FormData` (evento `formdata`) o al reiniciarse el formulario tras completarse la acción.
  useEffect(() => () => {
    descartarSiPendiente(subido.current)
    subido.current = null
  }, [])

  useEffect(() => {
    const form = ancla.current?.form
    if (!form) return
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null
    const cancelarFallback = () => {
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer)
        fallbackTimer = null
      }
    }
    const limpiarTrasEnvio = () => {
      cancelarFallback()
      envioPendiente.current = false
      const teniaArchivo = subido.current !== null
      subido.current = null
      setArchivo(null)
      setAviso('')
      if (teniaArchivo) setResetKey((k) => k + 1)
    }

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
      // No limpiamos ni en `submit` ni en un microtask: en navegadores reales el microtask
      // corre antes del listener raíz de React que hace `new FormData(form)`, y otro listener
      // posterior (p. ej. un segundo CampoArchivo) todavía puede cancelar el envío.
      envioPendiente.current = true
      cancelarFallback()
      // Alternativa segura si el entorno no dispara `formdata` ni `reset` en un envío nativo no cancelado.
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null
        if (!envioPendiente.current) return
        if (!evento.defaultPrevented) limpiarTrasEnvio()
      }, 0)
    }

    // `new FormData(form)` dispara `formdata` después de leer todos los campos y solo si ningún
    // listener de `submit` canceló el envío. Limpiamos aquí el id y el estado visual.
    const alFormData = () => {
      if (!envioPendiente.current) return
      limpiarTrasEnvio()
    }

    // En entornos que no disparan `formdata` (p. ej. happy-dom), React 19 reinicia el formulario
    // tras ejecutar la server action y dispara `reset` solo si el envío realmente ocurrió.
    const alReiniciar = () => {
      if (!envioPendiente.current) return
      limpiarTrasEnvio()
    }

    form.addEventListener('submit', alEnviar)
    form.addEventListener('formdata', alFormData)
    form.addEventListener('reset', alReiniciar)
    return () => {
      cancelarFallback()
      envioPendiente.current = false
      form.removeEventListener('submit', alEnviar)
      form.removeEventListener('formdata', alFormData)
      form.removeEventListener('reset', alReiniciar)
    }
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
        ariaRequired={requerido}
        ariaInvalid={Boolean(aviso)}
        accept={accept}
        tamanoMaximo={tamanoMaximo}
        disabled={disabled}
        iniciar={iniciar}
        onSeleccion={() => {
          // Al elegir un archivo nuevo se invalida y descarta el anterior de inmediato:
          // si el nuevo falla o se cancela, nunca queda un id previo ni huérfano.
          const anterior = subido.current
          envioPendiente.current = false
          subido.current = null
          setArchivo(null)
          setAviso('')
          descartarSiPendiente(anterior)
        }}
        onSubiendoCambio={(enCurso) => {
          subiendo.current = enCurso
        }}
        onSubido={(r) => {
          envioPendiente.current = false
          subido.current = r.archivoId
          setArchivo({ id: r.archivoId, nombre: r.nombre })
          setAviso('')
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
