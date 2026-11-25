import { ESLint } from 'eslint'
import { expect, test } from 'vitest'

const eslint = new ESLint()

test('lint prohíbe importar valores de src/server desde módulos cliente', async () => {
  const [result] = await eslint.lintText(`
    'use client'
    import { RONDA as ALIAS } from '@/server/rondas'
    import { RONDA as RELATIVE } from '../server/rondas'
    import type { Ronda } from '@/server/rondas'
    import type { EnvioPT } from '../server/rondas'
    export const fixture = [ALIAS, RELATIVE] as unknown as [Ronda, EnvioPT]
    export const lazy = () => import('../server/rondas')
  `, { filePath: 'src/app/fixture.ts' })

  expect(result.messages).toMatchObject([
    { ruleId: 'calaire/no-server-values-in-client', severity: 2, line: 3 },
    { ruleId: 'calaire/no-server-values-in-client', severity: 2, line: 4 },
    { ruleId: 'calaire/no-server-values-in-client', severity: 2, line: 8 },
  ])
})

test('lint protege src/lib sin exigir una directiva de cliente', async () => {
  const [result] = await eslint.lintText(`
    import { RONDA } from '@/server/rondas'
    import type { Ronda } from '../../server/rondas'
    export { getRonda } from '../../server/rondas'
    export type { EnvioPT } from '@/server/rondas'
    export const fixture = RONDA as unknown as Ronda
    export const lazy = () => import('../../server/rondas')
  `, { filePath: 'src/lib/rondas/fixture.ts' })

  expect(result.messages).toMatchObject([
    { ruleId: 'calaire/no-server-values-in-client', severity: 2, line: 2 },
    { ruleId: 'calaire/no-server-values-in-client', severity: 2, line: 4 },
    { ruleId: 'calaire/no-server-values-in-client', severity: 2, line: 7 },
  ])
})
