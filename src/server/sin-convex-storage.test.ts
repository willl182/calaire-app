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

test('los lectores de URLs firmadas de Convex verifican primero el secreto de servidor', async () => {
  const ts = await import('typescript')
  const sinSecreto: string[] = []
  for (const ruta of archivosConvex(join(raiz, 'convex'))) {
    const relativa = relative(raiz, ruta)
    // Helper que solo devuelve al consumidor de Convex. Certificados se revisa en su hito.
    if (relativa === 'convex/archivos/vinculo.ts' || relativa === 'convex/pt/certificates.ts') continue
    const fuente = ts.createSourceFile(ruta, readFileSync(ruta, 'utf8'), ts.ScriptTarget.Latest, true)

    function revisar(nodo: import('typescript').Node, protegido = false) {
      if (ts.isPropertyAssignment(nodo) && nodo.name.getText(fuente) === 'handler') {
        const fn = nodo.initializer
        if (ts.isArrowFunction(fn) && ts.isBlock(fn.body)) {
          protegido = /^await exigirServidor\(/.test(fn.body.statements[0]?.getText(fuente) ?? '')
        }
      }
      if (ts.isCallExpression(nodo) && /^(?:urlDeRef|.*\.storage\.getUrl)$/.test(nodo.expression.getText(fuente)) && !protegido) {
        sinSecreto.push(`${relativa}:${fuente.getLineAndCharacterOfPosition(nodo.getStart()).line + 1}`)
      }
      ts.forEachChild(nodo, (hijo) => revisar(hijo, protegido))
    }

    revisar(fuente)
  }
  expect(sinSecreto).toEqual([])
})

test('el ejemplo de despliegue incluye las variables del servicio de archivos', () => {
  const entorno = readFileSync(join(raiz, '.env.example'), 'utf8')
  const fuentes = ['src/server/files.ts', 'src/server/google-drive.ts', 'convex/archivos/servidor.ts', 'convex/_lib/driveNode.ts']
  const nombres = new Set(fuentes.flatMap((ruta) =>
    readFileSync(join(raiz, ruta), 'utf8').match(/\b(?:GOOGLE_DRIVE_[A-Z_]+|GOOGLE_APPLICATION_CREDENTIALS|ARCHIVOS_SERVER_SECRET)\b/g) ?? [],
  ))
  expect(nombres).toContain('ARCHIVOS_SERVER_SECRET')
  for (const nombre of nombres) expect(entorno).toMatch(new RegExp(`^${nombre}=`, 'm'))
})
