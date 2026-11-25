// Guarda estática contra el error «NEXT_REDIRECT» mostrado tras guardar bien (hallazgo C-1 de
// la ronda 1 de evaluación). `redirect()` de Next lanza una excepción: si la redirección de
// éxito está dentro de un `try` cuyo `catch` no la relanza, el `catch` la convierte en un
// mensaje de error. Esta prueba recorre las server actions y falla si:
//   - en `sgc/_acciones/*.ts`, algún `catch` no empieza con `unstable_rethrow(<error>)`;
//   - en cualquier otro archivo `'use server'`, un `try` que redirige tiene un `catch` que
//     no relanza primero.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'vitest'

const RAIZ = join(__dirname)
const ACCIONES_SGC = join(RAIZ, '(protected)/dashboard/rondas/[id]/sgc/_acciones')

type Bloque = { tryBody: string; catchParam: string | null; catchBody: string; linea: number }

/** Índice de la llave que cierra la que abre en `inicio`, saltando cadenas y comentarios. */
function cierreDeLlave(src: string, inicio: number) {
  let profundidad = 0
  for (let i = inicio; i < src.length; i++) {
    const c = src[i]
    if (c === '/' && src[i + 1] === '/') {
      i = src.indexOf('\n', i)
      if (i === -1) return -1
      continue
    }
    if (c === '/' && src[i + 1] === '*') {
      i = src.indexOf('*/', i) + 1
      continue
    }
    if (c === "'" || c === '"') {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++
      continue
    }
    if (c === '`') {
      // Las plantillas pueden tener `${…}` con llaves balanceadas: se cuentan igual.
      for (i++; i < src.length && src[i] !== '`'; i++) {
        if (src[i] === '\\') i++
        else if (src[i] === '$' && src[i + 1] === '{') {
          const fin = cierreDeLlave(src, i + 1)
          i = fin
        }
      }
      continue
    }
    if (c === '{') profundidad++
    if (c === '}') {
      profundidad--
      if (profundidad === 0) return i
    }
  }
  return -1
}

export function bloquesTryCatch(src: string): Bloque[] {
  const bloques: Bloque[] = []
  const re = /\btry\s*\{/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    const abreTry = m.index + m[0].length - 1
    const cierraTry = cierreDeLlave(src, abreTry)
    const resto = src.slice(cierraTry + 1)
    const catchMatch = /^\s*catch\s*(?:\(\s*(\w+)\s*\))?\s*\{/.exec(resto)
    if (!catchMatch) continue
    const abreCatch = cierraTry + 1 + catchMatch[0].length - 1
    const cierraCatch = cierreDeLlave(src, abreCatch)
    bloques.push({
      tryBody: src.slice(abreTry + 1, cierraTry),
      catchParam: catchMatch[1] ?? null,
      catchBody: src.slice(abreCatch + 1, cierraCatch),
      linea: src.slice(0, m.index).split('\n').length,
    })
  }
  return bloques
}

export function relanzaPrimero(bloque: Bloque) {
  if (!bloque.catchParam) return false
  return new RegExp(`^\\s*unstable_rethrow\\(\\s*${bloque.catchParam}\\s*\\)`).test(bloque.catchBody)
}

const REDIRIGE = /\b(redirect|redirectWith|permanentRedirect|notFound)\s*\(/

function archivosTs(dir: string): string[] {
  return readdirSync(dir).flatMap((nombre) => {
    const ruta = join(dir, nombre)
    if (statSync(ruta).isDirectory()) return archivosTs(ruta)
    return /\.tsx?$/.test(nombre) && !/\.test\.tsx?$/.test(nombre) ? [ruta] : []
  })
}

describe('server actions: la redirección de éxito no termina como error', () => {
  test('el analizador detecta el patrón defectuoso y acepta el corregido', () => {
    const malo = `try { await x(); redirectWith(id, 'success', 'ok') } catch (error) { redirectWith(id, 'error', String(error)) }`
    const bueno = `try { await x(); redirectWith(id, 'success', \`ok \${a}\`) } catch (error) {\n unstable_rethrow(error)\n redirectWith(id, 'error', 'x') }`
    expect(bloquesTryCatch(malo).map(relanzaPrimero)).toEqual([false])
    expect(bloquesTryCatch(bueno).map(relanzaPrimero)).toEqual([true])
  })

  test('sgc/_acciones: todo catch empieza con unstable_rethrow', () => {
    const fallos: string[] = []
    let total = 0
    for (const archivo of archivosTs(ACCIONES_SGC)) {
      for (const bloque of bloquesTryCatch(readFileSync(archivo, 'utf8'))) {
        total++
        if (!relanzaPrimero(bloque)) fallos.push(`${relative(RAIZ, archivo)}:${bloque.linea}`)
      }
    }
    expect(total).toBeGreaterThan(30)
    expect(fallos).toEqual([])
  })

  test('resto de server actions: un try que redirige relanza en su catch', () => {
    const fallos: string[] = []
    for (const archivo of archivosTs(RAIZ)) {
      const src = readFileSync(archivo, 'utf8')
      if (!/(?:^|\{)\s*['"]use server['"]/.test(src)) continue
      for (const bloque of bloquesTryCatch(src)) {
        if (REDIRIGE.test(bloque.tryBody) && !relanzaPrimero(bloque)) fallos.push(`${relative(RAIZ, archivo)}:${bloque.linea}`)
      }
    }
    expect(fallos).toEqual([])
  })
})
