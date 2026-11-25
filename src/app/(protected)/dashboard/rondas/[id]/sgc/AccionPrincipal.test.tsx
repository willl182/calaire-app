// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { SgcAvanceItem, SgcDriveRecurso } from '@/server/sgc'
import { AccionPrincipal } from './AccionPrincipal'

vi.mock('@/server/convex', () => ({ getConvexToken: vi.fn() }))

vi.mock('./actions', () => ({
  aprobarDocumentoExpedienteAction: vi.fn(),
  cambiarEstadoDriveAction: vi.fn(),
  cambiarVisibilidadDriveAction: vi.fn(),
  crearDriveGoogleAction: vi.fn(),
}))

afterEach(cleanup)

const item: SgcAvanceItem = {
  codigo: 'F-PSEA-01', nombre: 'Calendario', etapaKey: 'planificacion', etapaNumero: '01',
  carpeta: 'planificacion', orden: 1, ordenLogico: 1, responsable: 'coordinador',
  obligatoriedad: 'obligatorio', aplica: true, cuentaEnAvance: true, estado: 'pendiente',
  subestado: null, nivel: 'bloqueante', motivo: '', destino: '#doc-F-PSEA-01',
}
const recurso: SgcDriveRecurso = {
  _id: 'doc', _creationTime: 0, rondaId: 'r1', proveedor: 'google_drive', tipo: 'documento',
  codigo: item.codigo, nombre: item.nombre, estado: 'pendiente', createdAt: 0, createdBy: 'admin',
  updatedAt: 0, updatedBy: 'admin',
}
const props = {
  item, recurso, rondaId: 'r1', rondaCodigo: 'R1', rondaNombre: 'Ronda 1',
  detalleHref: '#explorador', driveGoogleReady: true, tienePlantillaDrive: true,
}

describe('Acción principal del expediente', () => {
  test('un documento automático completo solo ofrece su exportación', () => {
    render(<AccionPrincipal {...props} item={{ ...item, codigo: 'F-PSEA-04', estado: 'completo' }} />)
    expect(screen.getByRole('link', { name: /Descargar F-PSEA-04/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Crear en Drive' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Registrar enlace' })).toBeNull()
  })

  test('ofrece el enlace manual si falta plantilla y explica el alcance si existe', () => {
    const { rerender } = render(<AccionPrincipal {...props} tienePlantillaDrive={false} />)
    expect(screen.getByRole('link', { name: 'Registrar enlace' }).getAttribute('href')).toBe('#explorador')
    expect(screen.queryByRole('button', { name: 'Crear en Drive' })).toBeNull()
    rerender(<AccionPrincipal {...props} />)
    expect(screen.getByRole('button', { name: 'Crear en Drive' })).toBeTruthy()
    expect(screen.getByText(/para toda la ronda/)).toBeTruthy()
  })

  test('diligenciar y marcar diligenciado son accesos separados', () => {
    render(<AccionPrincipal {...props} item={{ ...item, estado: 'en_proceso' }}
      recurso={{ ...recurso, estado: 'creado', webUrl: 'https://drive.google.com/ejemplo' }} />)
    expect(screen.getByRole('link', { name: /^Diligenciar/ })).toBeTruthy()
    const marcar = screen.getByRole('button', { name: 'Marcar diligenciado' })
    expect(marcar.closest('form')?.querySelector('input[name="estado"]')?.getAttribute('value')).toBe('diligenciado')
  })

  test('F-PSEA-20 guía la carga y la confirmación de uso sin pedir enlace', () => {
    const rotulado = { ...props, item: { ...item, codigo: 'F-PSEA-20' }, recurso: { ...recurso, codigo: 'F-PSEA-20', webUrl: null } }
    const { rerender } = render(<AccionPrincipal {...rotulado} />)
    expect(screen.getByRole('link', { name: 'Cargar definitivo' }).getAttribute('href')).toBe('#explorador')

    const conArchivo = { ...rotulado.recurso, definitivo: { archivoId: 'archivo' } }
    rerender(<AccionPrincipal {...rotulado} item={{ ...rotulado.item, estado: 'en_proceso' }}
      recurso={{ ...conArchivo, estado: 'creado' }} />)
    expect(screen.getByRole('link', { name: 'Confirmar uso en ronda' }).getAttribute('href')).toBe('#explorador')

    rerender(<AccionPrincipal {...rotulado} tienePlantillaDrive={false}
      item={{ ...rotulado.item, estado: 'completo' }} recurso={{ ...conArchivo, estado: 'diligenciado', usadoEnRonda: true }} />)
    expect(screen.getByText('Definitivo cargado')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Registrar enlace' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Publicar/ })).toBeNull()
  })

  test('un archivo definitivo permite diligenciar y publicar sin un editable', () => {
    const conArchivo = { ...recurso, webUrl: null, definitivo: { storageId: 'archivo' } }
    const { rerender } = render(<AccionPrincipal {...props} item={{ ...item, estado: 'en_proceso' }}
      recurso={{ ...conArchivo, estado: 'creado' }} />)
    expect(screen.getByRole('button', { name: 'Marcar diligenciado' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /^Diligenciar/ })).toBeNull()

    rerender(<AccionPrincipal {...props} item={{ ...item, estado: 'completo' }}
      recurso={{ ...conArchivo, estado: 'diligenciado' }} />)
    expect(screen.getByRole('button', { name: 'Publicar F-PSEA-01 a participantes' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Crear en Drive' })).toBeNull()
  })

  test.each([true, false])('un definitivo enlazado es interno, con visibilidad guardada %s', (publicaParticipante) => {
    render(<AccionPrincipal {...props} item={{ ...item, estado: 'completo' }} recurso={{
      ...recurso, estado: 'diligenciado', webUrl: 'https://drive.google.com/editable',
      definitivo: { webUrl: 'https://drive.google.com/definitivo' }, publicaParticipante,
    }} />)
    expect(screen.queryByRole('button', { name: /^Publicar/ })).toBeNull()
    expect(screen.queryByText('Publicado')).toBeNull()
    expect(screen.getByText('Enlace definitivo interno')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Cargar definitivo' })).toBeTruthy()
  })

  test('habilita la aprobación por subestado, con independencia de la redacción', () => {
    const cierre = { ...item, codigo: 'EVID-CIERRE', subestado: 'bloqueado', motivo: 'Prepare el expediente.' }
    const { rerender } = render(<AccionPrincipal {...props} item={cierre} />)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Aprobar cierre' }).disabled).toBe(true)
    rerender(<AccionPrincipal {...props} item={{ ...cierre, subestado: null, motivo: 'Sin bloqueantes.' }} />)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Aprobar cierre' }).disabled).toBe(false)
  })
})
