'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { formatearTamano, inferirMimeType, TAMANO_MAXIMO_POR_DEFECTO } from '@/lib/archivos'
import { subirArchivoEnTrozos, type ResultadoInicio, type SubidaCompleta } from '@/lib/subir-archivo'
import { descartarArchivoSubidoAction } from '@/app/_acciones/archivos'

type Props = {
  /** Server action que llama a `iniciarSubida` con el destino (carpeta y permisos) decidido en el servidor. */
  iniciar: (meta: { nombre: string; mimeType: string; tamano: number }) => Promise<ResultadoInicio>
  onSubido?: (resultado: SubidaCompleta & { nombre: string; mimeType: string; tamano: number }) => void | { ok: false; error: string } | Promise<void | { ok: false; error: string }>
  /** Se ejecuta en cuanto el usuario elige un archivo nuevo (antes de validar o subir). */
  onSeleccion?: () => void
  /** Notifica cuando comienza o termina una subida en curso. */
  onSubiendoCambio?: (subiendo: boolean) => void
  etiqueta?: string
  accept?: string
  tamanoMaximo?: number
  disabled?: boolean
  className?: string
  /** Id del elemento que nombra al control (si la etiqueta visible está fuera). */
  ariaDescribedBy?: string
  /** Nombre accesible del selector cuando no hay texto visible que lo describa. */
  ariaLabel?: string
  ariaRequired?: boolean
  ariaInvalid?: boolean
  /** Id del `<input type="file">` (para enfocarlo desde fuera). */
  inputId?: string
}

type Estado =
  | { tipo: 'inactivo' }
  | { tipo: 'subiendo'; nombre: string; enviados: number; total: number }
  | { tipo: 'registrando'; nombre: string }
  | { tipo: 'listo'; nombre: string }
  | { tipo: 'error'; mensaje: string }

