// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { DURACION_TOAST_MS, Toast } from './Toast'

describe('Toast', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  test('se cierra solo y vuelve a mostrarse cuando llega otro mensaje a la misma página', () => {
    const { rerender } = render(<Toast message="Hito creado." param="success" />)
    expect(screen.getByRole('status').textContent).toContain('Hito creado.')

    act(() => vi.advanceTimersByTime(DURACION_TOAST_MS + 10))
    expect(screen.queryByRole('status')).toBeNull()

    // Segunda acción: la misma instancia recibe otro mensaje (redirección a la misma ruta).
    rerender(<Toast message="Hito actualizado." param="success" />)
    expect(screen.getByRole('status').textContent).toContain('Hito actualizado.')
  })

  test('el segundo mensaje reinicia el temporizador (no se oculta con el del primero)', () => {
    const { rerender } = render(<Toast message="Primero." />)
    act(() => vi.advanceTimersByTime(DURACION_TOAST_MS - 1000))
    rerender(<Toast message="Segundo." />)
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.getByRole('status').textContent).toContain('Segundo.')
    act(() => vi.advanceTimersByTime(DURACION_TOAST_MS))
    expect(screen.queryByRole('status')).toBeNull()
  })

  test('quita el parámetro de la URL para no reaparecer al recargar', () => {
    window.history.replaceState(null, '', '/dashboard/rondas/r1/sgc?success=Hecho&carpeta=02')
    render(<Toast message="Hecho" param="success" />)
    expect(window.location.search).toBe('?carpeta=02')
  })
})

describe('Toast con el mismo mensaje repetido', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  test('repetir la misma acción en la misma página vuelve a mostrar el aviso', () => {
    const { rerender } = render(<Toast message="Hito actualizado." param="success" avisoId="render-1" />)
    act(() => vi.advanceTimersByTime(DURACION_TOAST_MS + 10))
    expect(screen.queryByRole('status')).toBeNull()

    rerender(<Toast message="Hito actualizado." param="success" avisoId="render-2" />)
    expect(screen.getByRole('status').textContent).toContain('Hito actualizado.')
  })

  test('se pausa mientras el puntero está encima y retoma al salir', () => {
    render(<Toast message="Guardado." avisoId="r1" />)
    const aviso = screen.getByRole('status')
    act(() => {
      aviso.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    })
    act(() => vi.advanceTimersByTime(DURACION_TOAST_MS * 2))
    expect(screen.getByRole('status')).toBeTruthy()
    act(() => {
      aviso.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))
    })
    act(() => vi.advanceTimersByTime(DURACION_TOAST_MS + 10))
    expect(screen.queryByRole('status')).toBeNull()
  })
})
