// @vitest-environment happy-dom

import { cleanup, render, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import type { SgcDriveRecurso } from '@/server/sgc'
import { DriveDocumentalSgc } from './DriveDocumentalSgc'

vi.mock('./actions', () => ({
  cambiarEstadoDriveAction: vi.fn(),
  cambiarVisibilidadDriveAction: vi.fn(),
  crearDriveGoogleAction: vi.fn(),
  guardarDriveDefinitivoAction: vi.fn(),
  guardarDriveEditableAction: vi.fn(),
  inicializarDriveRondaAction: vi.fn(),
  reemplazarDriveRecursoAction: vi.fn(),
  retirarDriveRecursoAction: vi.fn(),
  subirDriveDefinitivoAction: vi.fn(),
}))
vi.mock('./F20Control', () => ({ default: () => null }))
vi.mock('./SgcRegistroDiligenciable', () => ({ SgcRegistroDiligenciable: () => null }))

afterEach(cleanup)

const root: SgcDriveRecurso = {
  _id: 'root', _creationTime: 0, rondaId: 'r1', proveedor: 'google_drive', tipo: 'carpeta',
  codigo: 'DRIVE_ROOT', nombre: 'Expediente', estado: 'creado', createdAt: 0, createdBy: 'admin',
  updatedAt: 0, updatedBy: 'admin',
}
const carpeta: SgcDriveRecurso = {
  ...root, _id: 'carpeta', parentId: root._id, codigo: 'planificacion', nombre: 'Planificación',
}
const documento: SgcDriveRecurso = {
  ...root, _id: 'doc', parentId: carpeta._id, tipo: 'documento', codigo: 'F-PSEA-01', nombre: 'Calendario',
  estado: 'diligenciado', publicaParticipante: true,
}

const props: Omit<ComponentProps<typeof DriveDocumentalSgc>, 'drive'> = {
  panel: {} as ComponentProps<typeof DriveDocumentalSgc>['panel'],
  avanceItems: [], nombresUsuarios: {}, rondaId: 'r1', rondaCodigo: 'R1', rondaNombre: 'Ronda 1',
  estadoDrive: {
    integracionConectada: false, expedienteInicializado: true, carpetaRondaCreada: false,
    carpetaRondaId: null, carpetaRondaUrl: null, carpetas: { total: 1, creadasEnDrive: 0 },
    documentos: { total: 1, conEnlace: 0 },
  },
  driveGoogleReady: false,
  driveGoogleConfig: { clientEmail: false, privateKey: false, rootFolderId: false, templateMap: false, sharedDriveId: false },
  selectedCarpeta: carpeta.codigo, selectedDocId: documento._id,
}

const explorador = (campos: Partial<SgcDriveRecurso>) => (
  <DriveDocumentalSgc {...props} drive={{ root, recursos: [root, carpeta, { ...documento, ...campos }] }} />
)

test('el listado y el detalle muestran la visibilidad real del definitivo', () => {
  const { rerender } = render(explorador({ definitivo: { webUrl: 'https://drive.google.com/definitivo' } }))
  expect(screen.queryByLabelText('Público para participantes')).toBeNull()
  expect(screen.queryByText('Publicado explícitamente')).toBeNull()
  expect(screen.getByText(/Cargue un archivo definitivo para compartir/)).toBeTruthy()

  rerender(explorador({ definitivo: { archivoId: 'archivo' } }))
  expect(screen.getByLabelText('Público para participantes')).toBeTruthy()
  expect(screen.getByText('Publicado explícitamente')).toBeTruthy()
  expect(screen.queryByText(/Cargue un archivo definitivo para compartir/)).toBeNull()
})

test.each<{ caso: string; campos: Partial<SgcDriveRecurso>; deshabilitado: boolean }>([
  { caso: 'solo archivo definitivo en Drive', campos: { definitivo: { archivoId: 'archivo' } }, deshabilitado: false },
  { caso: 'solo archivo definitivo heredado', campos: { definitivo: { storageId: 'local' } }, deshabilitado: false },
  { caso: 'sin enlace ni archivo definitivo', campos: {}, deshabilitado: true },
  { caso: 'solo enlace editable', campos: { webUrl: 'https://drive.google.com/editable' }, deshabilitado: false },
  { caso: 'ya diligenciado', campos: { estado: 'diligenciado', definitivo: { archivoId: 'archivo' } }, deshabilitado: true },
])('Marcar diligenciado con recurso $caso', ({ campos, deshabilitado }) => {
  render(explorador({ estado: 'creado', ...campos }))
  const detalle = within(screen.getByRole('complementary'))
  expect(detalle.getByRole<HTMLButtonElement>('button', { name: 'Marcar diligenciado' }).disabled).toBe(deshabilitado)
})
