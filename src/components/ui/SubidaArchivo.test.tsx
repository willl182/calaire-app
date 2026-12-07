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
    // En el primer render no roba el foco.
    expect(document.activeElement).toBe(document.body)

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

  test('al terminar con éxito devuelve el foco al selector si estaba en «Cancelar», y no lo roba si el usuario está en otro control', async () => {
    let resolverSubida!: (res: Response) => void
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { resolverSubida = resolve })))

    render(
      <div>
        <SubidaArchivo
          etiqueta="Elegir PDF"
          ariaLabel="Informe final"
          iniciar={async () => ({ uploadId: 'archEXITO0001', tamanoTrozo: 256 * 1024 })}
        />
        <input aria-label="Observaciones" type="text" />
      </div>,
    )

    const input = screen.getByLabelText('Elegir PDF: Informe final') as HTMLInputElement
    const otro = screen.getByLabelText('Observaciones') as HTMLInputElement
    expect(document.activeElement).toBe(document.body)

    // Caso 1: foco permanece en «Cancelar» al terminar con éxito -> vuelve al selector habilitado.
    fireEvent.change(input, { target: { files: [archivo('exito-1.pdf')] } })
    const cancelar1 = await screen.findByRole('button', { name: 'Cancelar' })
    expect(document.activeElement).toBe(cancelar1)

    resolverSubida(Response.json({ completo: true, archivoId: 'archEXITO0001', url: '/api/archivos/archEXITO0001' }))
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('exito-1.pdf se subió correctamente.')
      expect(input.disabled).toBe(false)
      expect(document.activeElement).toBe(input)
    })

    // Caso 2: el usuario mueve el foco a otro control antes de que termine -> no se roba el foco.
    fireEvent.change(input, { target: { files: [archivo('exito-2.pdf')] } })
    await screen.findByRole('button', { name: 'Cancelar' })
    otro.focus()
    expect(document.activeElement).toBe(otro)

    resolverSubida(Response.json({ completo: true, archivoId: 'archEXITO0002', url: '/api/archivos/archEXITO0002' }))
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('exito-2.pdf se subió correctamente.')
      expect(input.disabled).toBe(false)
    })
    expect(document.activeElement).toBe(otro)
  })

  test('al terminar con error devuelve el foco al selector si estaba en «Cancelar», y no lo roba si el usuario está en otro control', async () => {
    let resolverSubida!: (res: Response) => void
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { resolverSubida = resolve })))

    render(
      <div>
        <SubidaArchivo
          etiqueta="Elegir PDF"
          ariaLabel="Certificado"
          iniciar={async () => ({ uploadId: 'archERROR0001', tamanoTrozo: 256 * 1024 })}
        />
        <input aria-label="Notas" type="text" />
      </div>,
    )

    const input = screen.getByLabelText('Elegir PDF: Certificado') as HTMLInputElement
    const otro = screen.getByLabelText('Notas') as HTMLInputElement

    // Caso 1: foco en «Cancelar» al fallar -> devuelve foco al selector habilitado (no a <body>).
    fireEvent.change(input, { target: { files: [archivo('fallo-1.pdf')] } })
    const cancelar1 = await screen.findByRole('button', { name: 'Cancelar' })
    expect(document.activeElement).toBe(cancelar1)

    resolverSubida(Response.json({ error: 'Tipo de archivo no permitido.' }, { status: 415 }))
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Tipo de archivo no permitido.')
      expect(input.disabled).toBe(false)
      expect(document.activeElement).toBe(input)
    })

    // Caso 2: usuario en otro control al fallar -> no se roba el foco.
    fireEvent.change(input, { target: { files: [archivo('fallo-2.pdf')] } })
    await screen.findByRole('button', { name: 'Cancelar' })
    otro.focus()
    expect(document.activeElement).toBe(otro)

    resolverSubida(Response.json({ error: 'Tipo de archivo no permitido.' }, { status: 415 }))
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Tipo de archivo no permitido.')
      expect(input.disabled).toBe(false)
    })
    expect(document.activeElement).toBe(otro)
  })

  test('cambios de `disabled` del padre durante la subida o tras cancelar no roban el foco al usuario', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((_u: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        }),
      ),
    )

    const iniciar = async () => ({ uploadId: 'archDISABLED01', tamanoTrozo: 256 * 1024 })
    const { rerender } = render(
      <div>
        <SubidaArchivo etiqueta="Elegir PDF" ariaLabel="Anexo" disabled={false} iniciar={iniciar} />
        <input aria-label="Otro campo" type="text" />
      </div>,
    )

    const input = screen.getByLabelText('Elegir PDF: Anexo') as HTMLInputElement
    const otro = screen.getByLabelText('Otro campo') as HTMLInputElement

    fireEvent.change(input, { target: { files: [archivo('anexo.pdf')] } })
    const botonCancelar = await screen.findByRole('button', { name: 'Cancelar' })
    expect(document.activeElement).toBe(botonCancelar)

    // El usuario sale a otro control y el padre cambia `disabled`: NO debe devolver el foco a «Cancelar».
    otro.focus()
    expect(document.activeElement).toBe(otro)
    rerender(
      <div>
        <SubidaArchivo etiqueta="Elegir PDF" ariaLabel="Anexo" disabled={true} iniciar={iniciar} />
        <input aria-label="Otro campo" type="text" />
      </div>,
    )
    expect(document.activeElement).toBe(otro)

    // El usuario enfoca «Cancelar» y cancela mientras el padre sigue con `disabled={true}`.
    botonCancelar.focus()
    fireEvent.click(botonCancelar)
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Subida cancelada.')
    })
    expect(input.disabled).toBe(true)

    // Antes de que el padre rehabilite, el usuario mueve el foco a otro campo (y aunque luego pierda el foco):
    // al pasar `disabled` a `false`, la bandera de devolución ya quedó limpia y no roba el foco.
    otro.focus()
    expect(document.activeElement).toBe(otro)
    otro.blur()
    expect(document.activeElement).toBe(document.body)
    rerender(
      <div>
        <SubidaArchivo etiqueta="Elegir PDF" ariaLabel="Anexo" disabled={false} iniciar={iniciar} />
        <input aria-label="Otro campo" type="text" />
      </div>,
    )
    expect(input.disabled).toBe(false)
    expect(document.activeElement).toBe(document.body)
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

