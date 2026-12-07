// @vitest-environment happy-dom
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'

const descartarMock = vi.hoisted(() => vi.fn(async () => ({ ok: true as const })))
vi.mock('@/app/_acciones/archivos', () => ({ descartarArchivoSubidoAction: descartarMock }))

const { CampoArchivo } = await import('./CampoArchivo')

const archivo = (nombre: string, bytes = 32, tipo = 'application/pdf') =>
  new File([new Uint8Array(bytes)], nombre, { type: tipo })

function mockSubidaExitosa(mapa: Record<string, string>) {
  return vi.fn(async (url: string | URL | Request) => {
    const id = String(url).split('/').pop()!
    const archivoId = mapa[id] ?? id
    return Response.json({ completo: true, archivoId, url: `/api/archivos/${archivoId}` })
  })
}

beforeEach(() => {
  descartarMock.mockReset()
  descartarMock.mockResolvedValue({ ok: true as const })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('CampoArchivo', () => {
  test('marcado accesible: grupo etiquetado, nombre accesible con texto visible, aria-live, 44 px y solo archivo_id oculto', () => {
    const html = renderToStaticMarkup(<CampoArchivo descripcion="Archivo oficial" etiqueta="Elegir archivo" iniciar={async () => ({ error: 'x' })} />)
    expect(html).toMatch(/role="group" aria-labelledby="[^"]+"/)
    expect(html).toContain('(obligatorio)')
    expect(html).toContain('aria-label="Elegir archivo: Archivo oficial"')
    expect(html).toMatch(/<input type="hidden" name="archivo_id" value=""\/>/)
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain('min-h-[44px]')
    expect(html).not.toContain('name="archivo"')
  })

  test('envío bloqueado sin archivo cuando es requerido (preventDefault en listener nativo, alerta accesible y foco en selector)', async () => {
    const accion = vi.fn(async () => undefined)
    render(
      <form action={accion}>
        <CampoArchivo descripcion="Archivo oficial" etiqueta="Elegir archivo" iniciar={async () => ({ error: 'x' })} />
        <button type="submit">Guardar</button>
      </form>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))

    expect(accion).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('Suba el archivo antes de continuar.')
    const selector = screen.getByLabelText('Elegir archivo: Archivo oficial')
    expect(document.activeElement).toBe(selector)
    expect(selector.getAttribute('aria-required')).toBe('true')
    expect(selector.getAttribute('aria-invalid')).toBe('true')
    expect(selector.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id)
  })

  test('envío con archivo incluye el id en FormData, reinicia el estado visual y no descarta al desmontar', async () => {
    vi.stubGlobal('fetch', mockSubidaExitosa({ arch0000000001: 'arch0000000001' }))
    const recibidos: Array<FormDataEntryValue | null> = []
    const accion = vi.fn(async (fd: FormData) => {
      recibidos.push(fd.get('archivo_id'))
    })

    const { unmount } = render(
      <form action={accion}>
        <CampoArchivo
          descripcion="Informe PT"
          etiqueta="Elegir PDF"
          iniciar={async () => ({ uploadId: 'arch0000000001', tamanoTrozo: 256 * 1024 })}
        />
        <button type="submit">Subir informe</button>
      </form>,
    )

    const input = screen.getByLabelText('Elegir PDF: Informe PT') as HTMLInputElement
    fireEvent.change(input, { target: { files: [archivo('informe.pdf')] } })

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('informe.pdf se subió correctamente.')
    })

    fireEvent.click(screen.getByRole('button', { name: 'Subir informe' }))
    await waitFor(() => {
      expect(accion).toHaveBeenCalledTimes(1)
    })
    expect(recibidos).toEqual(['arch0000000001'])

    // Punto 3: tras el envío (p. ej. si falla la server action y no recarga la página),
    // el estado visual de SubidaArchivo se reinicia junto con el id para evitar contradicción.
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('Ningún archivo seleccionado')
    })

    // Reenviar sin volver a subir se bloquea de forma coherente con la UI.
    fireEvent.click(screen.getByRole('button', { name: 'Subir informe' }))
    expect(accion).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('alert').textContent).toContain('Suba el archivo antes de continuar.')

    // Desmontar tras un envío normal NO descarta el archivo enviado.
    unmount()
    expect(descartarMock).not.toHaveBeenCalled()
  })

  test('orden real del navegador: vaciar microtasks y renders entre submit y new FormData conserva archivo_id; formdata limpia después', async () => {
    vi.stubGlobal('fetch', mockSubidaExitosa({ archREALORDER001: 'archREALORDER001' }))

    const { container, unmount } = render(
      <form>
        <CampoArchivo
          descripcion="Informe real"
          etiqueta="Elegir PDF"
          iniciar={async () => ({ uploadId: 'archREALORDER001', tamanoTrozo: 256 * 1024 })}
        />
        <button type="submit">Enviar</button>
      </form>,
    )

    const input = screen.getByLabelText('Elegir PDF: Informe real') as HTMLInputElement
    fireEvent.change(input, { target: { files: [archivo('real.pdf')] } })
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('real.pdf se subió correctamente.')
    })

    const form = container.querySelector('form') as HTMLFormElement
    // Simula el clic real: primero corre el listener de submit en <form>, luego el navegador
    // vacía microtasks y React aplica renders pendientes ANTES del listener raíz que hace new FormData(form).
    const eventoSubmit = new SubmitEvent('submit', { bubbles: true, cancelable: true })
    form.dispatchEvent(eventoSubmit)
    expect(eventoSubmit.defaultPrevented).toBe(false)

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    const fd = new FormData(form)
    expect(fd.get('archivo_id')).toBe('archREALORDER001')

    // En un navegador real, new FormData(form) dispara `formdata` después de leer los campos.
    act(() => {
      form.dispatchEvent(new Event('formdata'))
    })
    expect(screen.getByRole('status').textContent).toContain('Ningún archivo seleccionado')
    const hidden = container.querySelector('input[type="hidden"][name="archivo_id"]') as HTMLInputElement
    expect(hidden.value).toBe('')

    unmount()
    expect(descartarMock).not.toHaveBeenCalled()
  })

  test('dos CampoArchivo en un mismo formulario: si el segundo bloquea el envío, el primero conserva su archivo y lo descarta al desmontar', async () => {
    vi.stubGlobal('fetch', mockSubidaExitosa({ archPRIMERO001: 'archPRIMERO001' }))
    const accion = vi.fn(async () => undefined)

    const { container, unmount } = render(
      <form action={accion}>
        <CampoArchivo
          nombre="archivo_uno"
          descripcion="Primer documento"
          etiqueta="Elegir primero"
          iniciar={async () => ({ uploadId: 'archPRIMERO001', tamanoTrozo: 256 * 1024 })}
        />
        <CampoArchivo
          nombre="archivo_dos"
          descripcion="Segundo documento"
          etiqueta="Elegir segundo"
          iniciar={async () => ({ uploadId: 'archSEGUNDO002', tamanoTrozo: 256 * 1024 })}
        />
        <button type="submit">Guardar ambos</button>
      </form>,
    )

    const inputUno = screen.getByLabelText('Elegir primero: Primer documento') as HTMLInputElement
    fireEvent.change(inputUno, { target: { files: [archivo('uno.pdf')] } })
    await waitFor(() => {
      expect(screen.getAllByRole('status')[0]?.textContent).toContain('uno.pdf se subió correctamente.')
    })

    // El segundo campo es requerido y está vacío: debe cancelar el envío sin afectar al primero.
    fireEvent.click(screen.getByRole('button', { name: 'Guardar ambos' }))
    await act(async () => {
      await Promise.resolve()
    })

    expect(accion).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('Suba el archivo antes de continuar.')
    const hiddenUno = container.querySelector('input[type="hidden"][name="archivo_uno"]') as HTMLInputElement
    expect(hiddenUno.value).toBe('archPRIMERO001')
    expect(screen.getAllByRole('status')[0]?.textContent).toContain('uno.pdf se subió correctamente.')
    expect(descartarMock).not.toHaveBeenCalled()

    // Al desmontar sin haber enviado, el primer campo todavía recuerda su id y lo descarta.
    unmount()
    expect(descartarMock).toHaveBeenCalledWith('archPRIMERO001')
  })

  test('selección A→B invalida y descarta A al elegir B, bloquea envío durante B y envía B al completar', async () => {
    let resolverB!: (res: Response) => void
    let llamada = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        llamada++
        if (llamada === 1) return Promise.resolve(Response.json({ completo: true, archivoId: 'archAAAAAAAA01', url: '/api/archivos/archAAAAAAAA01' }))
        return new Promise<Response>((resolve) => { resolverB = resolve })
      }),
    )

    let idInicio = 0
    const recibidos: Array<FormDataEntryValue | null> = []
    const accion = vi.fn(async (fd: FormData) => {
      recibidos.push(fd.get('archivo_id'))
    })

    const { container } = render(
      <form action={accion}>
        <CampoArchivo
          descripcion="Definitivo"
          etiqueta="Elegir archivo"
          iniciar={async () => ({ uploadId: ++idInicio === 1 ? 'archAAAAAAAA01' : 'archBBBBBBBB02', tamanoTrozo: 256 * 1024 })}
        />
        <button type="submit">Registrar</button>
      </form>,
    )

    const input = screen.getByLabelText('Elegir archivo: Definitivo') as HTMLInputElement
    fireEvent.change(input, { target: { files: [archivo('a.pdf')] } })
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('a.pdf se subió correctamente.')
    })

    // Empieza a subir B: invalida y descarta A de inmediato, y bloquea el envío mientras B sube.
    fireEvent.change(input, { target: { files: [archivo('b.pdf')] } })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancelar' })).toBeTruthy()
    })
    const hidden = container.querySelector('input[type="hidden"][name="archivo_id"]') as HTMLInputElement
    expect(hidden.value).toBe('')
    expect(descartarMock).toHaveBeenCalledTimes(1)
    expect(descartarMock).toHaveBeenCalledWith('archAAAAAAAA01')

    fireEvent.click(screen.getByRole('button', { name: 'Registrar' }))
    expect(accion).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('Espere a que termine la subida')

    // Termina B: no vuelve a descartar A y solo B queda listo para enviar.
    resolverB(Response.json({ completo: true, archivoId: 'archBBBBBBBB02', url: '/api/archivos/archBBBBBBBB02' }))
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('b.pdf se subió correctamente.')
    })
    expect(descartarMock).toHaveBeenCalledTimes(1)
    expect(descartarMock).not.toHaveBeenCalledWith('archBBBBBBBB02')

    fireEvent.click(screen.getByRole('button', { name: 'Registrar' }))
    await waitFor(() => {
      expect(accion).toHaveBeenCalledTimes(1)
    })
    expect(recibidos).toEqual(['archBBBBBBBB02'])
  })

  test('si B es rechazado tras subir A, no deja enviar A y descarta A', async () => {
    vi.stubGlobal('fetch', mockSubidaExitosa({ archAAAAAAAA01: 'archAAAAAAAA01' }))
    const accion = vi.fn(async () => undefined)

    render(
      <form action={accion}>
        <CampoArchivo
          descripcion="Versión oficial"
          etiqueta="Elegir archivo"
          tamanoMaximo={100}
          iniciar={async () => ({ uploadId: 'archAAAAAAAA01', tamanoTrozo: 256 * 1024 })}
        />
        <button type="submit">Guardar</button>
      </form>,
    )

    const input = screen.getByLabelText('Elegir archivo: Versión oficial') as HTMLInputElement
    fireEvent.change(input, { target: { files: [archivo('a.pdf', 50)] } })
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('a.pdf se subió correctamente.')
    })

    // B supera tamanoMaximo: rechazado en cliente.
    fireEvent.change(input, { target: { files: [archivo('b-grande.pdf', 500)] } })
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('supera el máximo')
    })

    expect(descartarMock).toHaveBeenCalledWith('archAAAAAAAA01')

    // Intentar enviar NO puede enviar A.
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(accion).not.toHaveBeenCalled()
  })

  test('al desmontarse con un archivo subido y no enviado, lo descarta en segundo plano', async () => {
    vi.stubGlobal('fetch', mockSubidaExitosa({ archHUERFANO01: 'archHUERFANO01' }))

    const { unmount } = render(
      <form>
        <CampoArchivo
          descripcion="Caso"
          etiqueta="Elegir archivo"
          iniciar={async () => ({ uploadId: 'archHUERFANO01', tamanoTrozo: 256 * 1024 })}
        />
      </form>,
    )

    const input = screen.getByLabelText('Elegir archivo: Caso') as HTMLInputElement
    fireEvent.change(input, { target: { files: [archivo('doc.pdf')] } })
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('doc.pdf se subió correctamente.')
    })

    expect(descartarMock).not.toHaveBeenCalled()
    unmount()
    expect(descartarMock).toHaveBeenCalledWith('archHUERFANO01')
  })

  test('bajo StrictMode el doble montaje inicial no descarta un archivo subido ni rompe el envío', async () => {
    vi.stubGlobal('fetch', mockSubidaExitosa({ archSTRICT0001: 'archSTRICT0001' }))
    const recibidos: Array<FormDataEntryValue | null> = []
    const accion = vi.fn(async (fd: FormData) => {
      recibidos.push(fd.get('archivo_id'))
    })

    const { container, unmount } = render(
      <StrictMode>
        <form action={accion}>
          <CampoArchivo
            descripcion="Acta estricta"
            etiqueta="Elegir PDF"
            iniciar={async () => ({ uploadId: 'archSTRICT0001', tamanoTrozo: 256 * 1024 })}
          />
          <button type="submit">Enviar acta</button>
        </form>
      </StrictMode>,
    )

    const input = screen.getByLabelText('Elegir PDF: Acta estricta') as HTMLInputElement
    fireEvent.change(input, { target: { files: [archivo('acta.pdf')] } })
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('acta.pdf se subió correctamente.')
    })

    expect(descartarMock).not.toHaveBeenCalled()
    const hidden = container.querySelector('input[type="hidden"][name="archivo_id"]') as HTMLInputElement
    expect(hidden.value).toBe('archSTRICT0001')

    fireEvent.click(screen.getByRole('button', { name: 'Enviar acta' }))
    await waitFor(() => {
      expect(accion).toHaveBeenCalledTimes(1)
    })
    expect(recibidos).toEqual(['archSTRICT0001'])

    unmount()
    expect(descartarMock).not.toHaveBeenCalled()
  })
})
