import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'
import { CampoArchivo } from './CampoArchivo'

// F4 (punto 2): marcado accesible del campo de archivo por trozos.
describe('CampoArchivo', () => {
  test('grupo etiquetado, nombre accesible con el texto visible, estado aria-live, 44 px y solo archivo_id oculto', () => {
    const html = renderToStaticMarkup(<CampoArchivo descripcion="Archivo oficial" etiqueta="Elegir archivo" iniciar={async () => ({ error: 'x' })} />)
    expect(html).toMatch(/role="group" aria-labelledby="[^"]+"/)
    expect(html).toContain('(obligatorio)')
    expect(html).toContain('aria-label="Elegir archivo: Archivo oficial"')
    expect(html).toMatch(/<input type="hidden" name="archivo_id" value=""\/>/)
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain('min-h-[44px]')
    expect(html).not.toContain('name="archivo"')
  })
})
