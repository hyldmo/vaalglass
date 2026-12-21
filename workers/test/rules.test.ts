// biome-ignore-all lint/suspicious/noMisplacedAssertion: Assertions run inside the test bodies.
import assert from 'node:assert/strict'
import { expect, test } from 'vitest'
import type { Entry } from '../src/catalog'
import { router } from '../src/rules'
import { analyzeTree, nodesInRadius, passiveGraph } from '../src/rules/graph'
import { parseObservations, searchObservations } from '../src/rules/jewels'
import { checkBuild, checkMods, checkSupports } from '../src/rules/validate'
import { t } from '../src/trpc'

// Original fixture data. The names and numbers are invented for these checks.
const entry = (
	id: string,
	kind: Entry['kind'],
	name: string,
	fields: Record<string, unknown> = {},
	tags: string[] = []
) => ({ id, kind, name, text: '', tags, stats: [], source: 'rules fixture', fields }) satisfies Entry
const entries: Entry[] = [
	entry('skill.bolt', 'spell', 'Test Bolt', {}, ['spell', 'projectile', 'lightning']),
	entry('support.melee', 'support', 'Melee Only', { requires: ['melee'], excludes: [], family: 'melee' }),
	entry('support.noproj', 'support', 'No Projectiles', { requires: [], excludes: ['projectile'], family: 'np' }),
	entry('support.pierce1', 'support', 'Pierce I', { requires: ['projectile'], excludes: [], family: 'pierce' }),
	entry('support.pierce2', 'support', 'Pierce II', { requires: ['projectile'], excludes: [], family: 'pierce' }),
	entry('base.ring', 'base', 'Test Ring', { prefixes: 3, suffixes: 3 }, ['ring', 'jewellery']),
	entry('mod.life', 'mod', 'Life', { group: 'Life', level: 1, generation: 'prefix', weights: { ring: 1000 } }),
	entry('mod.life2', 'mod', 'More Life', { group: 'Life', level: 40, generation: 'prefix', weights: { default: 9 } }),
	entry('mod.edge', 'mod', 'Edge', {
		group: 'Edge',
		level: 1,
		generation: 'suffix',
		weights: { ring: 0, default: 5 }
	}),
	entry('n.start', 'node', 'Ranger start', { x: 0, y: 0, neighbors: ['n.a', 'n.c'], type: 'start', class: 'Ranger' }),
	entry('n.a', 'node', 'A', { x: 100, y: 0, neighbors: ['n.socket'] }),
	entry('n.socket', 'node', 'North socket', { x: 200, y: 0, neighbors: ['n.b'], type: 'socket', terminal: true }),
	entry('n.b', 'notable', 'B', { x: 300, y: 0 }),
	entry('n.c', 'node', 'C', { x: 0, y: 100, neighbors: ['n.d'] }),
	entry('n.d', 'notable', 'D', { x: 0, y: 200, neighbors: ['n.e'] }),
	entry('n.e', 'keystone', 'E', { x: 0, y: 300 })
]
const codes = (findings: { code: string }[]) => findings.map(({ code }) => code).sort()

test('flags incompatible, ineffective and same-family supports and leaves unknown gems unchecked', () => {
	const result = checkSupports(entries, 'Test Bolt', [
		'No Projectiles',
		'Pierce I',
		'support.pierce2',
		'Melee Only',
		'Ghost'
	])
	assert.deepEqual(codes(result.findings), [
		'incompatible-support',
		'incompatible-support',
		'incompatible-support',
		'ineffective-support'
	])
	assert.match(
		result.findings.find(f => f.message.startsWith('No Projectiles'))!.message,
		/cannot support projectile/
	)
	assert.match(
		result.findings.find(f => f.message.startsWith('Pierce II'))!.message,
		/Pierce I is from the same pierce/
	)
	assert.deepEqual(result.skipped, ['Support "Ghost" is not in this catalog.'])
	assert.equal(checkSupports(entries, 'Unknown skill', ['Pierce I']).findings.length, 0)
})

test('rejects excluded, duplicate-group and over-level modifiers by ordered spawn weight', () => {
	const result = checkMods(entries, 'Test Ring', ['Life', 'More Life', 'Edge', 'Missing'], 20)
	assert.deepEqual(codes(result.findings), ['duplicate-group', 'excluded-mod', 'item-level'])
	assert.match(result.findings.find(f => f.code === 'excluded-mod')!.message, /"ring" tag is 0/)
	assert.deepEqual(result.skipped, ['Modifier "Missing" is not in this catalog.'])
	assert.deepEqual(checkMods(entries, 'Unknown base', ['Life']).findings, [])
})

