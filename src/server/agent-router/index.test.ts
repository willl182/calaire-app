import { readFileSync } from 'node:fs'
import { getFunctionName } from 'convex/server'
import { describe, expect, test, vi } from 'vitest'

const llamadas = vi.hoisted(() => [] as string[])
vi.mock('@/env', () => ({ env: { NEXT_PUBLIC_CONVEX_URL: 'https://convex.test' }, requireEnv: (_n: string, v: string) => v }))
vi.mock('convex/browser', () => ({
  ConvexHttpClient: class {
    query = vi.fn(async (ref: never) => { llamadas.push(getFunctionName(ref)); return [] })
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
