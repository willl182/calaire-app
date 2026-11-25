'use client'

import { useId, useRef, useState } from 'react'
import { formatearTamano, inferirMimeType, TAMANO_MAXIMO_POR_DEFECTO } from '@/lib/archivos'
import { subirArchivoEnTrozos, type ResultadoInicio, type SubidaCompleta } from '@/lib/subir-archivo'
import { descartarArchivoSubidoAction } from '@/app/_acciones/archivos'

type Props = {
  /** Server action que llama a `iniciarSubida` con el destino (carpeta y permisos) decidido en el servidor. */
  iniciar: (meta: { nombre: string; mimeType: string; tamano: number }) => Promise<ResultadoInicio>
  onSubido?: (resultado: SubidaCompleta & { nombre: string; mimeType: string; tamano: number }) => void | Promise<void>
  etiqueta?: string
  accept?: string
  tamanoMaximo?: number
  disabled?: boolean
  className?: string
  /** Id del elemento que nombra al control (si la etiqueta visible está fuera). */
  ariaDescribedBy?: string
  /** Nombre accesible del selector cuando no hay texto visible que lo describa. */
  ariaLabel?: string
  /** Id del `<input type="file">` (para enfocarlo desde fuera). */
  inputId?: string
}

type Estado =
  | { tipo: 'inactivo' }
  | { tipo: 'subiendo'; nombre: string; enviados: number; total: number }
  | { tipo: 'listo'; nombre: string }
  | { tipo: 'error'; mensaje: string }

/** Selector + subida por trozos con progreso accesible. El navegador solo habla con `/api/archivos`. */
export function SubidaArchivo({ iniciar, onSubido, etiqueta = 'Subir archivo', accept, tamanoMaximo = TAMANO_MAXIMO_POR_DEFECTO, disabled, className, ariaDescribedBy, ariaLabel, inputId }: Props) {
  const autoId = useId()
  const id = inputId ?? autoId
  const inputRef = useRef<HTMLInputElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const [estado, setEstado] = useState<Estado>({ tipo: 'inactivo' })
  const subiendo = estado.tipo === 'subiendo'

  function limpiarSelector() {
    if (inputRef.current) inputRef.current.value = ''
  }

  async function subir(archivo: File) {
    if (archivo.size > tamanoMaximo) {
      // F4 (#17): se limpia para que volver a elegir el mismo archivo dispare `onChange`.
      limpiarSelector()
      setEstado({ tipo: 'error', mensaje: `El archivo supera el máximo de ${formatearTamano(tamanoMaximo)}.` })
      return
    }
    const controlador = new AbortController()
    abortRef.current = controlador
    setEstado({ tipo: 'subiendo', nombre: archivo.name, enviados: 0, total: archivo.size })
    let subido: SubidaCompleta | null = null
    try {
      subido = await subirArchivoEnTrozos(archivo, {
        iniciar,
        signal: controlador.signal,
        onProgreso: (enviados, total) => setEstado({ tipo: 'subiendo', nombre: archivo.name, enviados, total }),
      })
      await onSubido?.({ ...subido, nombre: archivo.name, mimeType: inferirMimeType(archivo.name, archivo.type), tamano: archivo.size })
      setEstado({ tipo: 'listo', nombre: archivo.name })
    } catch (error) {
      const mensaje = error instanceof Error && error.message ? error.message : 'No fue posible subir el archivo.'
      if (subido) {
        // F4 (#17): la subida terminó pero el registro falló: se descarta para no dejar un huérfano.
        await descartarArchivoSubidoAction(subido.archivoId).catch(() => undefined)
        setEstado({ tipo: 'error', mensaje: `El archivo se subió, pero no se pudo registrar: ${mensaje}` })
      } else {
        setEstado({ tipo: 'error', mensaje })
      }
    } finally {
      abortRef.current = null
      limpiarSelector()
    }
  }

  function cancelar() {
    abortRef.current?.abort()
    // F4 (#17): el botón Cancelar desaparece; el foco vuelve al selector (ya habilitado).
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  // F4 (#17, WCAG 2.5.3): el nombre accesible empieza por el texto visible del botón.
  const nombreAccesible = ariaLabel ? (ariaLabel.startsWith(etiqueta) ? ariaLabel : `${etiqueta}: ${ariaLabel}`) : undefined

  const porcentaje = estado.tipo === 'subiendo' && estado.total > 0 ? Math.round((estado.enviados / estado.total) * 100) : 0

  return (
    <div className={`flex min-w-0 flex-col gap-2 ${className ?? ''}`}>
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={inputRef}
          id={id}
          type="file"
          accept={accept}
          aria-describedby={ariaDescribedBy}
          aria-label={nombreAccesible}
          disabled={disabled || subiendo}
          className="peer sr-only"
          onChange={(event) => {
            const archivo = event.currentTarget.files?.[0]
            if (archivo) void subir(archivo)
          }}
        />
        <label
          htmlFor={id}
          className={`btn-outline min-h-[44px] shrink-0 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--focus-outline)] ${
            disabled || subiendo ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
          }`}
        >
          {etiqueta}
        </label>
        {subiendo ? (
          <button type="button" className="btn-outline min-h-[44px]" onClick={cancelar}>
            Cancelar
          </button>
        ) : null}
      </div>
      {subiendo ? (
        <progress className="h-2 w-full" max={100} value={porcentaje} aria-label={`Progreso de la subida de ${estado.nombre}`} />
      ) : null}
      <p className="min-w-0 text-sm text-[var(--foreground-muted)]" aria-live="polite" role="status">
        {estado.tipo === 'subiendo'
          ? `Subiendo ${estado.nombre}: ${porcentaje} % (${formatearTamano(estado.enviados)} de ${formatearTamano(estado.total)})`
          : estado.tipo === 'listo'
            ? `${estado.nombre} se subió correctamente.`
            : estado.tipo === 'error'
              ? null
              : 'Ningún archivo seleccionado'}
      </p>
      {estado.tipo === 'error' ? (
        <p className="text-sm text-[var(--danger,#b91c1c)]" role="alert">
          {estado.mensaje}
        </p>
      ) : null}
    </div>
  )
}
