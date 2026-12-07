import { expect, test } from 'vitest'
import config from '../vitest.config.ts'

test('la suite y sus hooks tienen 30 segundos para ejecutarse en paralelo', () => {
  expect(config.test).toMatchObject({ testTimeout: 30_000, hookTimeout: 30_000 })
})
