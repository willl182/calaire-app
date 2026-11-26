// Guarda estática contra el error «NEXT_REDIRECT» mostrado tras guardar bien (hallazgo C-1 de
// la ronda 1 de evaluación). Las redirecciones de Next lanzan excepciones que un catch
// debe relanzar antes de convertir otros errores en mensajes. En sgc/_acciones se exige
// unstable_rethrow al principio de todos los catch, incluso si el try no redirige.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import ts from 'typescript'
import { describe, expect, test } from 'vitest'

const RAIZ = join(__dirname)
const ACCIONES_SGC = join(RAIZ, '(protected)/dashboard/rondas/[id]/sgc/_acciones')
const REDIRECCIONES_NEXT = new Set(['redirect', 'permanentRedirect', 'notFound'])

function tieneDirectivaServer(sentencias: ts.NodeArray<ts.Statement>) {
  for (const sentencia of sentencias) {
    if (!ts.isExpressionStatement(sentencia) || !ts.isStringLiteral(sentencia.expression)) break
    if (sentencia.expression.text === 'use server') return true
  }
  return false
}

function sinParentesis(expresion: ts.Expression) {
  while (ts.isParenthesizedExpression(expresion)) expresion = expresion.expression
  return expresion
}

function analizarCatch(archivo: string, contenido: string, revisarTodos = false) {
  const fuente = ts.createSourceFile(archivo, contenido, ts.ScriptTarget.Latest, true)
  const bloques: { linea: number; relanza: boolean }[] = []
  let checker: ts.TypeChecker | undefined

  function declaracionDe(id: ts.Identifier) {
    if (!checker) {
      // Para reconocer el origen de una llamada basta con enlazar los símbolos del archivo.
      const opciones = { noResolve: true, noLib: true, types: [] }
      const host = ts.createCompilerHost(opciones)
      host.getSourceFile = (nombre) => nombre === archivo ? fuente : undefined
      checker = ts.createProgram([archivo], opciones, host).getTypeChecker()
    }
    return checker.getSymbolAtLocation(id)?.declarations?.[0]
  }

  function nombreDeNavegacion(llamada: ts.CallExpression) {
    const destino = sinParentesis(llamada.expression)
    let nombre: string
    let declaracion: ts.Declaration | undefined
    if (ts.isIdentifier(destino)) {
      declaracion = declaracionDe(destino)
      if (!declaracion || !ts.isImportSpecifier(declaracion) || declaracion.isTypeOnly) return
      nombre = (declaracion.propertyName ?? declaracion.name).text
    } else if (ts.isPropertyAccessExpression(destino) || ts.isElementAccessExpression(destino)) {
      const base = sinParentesis(destino.expression)
      if (!ts.isIdentifier(base)) return
      if (ts.isPropertyAccessExpression(destino)) nombre = destino.name.text
      else if (ts.isStringLiteral(destino.argumentExpression)) nombre = destino.argumentExpression.text
      else return
      declaracion = declaracionDe(base)
      if (!declaracion || !ts.isNamespaceImport(declaracion)) return
    } else {
      return
    }

    const importacion = ts.findAncestor(declaracion, ts.isImportDeclaration)
    if (!importacion || importacion.importClause?.isTypeOnly || !ts.isStringLiteral(importacion.moduleSpecifier)) return
    const modulo = importacion.moduleSpecifier.text
    if (modulo === 'next/navigation' && (REDIRECCIONES_NEXT.has(nombre) || nombre === 'unstable_rethrow')) return nombre
    if (nombre === 'redirectWith' && modulo.startsWith('.')
      && join(dirname(archivo), modulo) === join(ACCIONES_SGC, 'comunes')) return nombre
  }

  function contieneRedireccion(nodo: ts.Node): true | undefined {
    // Las funciones anidadas y los callbacks se revisan en su propio cuerpo, sin
    // inferir cuándo se invocan para atribuir sus redirecciones al try que los contiene.
    if (ts.isFunctionLike(nodo)) return
    if (ts.isCallExpression(nodo)) {
      const nombre = nombreDeNavegacion(nodo)
      if (nombre && (REDIRECCIONES_NEXT.has(nombre) || nombre === 'redirectWith')) return true
    }
    return ts.forEachChild(nodo, contieneRedireccion)
  }

  function relanzaPrimero(captura: ts.CatchClause) {
    const variable = captura.variableDeclaration?.name
    const primera = captura.block.statements[0]
    if (!variable || !ts.isIdentifier(variable) || !primera || !ts.isExpressionStatement(primera)) return false
    const llamada = sinParentesis(primera.expression)
    if (!ts.isCallExpression(llamada) || ts.isCallChain(llamada)
      || nombreDeNavegacion(llamada) !== 'unstable_rethrow' || llamada.arguments.length !== 1) return false
    const argumento = sinParentesis(llamada.arguments[0])
    return ts.isIdentifier(argumento) && argumento.text === variable.text
  }

  function visitar(nodo: ts.Node, enAccion: boolean) {
    if (ts.isTryStatement(nodo) && nodo.catchClause
      && (revisarTodos || (enAccion && contieneRedireccion(nodo.tryBlock)))) {
      const captura = nodo.catchClause
      bloques.push({
        linea: fuente.getLineAndCharacterOfPosition(captura.getStart(fuente)).line + 1,
        relanza: relanzaPrimero(captura),
      })
    }
    const cuerpo = ts.isFunctionLike(nodo) && 'body' in nodo ? nodo.body : undefined
    const accionInline = cuerpo && ts.isBlock(cuerpo) && tieneDirectivaServer(cuerpo.statements)
    ts.forEachChild(nodo, (hijo) => visitar(hijo, enAccion || (accionInline === true && hijo === cuerpo)))
  }

  visitar(fuente, tieneDirectivaServer(fuente.statements))
  return bloques
}

