import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, test } from 'vitest'

// F4 (punto 7): tras la Ola F, `useFormularioPT.ts` ('use client') importaba un valor del
// barril `@/server/rondas`, que arrastra un módulo `server-only`, y la app daba 500.
// Ni tsc ni los tests lo detectaban. Este test falla si un archivo `'use client'` importa
// VALORES (no `import type`) de `@/server/*` o de `server-only`, directamente o a través
// de módulos intermedios. Los módulos `'use server'` son frontera: el cliente recibe una
// referencia a la acción, no su código.

const SRC = resolve(__dirname)
const RAIZ = resolve(SRC, '..')
const EXTENSIONES = ['.ts', '.tsx', '.js', '.mjs']

type Importacion = { especificador: string; linea: number }

function archivos(dir: string): string[] {
  return readdirSync(dir).flatMap((nombre) => {
    const ruta = join(dir, nombre)
    if (statSync(ruta).isDirectory()) return nombre === 'node_modules' ? [] : archivos(ruta)
    return /\.(ts|tsx)$/.test(nombre) && !/\.test\.(ts|tsx)$/.test(nombre) && !nombre.endsWith('.d.ts') ? [ruta] : []
  })
}

function directiva(fuente: ts.SourceFile): 'use client' | 'use server' | null {
  for (const sentencia of fuente.statements) {
    if (!ts.isExpressionStatement(sentencia) || !ts.isStringLiteral(sentencia.expression)) break
    if (sentencia.expression.text === 'use client' || sentencia.expression.text === 'use server') return sentencia.expression.text
  }
  return null
}

/** Importaciones que traen código en tiempo de ejecución (excluye `import type` y especificadores solo de tipo). */
export function importacionesDeValor(codigo: string, nombre = 'x.tsx'): Importacion[] {
  const fuente = ts.createSourceFile(nombre, codigo, ts.ScriptTarget.Latest, true, nombre.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const salida: Importacion[] = []
  const linea = (n: ts.Node) => fuente.getLineAndCharacterOfPosition(n.getStart()).line + 1
  for (const s of fuente.statements) {
    if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier)) {
      const c = s.importClause
      if (c?.isTypeOnly) continue
      // `import { type A, type B } from '…'` sin valores ni import por defecto: solo tipos.
      const soloTipos = c && !c.name && c.namedBindings && ts.isNamedImports(c.namedBindings) && c.namedBindings.elements.length > 0 && c.namedBindings.elements.every((e) => e.isTypeOnly)
      if (soloTipos) continue
      salida.push({ especificador: s.moduleSpecifier.text, linea: linea(s) })
    } else if (ts.isExportDeclaration(s) && s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier) && !s.isTypeOnly) {
      const soloTipos = s.exportClause && ts.isNamedExports(s.exportClause) && s.exportClause.elements.length > 0 && s.exportClause.elements.every((e) => e.isTypeOnly)
      if (!soloTipos) salida.push({ especificador: s.moduleSpecifier.text, linea: linea(s) })
    }
  }
  return salida
}

function resolver(desde: string, especificador: string): string | null {
  let base: string
  if (especificador.startsWith('@/convex/')) base = join(RAIZ, 'convex', especificador.slice('@/convex/'.length))
  else if (especificador.startsWith('@/')) base = join(SRC, especificador.slice(2))
  else if (especificador.startsWith('.')) base = resolve(dirname(desde), especificador)
  else return null // paquete de node_modules
  for (const candidato of [base, ...EXTENSIONES.map((e) => base + e), ...EXTENSIONES.map((e) => join(base, `index${e}`)), ...EXTENSIONES.map((e) => join(base, `index${e}x`))]) {
    if (existsSync(candidato) && statSync(candidato).isFile()) return candidato
  }
  return null
}

const esServidor = (ruta: string) => ruta.startsWith(join(SRC, 'server') + '/')

type Fuente = { directiva: ReturnType<typeof directiva>; imports: Importacion[] }
const cache = new Map<string, Fuente>()
function leer(ruta: string): Fuente {
  let f = cache.get(ruta)
  if (!f) {
    const codigo = readFileSync(ruta, 'utf8')
    const fuente = ts.createSourceFile(ruta, codigo, ts.ScriptTarget.Latest, true)
    f = { directiva: directiva(fuente), imports: importacionesDeValor(codigo, ruta) }
    cache.set(ruta, f)
  }
  return f
}

/** Primer camino de valores desde un módulo de cliente hasta `src/server` o `server-only`. */
function caminoProhibido(inicio: string): string[] | null {
  const vistos = new Set<string>([inicio])
  const cola: Array<{ ruta: string; camino: string[] }> = [{ ruta: inicio, camino: [relative(RAIZ, inicio)] }]
  while (cola.length) {
    const { ruta, camino } = cola.shift()!
    for (const imp of leer(ruta).imports) {
      const paso = `${camino[camino.length - 1]}:${imp.linea} → ${imp.especificador}`
      if (imp.especificador === 'server-only' || imp.especificador.startsWith('@/server/') || imp.especificador === '@/server') return [...camino.slice(0, -1), paso]
      const destino = resolver(ruta, imp.especificador)
      if (!destino || vistos.has(destino)) continue
      vistos.add(destino)
      if (esServidor(destino)) return [...camino.slice(0, -1), paso]
      if (leer(destino).directiva === 'use server') continue // frontera de server actions
      cola.push({ ruta: destino, camino: [...camino.slice(0, -1), paso, relative(RAIZ, destino)] })
    }
  }
  return null
}

describe('frontera cliente/servidor', () => {
  test("ningún módulo 'use client' arrastra valores de @/server/* ni server-only", () => {
    const clientes = archivos(SRC).filter((ruta) => leer(ruta).directiva === 'use client')
    expect(clientes.length).toBeGreaterThan(20)
    const violaciones = clientes.flatMap((ruta) => {
      const camino = caminoProhibido(ruta)
      return camino ? [camino.join('  ⇒  ')] : []
    })
    expect(violaciones).toEqual([])
  })

  test('el detector distingue valores de tipos', () => {
    const codigo = [
      "'use client'",
      "import type { Ronda } from '@/server/rondas'",
      "import { type Envio } from '@/server/rondas'",
      "import { getRonda } from '@/server/rondas'",
      "import { type A, b } from '@/server/sgc'",
      "export { c } from '@/server/files'",
      "export type { D } from '@/server/files'",
    ].join('\n')
    expect(importacionesDeValor(codigo).map((i) => i.linea)).toEqual([4, 5, 6])
  })
})
