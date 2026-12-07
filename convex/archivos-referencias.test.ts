import { readFileSync } from 'node:fs'
import type { GenericValidator } from 'convex/values'
import { expect, test } from 'vitest'
import schema from './schema'

function referenciasArchivo(validator: GenericValidator, ruta: string): string[] {
  switch (validator.kind) {
    case 'id':
      return validator.tableName === 'archivos' ? [ruta] : []
    case 'object':
      return Object.entries<GenericValidator>(validator.fields)
        .flatMap(([campo, subcampo]) => referenciasArchivo(subcampo, `${ruta}.${campo}`))
    case 'union':
      return validator.members.flatMap((miembro: GenericValidator) => referenciasArchivo(miembro, ruta))
    case 'array':
      return referenciasArchivo(validator.element, `${ruta}[]`)
    case 'record':
      return referenciasArchivo(validator.value, `${ruta}{}`)
    default:
      return []
  }
}

test('la limpieza consulta con índice cada referencia de dominio a archivos que declara el esquema', () => {
  const declaradas = Object.entries(schema.tables).flatMap(([tabla, def]) => referenciasArchivo(def.validator, tabla))
  const fuente = readFileSync(new URL('./archivos/limpieza.ts', import.meta.url), 'utf8')
  const busqueda = fuente.slice(fuente.indexOf('async function buscarReferenciasDominio'), fuente.indexOf('duenosUnicos: Array.from'))
  const indice = /\.query\('([^']+)'\)\s*\.withIndex\('([^']+)',\s*\(q\)\s*=>\s*q\.eq\('([^']+)',\s*archivoId\)\)/g
  const consultadas = [...busqueda.matchAll(indice)].map(([, tabla, , campo]) => `${tabla}.${campo}`)
  expect([...new Set(consultadas)].sort()).toEqual([...new Set(declaradas)].sort())
})
