import { readFileSync } from 'node:fs'
import { ConvexError } from 'convex/values'
import { getFunctionName } from 'convex/server'
import { describe, expect, test, vi } from 'vitest'

const { llamadas, errores } = vi.hoisted(() => ({ llamadas: [] as string[], errores: [] as Error[] }))
vi.mock('@/env', () => ({ env: { NEXT_PUBLIC_CONVEX_URL: 'https://convex.test' }, requireEnv: (_n: string, v: string) => v }))
vi.mock('convex/browser', () => ({
  ConvexHttpClient: class {
    query = vi.fn(async (ref: never) => {
      llamadas.push(getFunctionName(ref))
      const error = errores.shift()
      if (error) throw error
      return []
    })
    mutation = vi.fn(async (ref: never) => { llamadas.push(getFunctionName(ref)); return null })
  },
}))

const { executeAgentRoute, ROUTES } = await import('./index')

// El módulo se movió de `convex/agent.ts` a `convex/agent/index.ts`: el nombre canónico es `agent/index:<fn>`.
describe('API de agentes: nombres de función', () => {
  test('el enrutador JSON llama a `agent/index:<fn>`', async () => {
    llamadas.length = 0
    expect((await executeAgentRoute('GET', ['rondas'], 'k'.repeat(40), null)).status).toBe(200)
    expect((await executeAgentRoute('DELETE', ['rondas', 'r1'], 'k'.repeat(40), null)).status).toBe(200)
    expect(llamadas).toEqual(['agent/index:listRondas', 'agent/index:deleteRonda'])
  })

  test('toda ruta apunta a una función exportada en convex/agent/index.ts', () => {
    const fuente = readFileSync(new URL('../../../convex/agent/index.ts', import.meta.url), 'utf8')
    const exportadas = new Set([...fuente.matchAll(/export const (\w+)\s*=/g)].map((m) => m[1]))
    expect(ROUTES.map((r) => r.convexFn).filter((fn) => !exportadas.has(fn))).toEqual([])
  })
})

test.each([
  [401, { error: 'unauthorized', message: 'Detalle de dominio.' }],
  [403, { error: 'forbidden', message: 'Detalle de dominio.' }],
  [404, { error: 'Detalle de dominio.' }],
  [409, { error: 'Detalle de dominio.' }],
  [410, { error: 'Detalle de dominio.' }],
])('el router JSON interpreta el código estructurado %i', async (codigo, data) => {
  const error = new ConvexError({ codigo, mensaje: 'Detalle de dominio.' })
  error.message = '[Request ID: abc] Server Error'
  errores.push(error)
  await expect(executeAgentRoute('GET', ['rondas'], 'k'.repeat(40), null))
    .resolves.toEqual({ status: codigo === 410 ? 400 : codigo, data })
})

test('el router JSON conserva 400 para errores sin código estructurado', async () => {
  errores.push(new Error('[Request ID: abc] Server Error'))
  await expect(executeAgentRoute('GET', ['rondas'], 'k'.repeat(40), null))
    .resolves.toEqual({ status: 400, data: { error: '[Request ID: abc] Server Error' } })
})
