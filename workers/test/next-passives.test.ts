import assert from 'node:assert/strict'
import { test } from 'vitest'
import { router } from '../src/rules'
import { t } from '../src/trpc'

const rules = () => t.createCallerFactory(router)({ env: {} } as never)
const paths = (nearby: { id: string; cost: number; path: string[] }[]) =>
	nearby.map(({ id, cost, path }) => [id, cost, path])

test('rules.tree lists nearby notables with the legal path to allocate each one', async () => {
	const shared = await rules().tree({ class_name: 'Witch', nodes: ['101', '102', '106', '107'] })
	assert.deepEqual(paths(shared.nearby), [
		['103', 1, ['103']],
		['108', 1, ['108']],
		['110', 2, ['109', '110']],
		['105', 2, ['104', '105']]
	])
})

test('rules.tree keeps shared paths off weapon-set passives and counts those passives as allocated', async () => {
	const input = { class_name: 'Witch', nodes: ['101', '102', '106', '107'], weapon_sets: { 1: ['106', '107'] } }
	const split = await rules().tree(input)
	assert.deepEqual(paths(split.nearby), [
		['103', 1, ['103']],
		['105', 2, ['104', '105']]
	])
	const target = await rules().tree({ ...input, target: '107' })
	assert.deepEqual([target.path, target.cost], [[], 0])
})
