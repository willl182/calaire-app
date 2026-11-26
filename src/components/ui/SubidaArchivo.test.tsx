// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'

const descartarMock = vi.hoisted(() => vi.fn(async () => ({ ok: true as const })))
vi.mock('@/app/_acciones/archivos', () => ({ descartarArchivoSubidoAction: descartarMock }))

const { SubidaArchivo } = await import('./SubidaArchivo')

const archivo = (nombre: string, bytes = 64, tipo = 'application/pdf') =>
  new File([new Uint8Array(bytes)], nombre, { type: tipo })

beforeEach(() => {
  descartarMock.mockReset()
  descartarMock.mockResolvedValue({ ok: true as const })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('SubidaArchivo', () => {
  test('#17: antepone el texto visible al nombre accesible si falta', () => {
    const html = renderToStaticMarkup(
      <SubidaArchivo etiqueta="Elegir PDF" ariaLabel="PDF de seguridad social y ARL del acompañante 1" iniciar={async () => ({ error: 'x' })} />,
    )
    expect(html).toContain('aria-label="Elegir PDF: PDF de seguridad social y ARL del acompañante 1"')
  })

  test('al iniciar la subida enfoca el botón «Cancelar» y muestra progreso accesible; al cancelar devuelve el foco al selector ya habilitado', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((_u: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        }),
      ),
    )

    render(
      <SubidaArchivo
        etiqueta="Elegir PDF"
        ariaLabel="Soporte ARL"
        iniciar={async () => ({ uploadId: 'archSUBIDA0001', tamanoTrozo: 256 * 1024 })}
      />,
    )

    const input = screen.getByLabelText('Elegir PDF: Soporte ARL') as HTMLInputElement
    input.focus()
    fireEvent.change(input, { target: { files: [archivo('arl.pdf')] } })

    // (a) El botón Cancelar aparece y recibe el foco cuando el input pasa a disabled.
    const botonCancelar = await screen.findByRole('button', { name: 'Cancelar' })
    expect(input.disabled).toBe(true)
    expect(document.activeElement).toBe(botonCancelar)
    expect(screen.getByRole('progressbar', { name: 'Progreso de la subida de arl.pdf' })).toBeTruthy()

    // (b) Al cancelar, el foco vuelve al selector una vez que está habilitado de verdad.
    fireEvent.click(botonCancelar)
    await waitFor(() => {
      expect(input.disabled).toBe(false)
      expect(document.activeElement).toBe(input)
    })
    expect(screen.getByRole('alert').textContent).toContain('Subida cancelada.')
    expect(descartarMock).toHaveBeenCalledWith('archSUBIDA0001')
  })

  test('cancelación durante la acción de inicio devuelve foco al selector habilitado y descarta el archivo cuando `iniciar` resuelve', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    let resolverInicio!: (v: { uploadId: string; tamanoTrozo: number }) => void
    const iniciar = vi.fn(
      () => new Promise<{ uploadId: string; tamanoTrozo: number }>((resolve) => { resolverInicio = resolve }),
    )

    render(<SubidaArchivo etiqueta="Subir" ariaLabel="Documento" iniciar={iniciar} />)

    const input = screen.getByLabelText('Subir: Documento') as HTMLInputElement
    fireEvent.change(input, { target: { files: [archivo('lento.pdf')] } })

    const botonCancelar = await screen.findByRole('button', { name: 'Cancelar' })
    expect(document.activeElement).toBe(botonCancelar)

    // Cancelar mientras `iniciar` sigue pendiente.
    fireEvent.click(botonCancelar)
    await waitFor(() => {
      expect(input.disabled).toBe(false)
      expect(document.activeElement).toBe(input)
    })
    expect(screen.getByRole('alert').textContent).toContain('Subida cancelada.')
    expect(fetchSpy).not.toHaveBeenCalled()

    // Ahora resuelve `iniciar`: debe descartar el archivo pendiente creado.
    resolverInicio({ uploadId: 'archINICIO0002', tamanoTrozo: 256 * 1024 })
    await waitFor(() => {
      expect(descartarMock).toHaveBeenCalledWith('archINICIO0002')
    })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('error de tamaño muestra alerta y limpia el selector para permitir volver a elegir', async () => {
    const iniciar = vi.fn(async () => ({ uploadId: 'archNOUSADO001', tamanoTrozo: 256 * 1024 }))
    render(<SubidaArchivo etiqueta="Elegir archivo" ariaLabel="Acta" tamanoMaximo={100} iniciar={iniciar} />)

    const input = screen.getByLabelText('Elegir archivo: Acta') as HTMLInputElement
    fireEvent.change(input, { target: { files: [archivo('grande.pdf', 512)] } })

    expect(screen.getByRole('alert').textContent).toContain('supera el máximo')
    expect(input.value).toBe('')
    expect(iniciar).not.toHaveBeenCalled()
  })
})
