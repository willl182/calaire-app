'use client'

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/**
 * Menú desplegable de acciones secundarias de una fila. Los hijos son enlaces o
 * formularios; usar la clase `menu-item` para que tengan el estilo y el área táctil.
 * Se cierra con Escape, al hacer clic fuera o al elegir una opción.
 */
export function ActionsMenu({ label = 'Acciones', children }: { label?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  useLayoutEffect(() => {
    const button = buttonRef.current
    const menu = menuRef.current
    if (!open || !button || !menu) return

    const margin = 8
    const gap = 4
    function position(trigger: HTMLElement, popup: HTMLElement) {
      const { top, right, bottom } = trigger.getBoundingClientRect()
      const below = window.innerHeight - bottom - gap - margin
      const above = top - gap - margin
      const opensUp = popup.scrollHeight > below && above > below
      popup.style.maxHeight = `${Math.max(0, opensUp ? above : below)}px`
      popup.style.top = `${opensUp ? top - gap - popup.offsetHeight : bottom + gap}px`
      popup.style.left = `${Math.max(margin, Math.min(right, window.innerWidth - margin) - popup.offsetWidth)}px`
    }

    const updatePosition = () => position(button, menu)
    menu.showPopover()
    updatePosition()
    menu.querySelector<HTMLElement>('a[href], button:not([disabled])')?.focus({ preventScroll: true })
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      menu.hidePopover()
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open])

  return (
    <div ref={rootRef} className="relative inline-block text-left">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
        className="btn-outline min-h-[44px] gap-1.5 px-3 text-xs"
      >
        {label}
        <svg aria-hidden="true" viewBox="0 0 20 20" className={`h-4 w-4 transition ${open ? 'rotate-180' : ''}`}>
          <path d="M5 8l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <div
        ref={menuRef}
        id={menuId}
        popover="manual"
        hidden={!open}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest('a, button[type="submit"]')) {
            setOpen(false)
            buttonRef.current?.focus({ preventScroll: true })
          }
        }}
        className="fixed inset-auto m-0 w-max min-w-[min(14rem,calc(100vw-16px))] max-w-[calc(100vw-16px)] overflow-auto rounded-xl border border-[var(--border)] bg-[var(--surface-panel)] p-1.5 shadow-lg"
      >
        <div className="grid gap-0.5">{children}</div>
      </div>
    </div>
  )
}
