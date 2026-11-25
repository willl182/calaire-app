// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { Sidebar } from './SidebarNav'

vi.mock('next/navigation', () => ({ usePathname: () => '/dashboard' }))
vi.mock('./actions', () => ({ signOutAction: vi.fn() }))
afterEach(cleanup)

test.each(['Abrir menú de navegación', 'Menú de usuario'])('%s se cierra con Escape y clic fuera', (name) => {
  render(<><Sidebar userEmail="equipo@example.test" canViewSgcMaestro /><button>Fuera</button></>)
  const trigger = screen.getByRole('button', { name })
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(trigger.hasAttribute('aria-controls')).toBe(false)

  fireEvent.click(trigger)
  const panel = document.getElementById(trigger.getAttribute('aria-controls')!)!
  const firstLink = within(panel).getAllByRole('link')[0]
  expect(document.activeElement).toBe(firstLink)
  fireEvent.keyDown(firstLink, { key: 'Escape' })
  expect(document.activeElement).toBe(trigger)
  expect(panel.isConnected).toBe(false)
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(trigger.hasAttribute('aria-controls')).toBe(false)

  fireEvent.click(trigger)
  const outside = screen.getByRole('button', { name: 'Fuera' })
  outside.focus()
  fireEvent.click(outside)
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(trigger.hasAttribute('aria-controls')).toBe(false)
  expect(document.activeElement).toBe(outside)
})
