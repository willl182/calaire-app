import { describe, expect, test } from 'vitest'
import { exportacionVigente, tieneArchivoRef } from './archivos'

// Ola F: los archivos nuevos llenan `...ArchivoId` y dejan `...StorageId` en null.
describe('tieneArchivoRef', () => {
  test('acepta la referencia de Drive o la heredada de Storage', () => {
    expect(tieneArchivoRef({ archivoId: 'arch1', storageId: null })).toBe(true)
    expect(tieneArchivoRef({ archivoId: null, storageId: 'st1' })).toBe(true)
    expect(tieneArchivoRef({ archivoId: null, storageId: null })).toBe(false)
    expect(tieneArchivoRef({})).toBe(false)
    expect(tieneArchivoRef(null)).toBe(false)
  })
})

describe('exportacionVigente (F-PSEA-21)', () => {
  test('exportación recién generada en Drive con la revisión actual', () => {
    expect(exportacionVigente({ archivoId: 'arch1', storageId: null, revision: 3 }, 3)).toBe(true)
    expect(exportacionVigente({ archivoId: null, storageId: 'st1', revision: 3 }, 3)).toBe(true)
  })

  test('sigue exigiendo que la revisión coincida y que haya archivo', () => {
    expect(exportacionVigente({ archivoId: 'arch1', storageId: null, revision: 2 }, 3)).toBe(false)
    expect(exportacionVigente({ archivoId: 'arch1', storageId: null, revision: null }, null)).toBe(false)
    expect(exportacionVigente({ archivoId: null, storageId: null, revision: 3 }, 3)).toBe(false)
  })
})
