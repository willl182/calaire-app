import { describe, expect, test } from 'vitest'
import { informePublicadoDisponible, tieneArchivoCampo, tieneArchivoRef } from './archivoRef'

describe('referencias de archivo (storageId heredado o archivoId de Drive)', () => {
  test('tieneArchivoRef acepta cualquiera de las dos referencias', () => {
    expect(tieneArchivoRef('kg_storage', null)).toBe(true)
    expect(tieneArchivoRef(null, 'archivo_drive')).toBe(true)
    expect(tieneArchivoRef(null, undefined)).toBe(false)
  })

  test('tieneArchivoCampo lee los dos hermanos del prefijo', () => {
    expect(tieneArchivoCampo({ pdfStorageId: null, pdfArchivoId: 'a1' }, 'pdf')).toBe(true)
    expect(tieneArchivoCampo({ xlsxStorageId: 's1' }, 'xlsx')).toBe(true)
    expect(tieneArchivoCampo({ pdfStorageId: null, pdfArchivoId: null }, 'pdf')).toBe(false)
    expect(tieneArchivoCampo(null, 'pdf')).toBe(false)
  })

  test('informe publicado con solo archivoId (Drive) cuenta para EVID-ENVIO', () => {
    expect(informePublicadoDisponible({ estado: 'publicada', informeStorageId: null, informeArchivoId: 'a1' })).toBe(true)
    expect(informePublicadoDisponible({ estado: 'publicada', informeStorageId: 's1', informeArchivoId: null })).toBe(true)
    expect(informePublicadoDisponible({ estado: 'publicada', informeStorageId: null, informeArchivoId: null })).toBe(false)
    expect(informePublicadoDisponible({ estado: 'borrador_validado', informeArchivoId: 'a1' })).toBe(false)
    expect(informePublicadoDisponible(null)).toBe(false)
  })
})