test('refuses paths through a terminal socket and finds legal paths and nearby notables', () => {
	const graph = passiveGraph(entries)
	const blocked = analyzeTree(graph, { nodes: ['n.a', 'n.socket', 'n.b'], className: 'Ranger' })
	assert.deepEqual(codes(blocked.findings), ['path-through-terminal'])
	assert.match(blocked.findings[0].message, /B connects only through North socket/)
	assert.deepEqual(blocked.disconnected, ['n.b'])

	const split = analyzeTree(graph, {
		nodes: ['n.c', 'n.d'],
		weaponSets: { 1: ['n.c'], 2: ['n.d'] },
		className: 'Ranger'
	})
	assert.deepEqual(split.disconnected, ['n.d'])
	const fresh = analyzeTree(graph, { nodes: [], className: 'Ranger', target: 'n.b' })
	assert.deepEqual(codes(fresh.findings), ['no-legal-path'])
	const legal = analyzeTree(graph, { nodes: ['n.c'], className: 'Ranger', target: 'n.e' })
	assert.deepEqual(legal.path, ['n.d', 'n.e'])
	assert.deepEqual(
		legal.nearby.map(({ id, cost }) => [id, cost]),
		[
			['n.d', 1],
			['n.e', 2]
		]
	)
	const unknown = analyzeTree(graph, { nodes: ['n.c', 'n.zz'], className: 'Witch' })
	assert.deepEqual(unknown.findings, [])
	expect(unknown.skipped.join(' ')).toMatch(/n\.zz.*Witch class start/)
})

test('Entwined Realities takes passives near an allocated keystone with no path, and no path on', () => {
	const leap =
		'Non-Keystone Passive Skills in Medium Radius of allocated Keystone Passive Skills can be allocated without being connected to your tree'
	const nodes = [
		entry('k.start', 'node', 'Ranger start', { x: 0, y: 0, neighbors: ['k.a'], type: 'start', class: 'Ranger' }),
		entry('k.a', 'node', 'A', { x: 100, y: 0, neighbors: ['k.key'] }),
		entry('k.key', 'keystone', 'Key', { x: 200, y: 0 }),
		entry('k.near', 'notable', 'Near', { x: 200, y: 900, neighbors: ['k.far'] }),
		entry('k.far', 'notable', 'Far', { x: 200, y: 2000 }),
		entry('k.asc', 'node', 'Seer start', {
			x: 9000,
			y: 0,
			neighbors: ['k.leap'],
			type: 'ascendancy-start',
			class: 'Ranger',
			ascendancy: 'Seer'
		}),
		{ ...entry('k.leap', 'notable', 'Leap', { x: 9100, y: 0, ascendancy: 'Seer' }), text: leap }
	]
	const graph = passiveGraph(nodes)
	const build = { className: 'Ranger', ascendancy: 'Seer' }
	assert.deepEqual(analyzeTree(graph, { ...build, nodes: ['k.a', 'k.key', 'k.near'] }).disconnected, ['k.near'])

	const taken = analyzeTree(graph, { ...build, nodes: ['k.a', 'k.key', 'k.leap', 'k.near'], target: 'k.near' })
	assert.deepEqual([taken.findings, taken.disconnected, taken.path], [[], [], []])
	const open = analyzeTree(graph, { ...build, nodes: ['k.a', 'k.key', 'k.leap'], target: 'k.near' })
	assert.deepEqual([open.path, open.cost], [['k.near'], 1])
	assert.deepEqual(
		open.nearby.map(({ id, cost }) => [id, cost]),
		[['k.near', 1]]
	)
	const far = analyzeTree(graph, { ...build, nodes: ['k.a', 'k.key', 'k.leap', 'k.near', 'k.far'] })
	assert.deepEqual(far.disconnected, ['k.far'])
	// A catalog radius, which the fetcher takes from PoB2, replaces the Medium radius of older catalogs.
	const wide = passiveGraph(
		nodes.map(node => (node.id === 'k.leap' ? { ...node, fields: { ...node.fields, radius: 2000 } } : node))
	)
	assert.deepEqual(
		analyzeTree(wide, { ...build, nodes: ['k.a', 'k.key', 'k.leap', 'k.near', 'k.far'] }).disconnected,
		[]
	)
})

test('reports missing saved stats as skipped checks rather than passes or failures', () => {
	const result = checkBuild(
		entries,
		{ tree: '1.0' },
		{
			className: 'Ranger',
			ascendancy: '',
			treeVersion: '0.9',
			nodes: ['n.c'],
			skills: [{ name: 'Test Bolt', supports: ['Pierce I'], enabled: true }],
			stats: { Str: 10, ReqStr: 30, FireResist: 75, ColdResist: 40 }
		}
	)
	assert.deepEqual(codes(result.findings), ['attribute-requirement', 'resistance-below-max', 'tree-version-mismatch'])
	for (const gap of ['Dexterity', 'Lightning resistance', 'Spirit', 'TotalEHP'])
		assert.ok(
			result.skipped.some(line => line.includes(gap)),
			gap
		)
})

