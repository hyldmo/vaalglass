// biome-ignore-all lint/suspicious/noMisplacedAssertion: Test helpers assert the results they receive.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { TRPCError } from '@trpc/server'
import { expect, test, vi } from 'vitest'
import type { Bindings } from '../src/auth'
import { register, router } from '../src/catalog'
import fixture from '../src/catalog/fixture.json'
import { t } from '../src/trpc'

const root = resolve(import.meta.dirname, '../..')
const bundled = fixture.snapshot.revision

async function connect(env: Partial<Bindings>) {
	const mcp = new McpServer({ name: 'catalog-test', version: '1.0.0' })
	register(mcp, env as Bindings)
	const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
	const client = new Client({ name: 'catalog-test', version: '1.0.0' })
	await Promise.all([mcp.connect(serverSide), client.connect(clientSide)])
	return {
		client,
		async call(name: string, args: Record<string, unknown>) {
			const result = await client.callTool({ name, arguments: args })
			assert.equal(result.isError, undefined, JSON.stringify(result.content))
			return result.structuredContent as Record<string, any>
		}
	}
}

test('MCP resolves gem, effect, base and modifier records from the bundled catalog', async () => {
	const { client, call } = await connect({})
	const { tools } = await client.listTools()
	assert.deepEqual(tools.map(({ name }) => name).sort(), [
		'explain_mechanic',
		'find_stat_sources',
		'get_available_mods',
		'get_catalog_entry',
		'get_mod_tiers',
		'inspect_base_item',
		'inspect_keystone',
		'inspect_mod',
		'inspect_passive_node',
		'inspect_spell_gem',
		'inspect_support_gem',
		'inspect_unique',
		'list_all_base_items',
		'list_all_keystones',
		'list_all_mods',
		'list_all_notables',
		'list_all_spells',
		'list_all_supports',
		'list_all_uniques',
		'search_catalog',
		'search_items',
		'search_mods_by_stat'
	])

	const effects = await call('search_catalog', { kinds: ['effect'], query: 'Ignite' })
	const effect = await call('get_catalog_entry', { id: effects.results[0].id })
	assert.equal(effect.entry.kind, 'effect')
	const spell = await call('inspect_spell_gem', { name: 'ember bolt', level: 7 })
	assert.equal(spell.catalog.revision, bundled)
	assert.equal(spell.catalog.coverage.spell, 'partial')
	assert.equal(spell.level.level, 5)
	assert.deepEqual(
		spell.effects.map(({ name }: { name: string }) => name),
		['Ignite']
	)
	const supportNames = spell.supports.map(({ name }: { name: string }) => name)
	assert.ok(supportNames.includes('Volatile Fuel') && !supportNames.includes('Deep Chill'))
	assert.deepEqual(
		spell.uniques.map(({ name }: { name: string }) => name),
		['Emberwake']
	)

	const support = await call('inspect_support_gem', { name: 'Volatile Fuel' })
	assert.deepEqual(support.conflicts.map(({ name }: { name: string }) => name).sort(), ['Ashen Heritage', 'Overheat'])

	const mods = await call('get_available_mods', { base: 'Ashwood Wand', item_level: 10 })
	const prefixes = mods.prefix.map(({ id }: { id: string }) => id)
	assert.ok(prefixes.includes('FireDamagePercent1'))
	assert.ok(!prefixes.includes('FireDamagePercent2'), 'Item level must gate higher tiers.')
	assert.ok(!prefixes.includes('IncreasedLife1'), 'An earlier zero weight for wand must win over later tags.')
	assert.equal(mods.suffix.reduce((sum: number, mod: { chance: number }) => sum + mod.chance, 0).toFixed(2), '1.00')
	const tiers = await call('get_mod_tiers', { mod: 'Smouldering' })
	assert.deepEqual(
		tiers.tiers.map(({ id, tier }: { id: string; tier: number }) => [tier, id]),
		[
			[1, 'FireDamagePercent3'],
			[2, 'FireDamagePercent2'],
			[3, 'FireDamagePercent1']
		]
	)

	const mechanic = await call('explain_mechanic', { mechanic: 'ignite' })
	assert.equal(mechanic.match.name, 'Ignite')
	assert.equal(mechanic.verified, false)
	assert.ok(mechanic.sources.some(({ name }: { name: string }) => name === 'Kindled Mind'))
	const stat = await call('find_stat_sources', { stat: 'fire_damage_+%' })
	assert.deepEqual(
		[
			...new Set(
				stat.sources
					.filter(({ match }: { match: string }) => match === 'exact')
					.map(({ kind }: { kind: string }) => kind)
			)
		].sort(),
		['mod', 'node', 'notable', 'unique']
	)
	assert.ok(stat.related.includes('base_fire_damage_resistance_%'))

	const missing = await client.callTool({ name: 'inspect_unique', arguments: { name: 'Emberwak' } })
	assert.equal(missing.isError, true)
	assert.match(JSON.stringify(missing.content), /Close matches: Emberwake/)
	const gap = await client.callTool({ name: 'inspect_unique', arguments: { name: 'Emberwake', revision: 'old-1' } })
	assert.equal(gap.isError, true)
	assert.match(JSON.stringify(gap.content), /Catalog revision old-1 is not available/)

	const { resources } = await client.listResources()
	assert.deepEqual(resources.map(({ uri }) => uri).sort(), [
		'poe2://game-data/items',
		'poe2://game-data/passives',
		'poe2://game-data/skills'
	])
	const skills = await client.readResource({ uri: 'poe2://game-data/skills' })
	assert.match(JSON.stringify(skills.contents), /Ember Bolt/)
	await client.close()
})

