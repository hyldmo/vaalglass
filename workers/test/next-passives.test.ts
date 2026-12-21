// biome-ignore-all lint/suspicious/noMisplacedAssertion: Test helpers assert the results they receive.
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { test } from 'vitest'
import { z } from 'zod'
import type { Bindings } from '../src/auth'
import { type Calculator, upstream } from '../src/engine'
import { register, router } from '../src/rules'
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

// Original Witch fixture on the bundled fixture tree. Node 101 takes Strength and node 107 Dexterity.
const witch = (nodes: string) => `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build level="40" targetVersion="0_1" className="Witch" ascendClassName="Ashbinder" mainSocketGroup="1"/>
	<Tree activeSpec="1">
		<Spec title="Main" treeVersion="fixture-tree-1" classId="1" ascendancyInternalId="" nodes="${nodes}">
			<Overrides><AttributeOverride strNodes="101" dexNodes="107" intNodes=""/></Overrides>
		</Spec>
	</Tree>
	<Skills activeSkillSet="1"><SkillSet id="1"/></Skills>
	<Items activeItemSet="1"><ItemSet id="1"/></Items>
</PathOfBuilding2>`
const reference = witch('100,101,102,103,104,105,106,107,108')
// Each node adds this much DPS. The fake calculator reads the allocation it receives.
const worth: Record<string, number> = { 101: 2, 102: 2, 103: 50, 105: 5, 106: 1, 107: 1, 108: 100 }

async function connect(calculate: Calculator) {
	const mcp = new McpServer({ name: 'rules-test', version: '1.0.0' })
	register(mcp, {} as Bindings, z.string(), calculate)
	const client = new Client({ name: 'rules-test', version: '1.0.0' })
	const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
	await Promise.all([mcp.connect(serverSide), client.connect(clientSide)])
	return async (name: string, args: Record<string, unknown>) => {
		const result = await client.callTool({ name, arguments: args })
		assert.ok(!result.isError, JSON.stringify(result.content))
		return result.structuredContent as Record<string, any>
	}
}
const ids = (nodes: { id: string }[]) => nodes.map(({ id }) => id)

test('fit_passive_tree without a calculator prunes the farthest leaves and keeps attribute choices', async () => {
	const call = await connect(async () => {
		throw new Error('No Studio calculator connected.')
	})
	const fit = await call('fit_passive_tree', { build: reference, level: 6 })
	assert.deepEqual([fit.budget, fit.points, fit.fits, fit.kept], [5, { before: 8, after: 5 }, true, 6])
	assert.deepEqual(ids(fit.removed), ['106', '107', '108'])
	assert.deepEqual(fit.attributes, {
		strength: [{ id: '101', name: 'Spell Damage' }],
		dexterity: [],
		intelligence: []
	})
	assert.match(fit.method, /^Not ranked by PoB: No Studio calculator connected\./)
	assert.deepEqual([fit.build.level, fit.build.nodes], [6, ['100', '101', '102', '103', '104', '105']])
	assert.deepEqual(fit.findings, [])
})

test('fit_passive_tree with a calculator drops the paths that lose the least per point and keeps chosen nodes', async () => {
	let batches = 0
	const call = await connect(async jobs => {
		batches++
		return jobs.map(job => ({
			stats: { CombinedDPS: (job.expectedTree?.nodes ?? []).reduce((sum, id) => sum + (worth[id] ?? 0), 0) },
			skill: 'Test Bolt',
			weaponSet: 1,
			version: { upstream, game: 'fixture', revision: 'local', fixes: [] },
			assumptions: [],
			unsupported: []
		}))
	})
	const fit = await call('fit_passive_tree', { build: reference, points: 5, keep: ['105'] })
	assert.deepEqual(
		fit.removed.map((node: { id: string; loss_per_point: number }) => [node.id, node.loss_per_point]),
		[
			['107', 50.5],
			['108', 50.5],
			['103', 50]
		]
	)
	assert.equal(batches, 1)
	assert.match(fit.method, /least PoB CombinedDPS per point/)
	assert.deepEqual([fit.build.level, fit.build.treeSets[0].overrides.dexterity], [40, []])
})

test('set_tree_class drops the old start nodes and lists allocations the new class cannot reach', async () => {
	const call = await connect(async () => [])
	const changed = await call('set_tree_class', { build: witch('100,101,102,150,151'), class_name: 'Warrior' })
	assert.deepEqual(changed.removed, [
		{ id: '100', name: 'Witch' },
		{ id: '150', name: 'Ashbinder' }
	])
	assert.deepEqual(ids(changed.invalid), ['101', '102', '151'])
	assert.deepEqual(
		[changed.build.className, changed.build.ascendancy, changed.build.treeSets[0].classId, changed.build.nodes],
		['Warrior', '', '6', ['101', '102', '151']]
	)
	assert.ok(changed.findings.some((finding: { code: string }) => finding.code === 'wrong-ascendancy'))
})
