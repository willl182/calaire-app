'use client'

import { useEffect, useState } from 'react'

export const DURACION_TOAST_MS = 6000

type ToastProps = {
  message: string
  tone?: 'success' | 'error' | 'info'
  param?: string
  /**
   * Identificador del renderizado de servidor que produjo el aviso. Distingue dos avisos con
   * el mismo texto (repetir la misma acción en la misma página), que la clave por mensaje
   * sola no separaba.
   */
  avisoId?: string
}

/**
 * Aviso emergente (abajo a la derecha) que se cierra solo. Al montarse quita
 * `param` de la URL para que el aviso no reaparezca al recargar.
 *
 * La clave por mensaje reinicia el aviso (visible y temporizador) cuando llega otro
 * `?success=` a la misma ruta: React conserva la instancia entre redirecciones a la misma
 * página y, sin la clave, el segundo aviso no se mostraba (hallazgo E-1, ronda 1). Con
 * `avisoId` (lo genera `Alert` en cada renderizado de servidor) también se reinicia cuando
 * se repite el mismo mensaje.
 */
export function Toast(props: ToastProps) {
  return <ToastAviso key={`${props.tone ?? 'success'}:${props.message}:${props.avisoId ?? ''}`} {...props} />
}

function ToastAviso({ message, tone = 'success', param }: ToastProps) {
  const [visible, setVisible] = useState(true)
  // Se pausa mientras el puntero o el foco están sobre el aviso (no desaparece a media lectura).
  const [pausado, setPausado] = useState(false)

  useEffect(() => {
    if (!param) return
    const url = new URL(window.location.href)
    if (url.searchParams.has(param)) {
      url.searchParams.delete(param)
      window.history.replaceState(window.history.state, '', url)
    }
  }, [param])

  useEffect(() => {
    if (!visible || pausado) return
    const timer = window.setTimeout(() => setVisible(false), DURACION_TOAST_MS)
    return () => window.clearTimeout(timer)
  }, [visible, pausado])

  if (!visible) return null

  const toneClass = {
    success: 'border-success-border bg-success-soft text-success-strong',
    error: 'border-danger-border bg-danger-soft text-danger-strong',
    info: 'border-info-border bg-info-soft text-info-strong',
  }[tone]

  return (
    <div className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex justify-end sm:inset-x-auto sm:right-6">
      <div
        role={tone === 'error' ? 'alert' : 'status'}
        onMouseEnter={() => setPausado(true)}
        onMouseLeave={() => setPausado(false)}
        onFocus={() => setPausado(true)}
        onBlur={() => setPausado(false)}
        className={`toast-enter pointer-events-auto flex max-w-md items-start gap-3 rounded-xl border px-4 py-3 text-sm shadow-lg ${toneClass}`}
      >
        <span className="pt-0.5">{message}</span>
        <button
          type="button"
          onClick={() => setVisible(false)}
          aria-label="Cerrar aviso"
          className="-my-2 -mr-2 inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-lg opacity-70 hover:opacity-100"
        >
          <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4">
            <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </div>
  )
}