test('tRPC pins catalog releases from R2 and reports missing revisions', async () => {
	const objects = new Map<string, unknown>()
	const bucket = {
		async get(key: string) {
			return objects.has(key) ? { json: async () => structuredClone(objects.get(key)) } : null
		}
	}
	const next = structuredClone(fixture)
	next.snapshot.revision = 'next-1'
	for (const entry of next.entries) if (entry.name === 'Ember Bolt') entry.name = 'Ember Bolt II'
	objects.set('releases/next-1/catalog.json', next)
	const release = (revision: string, engine: string) => ({
		revision,
		engine: engine.repeat(40),
		game: '0.4.0',
		tree: '0.4',
		patchRevision: 'test',
		fixes: [],
		published: '2026-12-13'
	})
	objects.set('active.json', release('next-1', '1'))

	const env = { CATALOG: bucket } as unknown as Bindings
	const caller = t.createCallerFactory(router)({ env } as never)
	const active = await caller.search({ query: 'ember bolt', kinds: ['spell'] })
	assert.equal(active.catalog.revision, 'next-1')
	assert.equal(active.results[0].name, 'Ember Bolt II')

	objects.set('active.json', release(bundled, '0'))
	const pinned = await caller.get({ id: 'Metadata/Items/Gems/SkillGemEmberBolt', revision: 'next-1' })
	assert.equal(pinned.entry.name, 'Ember Bolt II')
	assert.equal((await caller.get({ id: 'Ember Bolt' })).catalog.revision, bundled)

	const freshness = await caller.freshness()
	assert.equal(freshness.active?.engine, '0'.repeat(40))
	assert.equal(freshness.coverage.unique, 'partial')
	assert.ok(freshness.gaps.some(gap => gap.includes('unique/emberwake')))
	const tree = await caller.tree({ revision: 'next-1' })
	const socket = tree.nodes.find(node => node.type === 'socket')
	assert.deepEqual(socket?.neighbors, ['102', '107', '109'])

	await expect(caller.get({ id: 'Ember Bolt', revision: 'missing-1' })).rejects.toSatisfy(
		error => error instanceof TRPCError && error.code === 'NOT_FOUND'
	)
	await expect(caller.explain({ topic: 'nothing like this' })).rejects.toSatisfy(
		error => error instanceof TRPCError && error.code === 'NOT_FOUND'
	)
})

