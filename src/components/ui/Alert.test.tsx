// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test } from 'vitest'
import { Alert } from './Alert'

describe('Alert', () => {
  afterEach(cleanup)

  test('cada renderizado de un éxito monta un aviso nuevo aunque el texto se repita', () => {
    const { rerender } = render(<Alert tone="success" message="Plan de ronda guardado." />)
    const primero = screen.getByRole('status')
    rerender(<Alert tone="success" message="Plan de ronda guardado." />)
    // Nueva instancia: el nodo anterior se desmontó.
    expect(primero.isConnected).toBe(false)
    expect(screen.getByRole('status').textContent).toContain('Plan de ronda guardado.')
  })

  test('el error queda fijo en la página', () => {
    render(<Alert tone="error" message="No fue posible guardar." />)
    expect(screen.getByRole('alert').textContent).toBe('No fue posible guardar.')
  })
})
