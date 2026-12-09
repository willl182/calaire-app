// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { FileInput } from './FileInput'
import { TAMANO_MAXIMO_CSV_PUNTAJES } from '@/lib/archivos'

afterEach(() => cleanup())

describe('FileInput', () => {
  test('rechaza en cliente archivos mayores a maxSizeBytes, limpia el input y muestra alerta accesible', () => {
    const onChange = vi.fn()
    render(
      <>
        <label htmlFor="csv-pt">1. Puntajes CSV (máximo 3 MB)</label>
        <FileInput id="csv-pt" name="csv" accept=".csv,text/csv" maxSizeBytes={TAMANO_MAXIMO_CSV_PUNTAJES} onChange={onChange} />
      </>,
    )

    const input = screen.getByLabelText('1. Puntajes CSV (máximo 3 MB)') as HTMLInputElement
    const grande = new File([new Uint8Array(TAMANO_MAXIMO_CSV_PUNTAJES + 1)], 'grande.csv', { type: 'text/csv' })
    fireEvent.change(input, { target: { files: [grande] } })

    expect(onChange).not.toHaveBeenCalled()
    expect(input.value).toBe('')
    expect(screen.getByRole('alert').textContent).toContain('3,0 MB')

    // Elegir un archivo válido limpia la alerta y notifica onChange.
    const valido = new File([new Uint8Array(64)], 'puntajes.csv', { type: 'text/csv' })
    fireEvent.change(input, { target: { files: [valido] } })

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('puntajes.csv')).toBeTruthy()
  })
})

test('el texto del botón etiqueta el campo cuando no se proporciona aria-label', () => {
  render(<FileInput buttonLabel="Elegir CSV" />)
  const input = screen.getByLabelText<HTMLInputElement>('Elegir CSV')
  expect(input.getAttribute('type')).toBe('file')
  expect(input.labels?.[0].getAttribute('aria-hidden')).toBeNull()
})
