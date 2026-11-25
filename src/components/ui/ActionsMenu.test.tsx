// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { ActionsMenu } from './ActionsMenu'

afterEach(cleanup)

test('abre en un popover por encima del botón cuando falta espacio y devuelve el foco con Escape', () => {
  const { container } = render(
    <div className="overflow-hidden">
      <ActionsMenu><a href="/detalle">Ver detalle</a></ActionsMenu>
    </div>,
  )
  const trigger = screen.getByRole('button', { name: 'Acciones' })
  const popup = container.querySelector<HTMLElement>('[popover]')!
  // happy-dom carece de la API nativa de popovers.
  const show = vi.fn()
  const hide = vi.fn()
  Object.defineProperties(popup, { showPopover: { value: show }, hidePopover: { value: hide } })
  const bottom = window.innerHeight - 10
  vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: 100, y: bottom - 44, width: 100, height: 44 }),
  )
  vi.spyOn(popup, 'scrollHeight', 'get').mockReturnValue(120)
  vi.spyOn(popup, 'offsetHeight', 'get').mockReturnValue(120)

  fireEvent.click(trigger)
  expect(show).toHaveBeenCalledOnce()
  expect(popup.style.top).toBe(`${bottom - 44 - 4 - 120}px`)
  const link = within(popup).getByRole('link', { name: 'Ver detalle' })
  expect(document.activeElement).toBe(link)

  fireEvent.keyDown(link, { key: 'Escape' })
  expect(hide).toHaveBeenCalledOnce()
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(trigger)
})
