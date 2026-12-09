// @vitest-environment edge-runtime

import { convexTest } from 'convex-test'
import { expect, test } from 'vitest'
import { api } from './_generated/api'
import schema from './schema'

const modules = import.meta.glob('./**/*.ts')
delete modules['./pt-app-level.test.ts']

type ConEtiqueta = { ptAppLevel?: string }

const admin = { subject: 'admin-user', email: 'admin@example.com', role: 'admin' }
const participanteUser = { subject: 'user_participante', email: 'p1@example.com' }

async function setup() {
  const t = convexTest(schema, modules)
  const ids = await t.run(async (ctx) => {
    const now = Date.now()
    const rondaId = await ctx.db.insert('rondas', { codigo: 'EA-T', nombre: 'T', estado: 'activa', createdAt: now })
    const groupId = await ctx.db.insert('rondaPtSampleGroups', { rondaId, sampleGroup: 'A', sortOrder: 1, createdAt: now })
    const itemId = await ctx.db.insert('rondaPtItems', {
      rondaId, contaminante: 'O3', runCode: '2', levelLabel: '2', sortOrder: 2, createdAt: now,
    })
    const refId = await ctx.db.insert('rondaParticipantes', {
      rondaId, workosUserId: 'pendiente:ref', email: 'referencia (pendiente)',
      participantProfile: 'member_special', participantCode: 'REF001', replicateCode: 1, invitadoAt: now,
    })
    const partId = await ctx.db.insert('rondaParticipantes', {
      rondaId, workosUserId: participanteUser.subject, email: participanteUser.email,
      participantProfile: 'member', participantCode: 'P00001', replicateCode: 2, invitadoAt: now,
    })
    for (const rondaParticipanteId of [refId, partId]) {
      await ctx.db.insert('enviosPt', {
        rondaId, rondaParticipanteId, ptItemId: itemId, sampleGroupId: groupId,
        d1: 180, d2: 181, d3: 182, meanValue: 181, sdValue: 1, draftSavedAt: now, updatedAt: now, finalSubmittedAt: now,
      })
    }
    return { rondaId, itemId }
  })
  return { t, staff: t.withIdentity(admin), participante: t.withIdentity(participanteUser), ...ids }
}

test('sin etiqueta pt_app la exportación usa el nivel visible', async () => {
  const { staff, rondaId } = await setup()
  const rows = await staff.query(api.pt.index.listEnviosPTRound, { rondaId })
  expect(rows.map((r) => r.level)).toEqual(['2', '2'])
})

test('la exportación usa la etiqueta pt_app y el participante sigue viendo el nivel', async () => {
  const { staff, participante, rondaId, itemId } = await setup()
  await staff.mutation(api.pt.index.updatePTItem, {
    rondaId, itemId, runCode: '2', levelLabel: '2', ptAppLevel: ' 180-nmol/mol ',
  })

  const rows = await staff.query(api.pt.index.listEnviosPTRound, { rondaId })
  expect(rows.map((r) => r.level)).toEqual(['180-nmol/mol', '180-nmol/mol'])

  const adminItems = await staff.query(api.pt.index.listPTItems, { rondaId })
  expect((adminItems[0] as ConEtiqueta).ptAppLevel).toBe('180-nmol/mol')

  const items = await participante.query(api.pt.index.listPTItems, { rondaId })
  expect(items[0].levelLabel).toBe('2')
  expect(items[0]).not.toHaveProperty('ptAppLevel')
})

test('omitir ptAppLevel no la borra; enviarla vacía la quita', async () => {
  const { staff, rondaId, itemId } = await setup()
  await staff.mutation(api.pt.index.updatePTItem, { rondaId, itemId, runCode: '2', levelLabel: '2', ptAppLevel: '180-nmol/mol' })
  await staff.mutation(api.pt.index.updatePTItem, { rondaId, itemId, runCode: '2', levelLabel: '2' })
  expect(((await staff.query(api.pt.index.listPTItems, { rondaId }))[0] as ConEtiqueta).ptAppLevel).toBe('180-nmol/mol')

  await staff.mutation(api.pt.index.updatePTItem, { rondaId, itemId, runCode: '2', levelLabel: '2', ptAppLevel: '' })
  expect((await staff.query(api.pt.index.listPTItems, { rondaId }))[0]).not.toHaveProperty('ptAppLevel')
  const rows = await staff.query(api.pt.index.listEnviosPTRound, { rondaId })
  expect(rows[0].level).toBe('2')
})

test('el participante no puede fijar la etiqueta pt_app', async () => {
  const { participante, rondaId, itemId } = await setup()
  await expect(
    participante.mutation(api.pt.index.updatePTItem, { rondaId, itemId, runCode: '2', levelLabel: '2', ptAppLevel: 'x' })
  ).rejects.toThrow()
})