function archivosTs(dir: string): string[] {
  return readdirSync(dir).flatMap((nombre) => {
    const ruta = join(dir, nombre)
    if (statSync(ruta).isDirectory()) return archivosTs(ruta)
    return /\.tsx?$/.test(nombre) && !/\.test\.tsx?$/.test(nombre) ? [ruta] : []
  })
}

describe('server actions: la redirección de éxito no termina como error', () => {
  const importacionNext = "import { redirect, permanentRedirect, notFound, unstable_rethrow } from 'next/navigation'"

  test.each([
    ['catch tipado y comentarios', 'try { redirect("/") } /* motivo */ catch (e: unknown) { /* antes */ unstable_rethrow(e) }', [true]],
    ['catch tipado sin relanzar', 'try { redirect("/") } catch (e: unknown) {}', [false]],
    ['catch sin variable', 'try { redirect("/") } catch {}', [false]],
    ['variable equivocada', 'try { redirect("/") } catch (e) { unstable_rethrow(otro) }', [false]],
    ['relanzamiento tardío', 'try { redirect("/") } catch (e) { log(e); unstable_rethrow(e) }', [false]],
    ['relanzamiento condicional', 'try { redirect("/") } catch (e) { e && unstable_rethrow(e) }', [false]],
    ['relanzamiento como parte de otra expresión', 'try { redirect("/") } catch (e) { unstable_rethrow(e) && log(e) }', [false]],
    ['variantes de navegación', 'try { permanentRedirect("/") } catch (e) {}\ntry { notFound() } catch (e) {}', [false, false]],
    ['llamada en una interpolación', 'try { void `destino ${redirect("/")}` } catch (e) {}', [false]],
  ])('analiza %s', (_, contenido, esperado) => {
    expect(analizarCatch('acciones.ts', `'use server'\n${importacionNext}\n${contenido}`).map(({ relanza }) => relanza)).toEqual(esperado)
  })

  test('reconoce el helper redirectWith de SGC y un relanzamiento con espacio antes del paréntesis', () => {
    const contenido = `'use server'
import { unstable_rethrow } from 'next/navigation'
import { redirectWith } from '../_acciones/comunes'
try { redirectWith(id, 'success', \`ok \${a}\`) } catch (e) { unstable_rethrow (e) }`
    expect(analizarCatch(join(ACCIONES_SGC, '../f-psea-19/page.tsx'), contenido)).toEqual([{ linea: 4, relanza: true }])
  })

  test('distingue las llamadas del texto de comentarios, cadenas, plantillas y regex', () => {
    const contenido = [
      "'use server'",
      importacionNext,
      'try {',
      '  // redirect("/"), catch { /*',
      '  /* try { redirect("/") } catch (e) {} */',
      '  void "redirect(/ catch {"',
      '  void `redirect(/ catch } /*`',
      '  void /[redirect( catch {}/*]/',
      '} catch {}',
      'try { void /[}]/; redirect("/") } catch {}',
    ].join('\n')
    expect(analizarCatch('acciones.ts', contenido)).toEqual([{ linea: 10, relanza: false }])
  })

  test('un comentario de bloque sin cierre dentro de un try no impide analizar los bloques anteriores', () => {
    const contenido = [
      "'use server'",
      importacionNext,
      'try { redirect("/") } catch {}',
      'try { redirect("/"); /* sin cierre',
    ].join('\n')
    expect(analizarCatch('acciones.ts', contenido)).toEqual([{ linea: 3, relanza: false }])
  })

  test('reconoce la directiva de módulo tras comentarios y otras directivas', () => {
    const contenido = `/* acciones */
'use strict'
'use server'
${importacionNext}
export async function guardar() {
  try { redirect('/') } catch {}
}`
    expect(analizarCatch('acciones.ts', contenido)).toEqual([{ linea: 6, relanza: false }])
  })

  test('distingue las importaciones de Next de funciones con el mismo nombre', () => {
    const contenido = `'use server'
import { redirect } from 'otra-biblioteca'
import { redirect as navegar, unstable_rethrow } from 'next/navigation'
export async function guardar(navegar: (url: string) => void) {
  try { redirect('/') } catch {}
  try { navegar('/') } catch {}
}
export async function publicar() {
  try { navegar('/') } catch (e) {
    unstable_rethrow(e)
    function unstable_rethrow(error: unknown) { console.error(error) }
  }
}`
    expect(analizarCatch('acciones.ts', contenido)).toEqual([{ linea: 9, relanza: false }])
  })

  test('revisa las acciones inline en TSX y los prólogos de sus funciones', () => {
    const contenido = `
import { redirect as navegar, unstable_rethrow as relanzar } from 'next/navigation'
import * as next from 'next/navigation'
export default function Page() {
  try { next.notFound() } catch {}
  async function guardar() {
    /* guardar */
    'use server'
    try { navegar('/') } catch (e: unknown) { relanzar(e) }
  }
  return <form action={async () => {
    'use strict'
    'use server'
    try { next['permanentRedirect']('/') }
    catch {}
  }} />
}`
    expect(analizarCatch('page.tsx', contenido)).toEqual([
      { linea: 9, relanza: true },
      { linea: 15, relanza: false },
    ])
  })

  test('una cadena use server fuera de un prólogo de función no activa la guarda', () => {
    const contenido = `${importacionNext}
export function Page() {
  if (mostrar) {
    'use server'
    try { redirect('/') } catch {}
  }
  function cargar() {
    preparar()
    'use server'
    try { redirect('/') } catch {}
  }
}`
    expect(analizarCatch('page.tsx', contenido)).toEqual([])
  })

  test('los callbacks y funciones anidadas solo afectan a sus propios try', () => {
    const contenido = `'use server'
${importacionNext}
export async function guardar() {
  try {
    function navegar() { redirect('/') }
    setTimeout(() => redirect('/'), 10)
    setTimeout(() => {
      try { redirect('/') } catch {}
    }, 10)
  } catch {}
}`
    expect(analizarCatch('acciones.ts', contenido)).toEqual([{ linea: 8, relanza: false }])
  })

  test('sgc/_acciones: todo catch empieza con unstable_rethrow', () => {
    const fallos: string[] = []
    let total = 0
    for (const archivo of archivosTs(ACCIONES_SGC)) {
      for (const { linea, relanza } of analizarCatch(archivo, readFileSync(archivo, 'utf8'), true)) {
        total++
        if (!relanza) fallos.push(`${relative(RAIZ, archivo)}:${linea}`)
      }
    }
    expect(total).toBeGreaterThan(30)
    expect(fallos).toEqual([])
  })

  test('resto de server actions: un try que redirige relanza en su catch', () => {
    const fallos: string[] = []
    for (const archivo of archivosTs(RAIZ)) {
      for (const { linea, relanza } of analizarCatch(archivo, readFileSync(archivo, 'utf8'))) {
        if (!relanza) fallos.push(`${relative(RAIZ, archivo)}:${linea}`)
      }
    }
    expect(fallos).toEqual([])
  })
})