test('durante el registro final muestra un estado enfocado y devuelve el error de la acción', async () => {
  let responder!: (respuesta: Response) => void
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { responder = resolve })))
  let registrar!: (resultado: { ok: false; error: string }) => void
  const onSubido = () => new Promise<{ ok: false; error: string }>((resolve) => { registrar = resolve })
  render(<SubidaArchivo iniciar={async () => ({ uploadId: 'archREGISTRO001', tamanoTrozo: 256 * 1024 })} onSubido={onSubido} />)

  const input = screen.getByLabelText('Subir archivo') as HTMLInputElement
  fireEvent.change(input, { target: { files: [archivo('acta.pdf')] } })
  const cancelar = await screen.findByRole('button', { name: 'Cancelar' })
  await waitFor(() => expect(document.activeElement).toBe(cancelar))
  await waitFor(() => expect(responder).toBeTypeOf('function'))
  responder(Response.json({ completo: true, archivoId: 'archREGISTRO001', url: '/api/archivos/archREGISTRO001' }))

  const estado = await screen.findByText('Registrando… acta.pdf')
  expect(estado.getAttribute('role')).toBe('status')
  await waitFor(() => expect(document.activeElement).toBe(estado))
  expect(screen.queryByRole('button', { name: 'Cancelar' })).toBeNull()
  expect(input.disabled).toBe(true)

  registrar({ ok: false, error: 'La subida caducó.' })
  expect((await screen.findByRole('alert')).textContent).toContain('La subida caducó.')
  expect(input.disabled).toBe(false)
  await waitFor(() => expect(document.activeElement).toBe(input))
})
