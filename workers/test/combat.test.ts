import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { expect, test } from 'vitest'
import { register, router } from '../src/combat'
import { calculateBuild, compareBuilds, reconcileDefences } from '../src/combat/service'
import { type Calculator, upstream } from '../src/engine'

// Original fixture. The skill, support and item names are invented.
const build = (nodes: string, support: string) => `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1">
		<PlayerStat stat="Life" value="1500"/>
		<PlayerStat stat="FireResist" value="70"/>
		<PlayerStat stat="TotalDPS" value="900"/>
	</Build>
	<Tree activeSpec="1"><Spec title="Main" treeVersion="1_0" classId="2" ascendClassId="0" nodes="${nodes}"/></Tree>
	<Skills activeSkillSet="1">
		<SkillSet id="1">
			<Skill slot="Weapon 1" enabled="true" mainActiveSkill="1">
				<Gem nameSpec="Test Arrow" level="20" quality="0" enabled="true"/>
				<Gem nameSpec="${support}" level="1" quality="0" enabled="true"/>
			</Skill>
		</SkillSet>
	</Skills>
	<Items activeItemSet="1"><ItemSet id="1"/></Items>
	<Config/>
</PathOfBuilding2>`
const baseline = build('100,200', 'Test Support')
const candidate = build('100,200,300', 'Other Support')

const engine: Calculator = async jobs =>
	jobs.map(input => ({
		stats: {
			TotalDPS: input.xml.includes('Other Support') ? 1200 : 1000,
			CombinedDPS: 1500,
			FullDPS: 2000,
			Life: 1500 + Number(input.configuration?.bonus ?? 0),
			FireResist: 75
		},
		skill: 'Test Arrow',
		weaponSet: input.weaponSet ?? 1,
		version: { upstream, game: '1.0', revision: 'local', fixes: [] },
		assumptions: ['Enemy is a boss'],
		unsupported: []
	}))
async function connect() {
	const server = new McpServer({ name: 'combat-test', version: '1.0.0' })
	register(server)
	const client = new Client({ name: 'combat-test', version: '1.0.0' })
	const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
	await Promise.all([server.connect(serverSide), client.connect(clientSide)])
	return async (name: string, args: Record<string, unknown>) => {
		const result = await client.callTool({ name, arguments: args })
		return { error: result.isError, data: result.structuredContent as Record<string, any> }
	}
}

test('get_formula lists formulas and evaluates them with PoB2 source lines', async () => {
	const call = await connect()
	const list = await call('get_formula', {})
	expect(list.data.formulas.map((entry: { id: string }) => entry.id)).toEqual(
		expect.arrayContaining([
			'armour',
			'critical_hit_effect',
			'ignite',
			'poison',
			'bleed',
			'hit_chance',
			'stun',
			'maximum_hit'
		])
	)

	const armour = await call('get_formula', { formula: 'armour', inputs: { armour: 1000, damage: 100 } })
	expect(armour.data.outputs).toEqual({ reduction_percent: 50, damage_taken: 50 })
	expect(armour.data.sources[0].url).toMatch(
		/fe64d19f40608af7595d4a737441c7651aa33e2f\/src\/Modules\/CalcDefence\.lua#L56-L65$/
	)

	// 1618 raw damage meets 38% armour reduction and leaves exactly the 1000 pool.
	const maxHit = await call('get_formula', {
		formula: 'maximum_hit',
		inputs: { pool: 1000, armour: 10000, resistance: 0 }
	})
	expect(maxHit.data.outputs.maximum_hit).toBe(1618)
	const ignite = await call('get_formula', { formula: 'ignite', inputs: { hit_damage: 1000 } })
	expect(ignite.data.outputs).toEqual({ damage_per_second: 200, duration_seconds: 4, total_damage: 800 })

	expect((await call('get_formula', { formula: 'armour', inputs: { evasion: 1 } })).error).toBe(true)
})

test('local calculation separates saved stats and remote MCP accepts only labeled snapshots while offline', async () => {
	const result = await calculateBuild({ build: baseline, weapon_set: 3, clean: false }, engine)
	expect(result).toMatchObject({
		source: 'calculated',
		weapon_set: 3,
		dps: { selected_hit: 1000, full: 2000 },
		saved: { dps: { selected_hit: 900 }, defence: { FireResist: 70 } }
	})
	const call = await connect()
	const snapshot = await call('pob_get_calcs', { snapshot: { ...result, weaponSet: 3 } })
	expect(snapshot.data).toMatchObject({ source: 'user-provided snapshot', stats: { Life: 1500 } })
	expect((await call('calculate_character_dps', { build: baseline })).error).toBe(true)
})

test('comparisons and defensive reconciliation work with the engine and fall back to saved values without it', async () => {
	const compared = await compareBuilds({ build: baseline, candidate, clean: false }, engine)
	expect(compared.engine_error).toBeNull()
	expect(compared.calculated?.rows).toContainEqual({
		stat: 'TotalDPS',
		baseline: 1000,
		candidate: 1200,
		difference: 200,
		percent: 20
	})
	expect(compared.changes.nodes_added).toEqual(['300'])
	expect(compared.changes.skills).toHaveLength(1)

	const configOnly = await compareBuilds(
		{
			build: baseline,
			configuration: { bonus: 0 },
			candidate_configuration: { bonus: 300 },
			clean: false
		},
		engine
	)
	expect(configOnly.calculated?.rows.find(row => row.stat === 'Life')?.difference).toBe(300)

	const reconciled = await reconcileDefences(
		{
			build: baseline,
			clean: false,
			observed: { Life: 1500, FireResist: 74, Evasion: 10 },
			tolerances: { FireResist: 1 }
		},
		engine
	)
	expect(reconciled).toMatchObject({ basis: 'calculated', matches: 2, mismatches: 0, unknown: 1 })

	const offline = router.createCaller({ env: {} } as Parameters<typeof router.createCaller>[0])
	const saved = await offline.reconcile({ build: baseline, clean: false, observed: { FireResist: 75 } })
	expect(saved).toMatchObject({ basis: 'saved', mismatches: 1, rows: [{ stat: 'FireResist', expected: 70 }] })
	expect(saved.engine_error).toMatch(/\/combat/)
	const offlineCompare = await offline.compare({ build: baseline, candidate, clean: false })
	expect(offlineCompare.calculated).toBeNull()
	expect(offlineCompare.saved).toContainEqual({
		stat: 'Life',
		baseline: 1500,
		candidate: 1500,
		difference: 0,
		percent: 0
	})
})