test('tRPC serves inventory art by name for bases, uniques and gems', async () => {
	const item = (name: string, path: string, extra = {}) => ({
		name,
		inventory_width: 2,
		inventory_height: 3,
		visual_identity: { dds_file: `${path}.dds` },
		...extra
	})
	const released = (item_class: string) => ({ item_class, release_state: 'released' })
	vi.stubGlobal('fetch', async (url: string) =>
		Response.json(
			url.endsWith('/uniques.json')
				? {
						1: item('The Leviathan', 'Art/2DItems/Armours/BodyArmours/Uniques/TheLeviathan'),
						2: item('Hollow Vigil', 'Art/2DItems/Armours/BodyArmours/Uniques/Other'),
						3: item('Bad Path', 'https://example.com/x')
					}
				: {
						a: item(
							'Death Mail',
							'Art/2DItems/Armours/BodyArmours/Basetypes/BodyStrDex06',
							released('Body Armour')
						),
						b: item('Perforate', 'Art/2DItems/Gems/New/DuelistPerforateGem', released('Active Skill Gem')),
						c: item('Ashwood Wand', 'Art/2DItems/Other', released('Wand')),
						d: item('Test Mail', 'Art/2DItems/Unreleased', { item_class: 'Body Armour' })
					}
		)
	)
	const caller = t.createCallerFactory(router)({ env: {} } as never)
	const art = await caller.art().finally(() => vi.unstubAllGlobals())
	assert.deepEqual(art.unique['The Leviathan'], ['Art/2DItems/Armours/BodyArmours/Uniques/TheLeviathan', 2, 3])
	assert.equal(art.unique['Bad Path'], undefined)
	assert.equal(art.catalog.revision, bundled)
	assert.deepEqual(art.base['Ashwood Wand'], ['Art/2DItems/Weapons/OneHandWeapons/Wands/FixtureWand1', 1, 3])
	assert.deepEqual(art.unique['Hollow Vigil'], ['Art/2DItems/Armours/BodyArmours/Uniques/Hollow Vigil', 2, 3])
	assert.deepEqual(art.gem['Volatile Fuel'], ['Art/2DItems/Gems/Fixture/Support/VolatileFuel', 1, 1])
	assert.deepEqual(art.base['Death Mail'], ['Art/2DItems/Armours/BodyArmours/Basetypes/BodyStrDex06', 2, 3])
	assert.deepEqual(art.gem.Perforate, ['Art/2DItems/Gems/New/DuelistPerforateGem', 2, 3])
	assert.equal(art.base['Test Mail'], undefined)
})

// The bundled fixture has a sample line for each stat matching rule of catalog/import.ts.
const caller = () => t.createCallerFactory(router)({ env: {} } as never)
const statsOf = async (name: string) => (await caller().get({ id: name })).entry.stats

test('a tree line that several stats share takes the one that the game gives the node', async () => {
	// "+10 to Strength" is base_strength on passives and additional_strength on items.
	assert.deepEqual(await statsOf('Bulwark Doctrine'), ['base_armour', 'stun_threshold_+%', 'base_strength'])
})

test('the class version of a node takes the shared stat that other passives have', async () => {
	const { entry } = await caller().get({ id: '205' })
	assert.deepEqual(entry.fields.overrides, {
		Warrior: { name: 'Strength', text: '+5 to Strength', stats: ['base_strength'] }
	})
})

test('a tree line never takes an item-only local_ stat', async () => {
	assert.deepEqual(await statsOf('Battle Rhythm'), ['attack_speed_+%', 'movement_speed_+%', 'physical_damage_+%'])
})

test("a unique line that several stats share takes the ones of the item's own modifiers", async () => {
	assert.deepEqual(await statsOf('Emberwake'), ['fire_damage_+%', 'local_physical_damage_+%', 'chance_to_ignite_%'])
})

test('a plus in front of a number names another stat than the number alone', async () => {
	const stats = await statsOf("Wayfarer's Stride")
	assert.ok(stats.includes('local_additional_charm_slots') && !stats.includes('local_charm_slots'))
})

test('a unique line matches with PoB tags such as {desecrated} in front', async () => {
	assert.ok((await statsOf('Hollow Vigil')).includes('cast_speed_+%'))
})

test('a unique line matches with a sign in front of a range, as in +(10-15)', async () => {
	assert.ok((await statsOf("Wayfarer's Stride")).includes('additional_strength'))
})

test('a unique modifier that PoB wraps over several lines gets one stat ID, also when a line fits another stat', async () => {
	assert.deepEqual((await statsOf('Cinder Loop')).slice(-2), [
		'recover_life_on_ignite_once_per_second',
		'alternating_fire_and_cold_damage_+%'
	])
})

test('a line that several stats share stays a gap unless the game gives the item one of them', async () => {
	const { gaps } = await caller().freshness()
	assert.ok(gaps.includes('unique unique/cinder-loop: several stat IDs fit "+(50-80) to Accuracy Rating"'))
	assert.ok((await statsOf("Wayfarer's Stride")).includes('additional_all_attributes'))
})

test('PoB item properties such as the level requirement are no stat gaps', async () => {
	const { gaps } = await caller().freshness()
	assert.ok(!gaps.some(gap => /Requires Level|Has Alt Variant/.test(gap)))
	assert.match((await caller().get({ id: 'Hollow Vigil' })).entry.text, /^Requires Level 40$/m)
})

