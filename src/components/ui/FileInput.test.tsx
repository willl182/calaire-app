// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { FileInput } from './FileInput'

afterEach(cleanup)

test('el texto del botón etiqueta el campo cuando no se proporciona aria-label', () => {
  render(<FileInput buttonLabel="Elegir CSV" />)
  const input = screen.getByLabelText<HTMLInputElement>('Elegir CSV')
  expect(input.getAttribute('type')).toBe('file')
  expect(input.labels?.[0].getAttribute('aria-hidden')).toBeNull()
})