/** Selector + subida por trozos con progreso accesible. El navegador solo habla con `/api/archivos`. */
export function SubidaArchivo({
  iniciar,
  onSubido,
  onSeleccion,
  onSubiendoCambio,
  etiqueta = 'Subir archivo',
  accept,
  tamanoMaximo = TAMANO_MAXIMO_POR_DEFECTO,
  disabled,
  className,
  ariaDescribedBy,
  ariaLabel,
  ariaRequired,
  ariaInvalid,
  inputId,
}: Props) {
  const autoId = useId()
  const id = inputId ?? autoId
  const errorId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const cancelarRef = useRef<HTMLButtonElement>(null)
  const estadoRef = useRef<HTMLParagraphElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const estabaSubiendo = useRef(false)
  const devolverFocoAlSelector = useRef(false)
  const [estado, setEstado] = useState<Estado>({ tipo: 'inactivo' })
  const subiendo = estado.tipo === 'subiendo'
  const registrando = estado.tipo === 'registrando'
  const ocupado = subiendo || registrando

  useEffect(() => {
    if (subiendo) {
      // Enfocar «Cancelar» únicamente en la transición no-subiendo -> subiendo; cambios
      // posteriores de `disabled` del padre no deben robar el foco a otro control.
      if (!estabaSubiendo.current) {
        estabaSubiendo.current = true
        cancelarRef.current?.focus()
      }
      return
    }
    estabaSubiendo.current = false
    if (!devolverFocoAlSelector.current) return
    if (registrando) {
      estadoRef.current?.focus()
      return
    }

    const activo = document.activeElement
    const focoEnOtroControl =
      activo !== null &&
      activo !== document.body &&
      activo !== document.documentElement &&
      activo !== inputRef.current &&
      activo !== estadoRef.current
    if (focoEnOtroControl) {
      devolverFocoAlSelector.current = false
      return
    }

    if (!disabled) {
      devolverFocoAlSelector.current = false
      inputRef.current?.focus()
      return
    }

    // Si el padre mantiene el selector deshabilitado al terminar/cancelar, cancelamos la
    // devolución pendiente en cuanto el usuario mueva el foco a cualquier otro elemento.
    const alCambiarFoco = (evento: FocusEvent) => {
      if (evento.target !== inputRef.current) {
        devolverFocoAlSelector.current = false
      }
    }
    document.addEventListener('focusin', alCambiarFoco)
    return () => document.removeEventListener('focusin', alCambiarFoco)
  }, [subiendo, registrando, disabled])

  useEffect(() => () => {
    abortRef.current?.abort()
  }, [])

  function limpiarSelector() {
    if (inputRef.current) inputRef.current.value = ''
  }

  function finalizar(siguiente: Estado) {
    // Antes de desmontar «Cancelar», comprobamos si seguía enfocado para devolver el foco
    // al selector cuando quede habilitado y evitar que caiga en <body> (WCAG 2.4.3).
    if (cancelarRef.current && document.activeElement === cancelarRef.current) {
      devolverFocoAlSelector.current = true
    }
    setEstado(siguiente)
  }

  async function subir(archivo: File) {
    onSeleccion?.()
    if (archivo.size > tamanoMaximo) {
      // F4 (#17): se limpia para que volver a elegir el mismo archivo dispare `onChange`.
      limpiarSelector()
      setEstado({ tipo: 'error', mensaje: `El archivo supera el máximo de ${formatearTamano(tamanoMaximo)}.` })
      return
    }
    const controlador = new AbortController()
    abortRef.current = controlador
    devolverFocoAlSelector.current = false
    onSubiendoCambio?.(true)
    setEstado({ tipo: 'subiendo', nombre: archivo.name, enviados: 0, total: archivo.size })
    let subido: SubidaCompleta | null = null
    try {
      subido = await subirArchivoEnTrozos(archivo, {
        iniciar,
        signal: controlador.signal,
        onProgreso: (enviados, total) => setEstado({ tipo: 'subiendo', nombre: archivo.name, enviados, total }),
        onCancelarPendiente: (uploadId) => {
          void descartarArchivoSubidoAction(uploadId).catch(() => undefined)
        },
      })
      if (controlador.signal.aborted) {
        await descartarArchivoSubidoAction(subido.archivoId).catch(() => undefined)
        finalizar({ tipo: 'error', mensaje: 'Subida cancelada.' })
        return
      }
      abortRef.current = null
      if (onSubido) {
        finalizar({ tipo: 'registrando', nombre: archivo.name })
        const resultado = await onSubido({ ...subido, nombre: archivo.name, mimeType: inferirMimeType(archivo.name, archivo.type), tamano: archivo.size })
        if (resultado?.ok === false) throw new Error(resultado.error)
      }
      finalizar({ tipo: 'listo', nombre: archivo.name })
    } catch (error) {
      const mensaje = error instanceof Error && error.message ? error.message : 'No fue posible subir el archivo.'
      if (subido) {
        // F4 (#17): la subida terminó pero el registro falló: se descarta para no dejar un huérfano.
        await descartarArchivoSubidoAction(subido.archivoId).catch(() => undefined)
        finalizar({ tipo: 'error', mensaje: `El archivo se subió, pero no se pudo registrar: ${mensaje}` })
      } else {
        finalizar({ tipo: 'error', mensaje })
      }
    } finally {
      abortRef.current = null
      onSubiendoCambio?.(false)
      limpiarSelector()
    }
  }

  function cancelar() {
    const activo = document.activeElement
    if (activo === cancelarRef.current || activo === document.body || activo === document.documentElement || activo === null) {
      devolverFocoAlSelector.current = true
    }
    abortRef.current?.abort()
  }

  // F4 (#17, WCAG 2.5.3): el nombre accesible empieza por el texto visible del botón.
  const nombreAccesible = ariaLabel ? (ariaLabel.startsWith(etiqueta) ? ariaLabel : `${etiqueta}: ${ariaLabel}`) : undefined

  const descripcionAccesible = [ariaDescribedBy, estado.tipo === 'error' ? errorId : null].filter(Boolean).join(' ') || undefined
  const porcentaje = estado.tipo === 'subiendo' && estado.total > 0 ? Math.round((estado.enviados / estado.total) * 100) : 0

  return (
    <div className={`flex min-w-0 flex-col gap-2 ${className ?? ''}`}>
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={inputRef}
          id={id}
          type="file"
          accept={accept}
          aria-describedby={descripcionAccesible}
          aria-label={nombreAccesible}
          aria-required={ariaRequired}
          aria-invalid={ariaInvalid || estado.tipo === 'error'}
          disabled={disabled || ocupado}
          className="peer sr-only"
          onChange={(event) => {
            const archivo = event.currentTarget.files?.[0]
            if (archivo) void subir(archivo)
          }}
        />
        <label
          htmlFor={id}
          className={`btn-outline min-h-[44px] shrink-0 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--focus-outline)] ${
            disabled || ocupado ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
          }`}
        >
          {etiqueta}
        </label>
        {subiendo ? (
          <button ref={cancelarRef} type="button" className="btn-outline min-h-[44px]" onClick={cancelar}>
            Cancelar
          </button>
        ) : null}
      </div>
      {subiendo ? (
        <progress className="h-2 w-full" max={100} value={porcentaje} aria-label={`Progreso de la subida de ${estado.nombre}`} />
      ) : null}
      <p ref={estadoRef} tabIndex={registrando ? -1 : undefined} className="min-w-0 text-sm text-[var(--foreground-muted)]" aria-live="polite" role="status">
        {estado.tipo === 'subiendo'
          ? `Subiendo ${estado.nombre}: ${porcentaje} % (${formatearTamano(estado.enviados)} de ${formatearTamano(estado.total)})`
          : estado.tipo === 'registrando'
            ? `Registrando… ${estado.nombre}`
            : estado.tipo === 'listo'
              ? `${estado.nombre} se subió correctamente.`
              : estado.tipo === 'error'
                ? null
                : 'Ningún archivo seleccionado'}
      </p>
      {estado.tipo === 'error' ? (
        <p id={errorId} className="text-sm text-[var(--danger,#b91c1c)]" role="alert">
          {estado.mensaje}
        </p>
      ) : null}
    </div>
  )
}