test('measures jewel radius and flags conflicting recorded outcomes', () => {
	assert.deepEqual(
		nodesInRadius(passiveGraph(entries), 'n.socket', 150).map(({ id }) => id),
		['n.a', 'n.b']
	)
	const base = { game: '1.0', tree: '1.0', jewel: 'Undying Hate', tribute: 'T', socket: 'n.socket', node: 'n.a' }
	const { observations, rejected } = parseObservations([
		{ ...base, seed: 7, outcome: 'Outcome one', source: 'player A' },
		{ ...base, seed: '7', outcome: 'Outcome two', source: 'player B' },
		{ ...base, seed: 8, outcome: 'Outcome one', source: 'player A' },
		{ ...base, seed: 9 }
	])
	assert.equal(rejected, 1)
	const result = searchObservations(observations, { seed: 7, socket: 'n.socket' })
	assert.equal(result.total, 2)
	assert.deepEqual(result.conflicts[0].outcomes, ['Outcome one', 'Outcome two'])
	assert.equal(searchObservations(observations, { seed: 8 }).conflicts.length, 0)
})

test('serves support, modifier, path and jewel answers for the bundled catalog through tRPC', async () => {
	const rules = t.createCallerFactory(router)({ env: {} } as never)
	const gems = await rules.supports({ skill: 'Ember Bolt', supports: ['Overheat', 'Volatile Fuel', 'Swift Casting'] })
	assert.deepEqual(codes(gems.findings), ['incompatible-support', 'incompatible-support'])
	assert.equal(gems.candidates.find(gem => gem.name === 'Brutal Hand')?.fit, 'ineffective')
	const mods = await rules.mods({ base: 'Braided Cord', mods: ['AddedFireDamageAttacks1'] })
	assert.deepEqual(codes(mods.findings), ['excluded-mod'])
	const tree = await rules.tree({ nodes: ['101', '102', '106', '109', '202'], class_name: 'Witch', target: '110' })
	assert.deepEqual([tree.path, tree.disconnected, codes(tree.findings)], [['110'], ['202'], ['disconnected']])
	const example = await rules.jewel({ socket: '106' })
	assert.ok(example.nodes.some(n => n.id === '107'))
	assert.deepEqual(
		example.observations.map(o => [o.node, o.seed, o.tribute]),
		[['107', 7, 'Snow']]
	)
	const jewel = await rules.jewel({ jewel: 'missing' })
	assert.deepEqual([jewel.jewel, jewel.sockets.map(({ id }) => id)], [null, ['106']])
	assert.match(jewel.unknown.join(' '), /No Timeless jewel/)
	await assert.rejects(rules.gems({ revision: 'missing-revision' }), /not available/)
})

test('rules.tree excludes locked passives and uses the active build tree’s saved variant choices', async () => {
	const rules = t.createCallerFactory(router)({ env: {} } as never)
	const input = { nodes: ['101', '102', '151'], class_name: 'Witch', ascendancy: 'Ashbinder', target: '120' }
	const locked = await rules.tree(input)
	assert.equal(locked.path, null)
	assert.ok(!locked.nearby.some(node => node.id === '120'))
	assert.match(
		locked.findings.find(f => f.code === 'locked-target')?.message ?? '',
		/Veiled Pyre.*Pyre Oath.*Fire Damage/
	)

	const allocated = { ...input, nodes: [...input.nodes, '120'] }
	const unknown = await rules.tree(allocated)
	assert.ok(!unknown.findings.some(f => f.code === 'locked-node'))
	const wrongChoice = await rules.tree({ ...allocated, choices: { 151: '9152' } })
	assert.equal(wrongChoice.path, null)
	assert.ok(wrongChoice.findings.some(f => f.code === 'locked-node'))

	const unlocked = await rules.tree({
		target: '120',
		build: `<PathOfBuilding2>
			<Build className="Witch" ascendClassName="Ashbinder"/>
			<Tree activeSpec="2">
				<Spec nodes="101,102,151"/>
				<Spec nodes="101,102,151"><Overrides><VariantOverride nodeId="151" effectId="9151"/></Overrides></Spec>
			</Tree>
		</PathOfBuilding2>`
	})
	assert.deepEqual(unlocked.path, ['120'])
	assert.equal(unlocked.nearby.find(node => node.id === '120')?.name, 'Veiled Pyre')
})

test('rules.tree charges no point for a free passive and rejects competing choice options', async () => {
	const rules = t.createCallerFactory(router)({ env: {} } as never)
	const result = await rules.tree({
		class_name: 'Witch',
		ascendancy: 'Ashbinder',
		nodes: ['153', '154', '155'],
		target: '152'
	})
	assert.deepEqual([result.path, result.cost], [['152'], 0])
	assert.equal(result.nearby.find(node => node.id === '152')?.cost, 0)
	assert.deepEqual(result.findings.find(f => f.code === 'multiple-choices')?.evidence, ['154', '155'])
})

test('skill type expressions include minions for requirements and check exclusions against the caster', () => {
	const gems = [
		entry('a', 'spell', 'Summon', { skillTypes: [2], minionTypes: [1] }),
		entry('b', 'support', 'Both', { requireSkillTypes: [1, 2, 74], excludeSkillTypes: [1] }),
		entry('c', 'support', 'Caster', { requireSkillTypes: [1, 2, 75, 73], ignoreMinionTypes: true }),
		entry('d', 'support', 'Never', { excludeSkillTypes: [2] })
	]
	expect(checkSupports(gems, 'a', ['b', 'c', 'd']).supports.map(s => s.fit)).toEqual([
		'compatible',
		'ineffective',
		'conflict'
	])
})