test('the importer rebuilds the bundled release, applies corrections and rejects broken sources', async () => {
	const scratch = await mkdtemp(join(tmpdir(), 'vaalglass-catalog-'))
	const importer = (...args: string[]) =>
		spawnSync(process.execPath, ['--experimental-transform-types', 'catalog/import.ts', ...args], {
			cwd: root,
			encoding: 'utf8'
		})
	const source = join(root, 'catalog/fixtures/source')
	try {
		const rebuilt = join(scratch, 'rebuilt.json')
		assert.equal(importer(source, rebuilt).status, 0)
		assert.deepEqual(JSON.parse(await readFile(rebuilt, 'utf8')), fixture, 'Regenerate the bundled fixture.')

		const overrides = join(scratch, 'overrides.json')
		await writeFile(
			overrides,
			JSON.stringify([
				{ kind: 'spell', id: 'Metadata/Items/Gems/SkillGemEmberBolt', changes: { 'fields.castTime': 0.75 } },
				{ kind: 'skill', id: 'EngineOnlySkill', changes: { 'statSets.1.value': 1 } }
			])
		)
		const corrected = join(scratch, 'corrected.json')
		assert.equal(importer(source, corrected, '--overrides', overrides).status, 0)
		const release = JSON.parse(await readFile(corrected, 'utf8'))
		const bolt = release.entries.find((entry: { name: string }) => entry.name === 'Ember Bolt')
		assert.equal(bolt.fields.castTime, 0.75)
		assert.deepEqual(release.snapshot.overrides, [{ kind: 'spell', id: bolt.id }])

		const reviewed = join(scratch, 'reviewed')
		await cp(source, reviewed, { recursive: true })
		const manifest = JSON.parse(await readFile(join(reviewed, 'manifest.json'), 'utf8'))
		for (const kind in manifest.coverage) manifest.coverage[kind] = 'complete'
		await writeFile(join(reviewed, 'manifest.json'), JSON.stringify(manifest))
		assert.equal(importer(reviewed, join(scratch, 'reviewed.json')).status, 0)
		const { coverage } = JSON.parse(await readFile(join(scratch, 'reviewed.json'), 'utf8')).snapshot
		assert.equal(coverage.keystone, 'complete')
		assert.equal(coverage.unique, 'partial', 'A line without a stat ID keeps its kind partial.')

		const broken = join(scratch, 'broken')
		await cp(source, broken, { recursive: true })
		const tree = JSON.parse(await readFile(join(broken, 'tree.json'), 'utf8'))
		tree.nodes['101'].out.push('999')
		await writeFile(join(broken, 'tree.json'), JSON.stringify(tree))
		const rejected = importer(broken, join(scratch, 'broken.json'))
		assert.equal(rejected.status, 1)
		assert.match(rejected.stderr, /references missing keystone\/notable\/node 999/)
		await expect(readFile(join(scratch, 'broken.json'))).rejects.toThrow()
	} finally {
		await rm(scratch, { recursive: true, force: true })
	}
}, 30_000)

// Agent-built local engine files, absent in CI. See .context/pob-tooling/READY.md.
const tooling = join(root, '.context/pob-tooling')
test('the PoB export takes gems, skills and uniques from the pinned engine', {
	skip: !existsSync(join(tooling, 'READY.md')),
	timeout: 300_000
}, async () => {
	const scratch = await mkdtemp(join(tmpdir(), 'vaalglass-pob-export-'))
	const out = join(scratch, 'pob')
	try {
		const exported = spawnSync(
			process.execPath,
			[
				'--experimental-transform-types',
				'workers/scripts/export-pob.ts',
				join(tooling, 'engine'),
				join(tooling, 'runtime.wasm'),
				out
			],
			{ cwd: root, encoding: 'utf8' }
		)
		assert.equal(exported.status, 0, exported.stderr)
		const read = async (file: string) => JSON.parse(await readFile(join(out, file), 'utf8'))
		const pin = JSON.parse(await readFile(join(root, 'engine/upstream.json'), 'utf8'))
		assert.equal((await read('version.json')).upstream, pin.commit)

		// These gems were missing while RePoE's export lagged the pinned release.
		const gems = Object.values<{ name: string; grantedEffectId: string }>(await read('Gems.json'))
		const skills = Object.assign(
			{},
			...(await Promise.all((await readdir(join(out, 'Skills'))).map(file => read(`Skills/${file}`))))
		)
		for (const name of ['Eviscerate', 'Engage', 'Vampirism']) {
			const gem = gems.find(gem => gem.name === name)
			assert.ok(gem && skills[gem.grantedEffectId], `${name} and its skill`)
		}
		const amulets: string[] = await read('Uniques/amulet.json')
		assert.ok(amulets.some(text => text.startsWith('Dreadroar\nBloodstone Amulet\n')))
	} finally {
		await rm(scratch, { recursive: true, force: true })
	}
})
