import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'vitest'

// F4 (regla del usuario): ningún PDF ni archivo nuevo se guarda en Convex Storage.
// Todo va a Google Drive con el servicio común. Este test falla si alguien vuelve a
// escribir en `_storage` desde `convex/**` (sin `_generated` ni tests).

const raiz = join(__dirname, '..', '..')
const PROHIBIDO = /\bstorage\s*\.\s*(store|generateUploadUrl)\s*\(/

function archivosConvex(dir: string): string[] {
  const salida: string[] = []
  for (const nombre of readdirSync(dir)) {
    const ruta = join(dir, nombre)
    if (statSync(ruta).isDirectory()) {
      if (nombre === '_generated' || nombre === 'node_modules') continue
      salida.push(...archivosConvex(ruta))
    } else if (/\.(ts|tsx|js|mjs)$/.test(nombre) && !/\.test\.(ts|tsx|js)$/.test(nombre)) {
      salida.push(ruta)
    }
  }
  return salida
}

export function usosProhibidos(archivos: Array<{ ruta: string; contenido: string }>) {
  return archivos.flatMap(({ ruta, contenido }) =>
    contenido.split('\n').flatMap((linea, i) => (PROHIBIDO.test(linea) ? [`${ruta}:${i + 1}`] : [])),
  )
}

describe('sin escrituras nuevas en Convex Storage', () => {
  test('convex/** no usa storage.store( ni storage.generateUploadUrl(', () => {
    const archivos = archivosConvex(join(raiz, 'convex')).map((ruta) => ({ ruta: relative(raiz, ruta), contenido: readFileSync(ruta, 'utf8') }))
    expect(archivos.length).toBeGreaterThan(10)
    expect(usosProhibidos(archivos)).toEqual([])
  })

  test('el detector reconoce las dos formas prohibidas', () => {
    expect(
      usosProhibidos([
        { ruta: 'a.ts', contenido: 'const id = await ctx.storage.store(blob)' },
        { ruta: 'b.ts', contenido: 'return ctx.storage .generateUploadUrl()' },
        { ruta: 'c.ts', contenido: 'const url = await ctx.storage.getUrl(id)' },
      ]),
    ).toEqual(['a.ts:1', 'b.ts:1'])
  })
})
