// biome-ignore-all lint/suspicious/noMisplacedAssertion: Executable private-candidate acceptance test.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runBundle } from '../../src/combat/bundle'
import { run } from '../../wasm/runtime'
import { editBuild, exportText, parseBuild } from '../src/build/model'
import { compareBuilds, engineOptions } from '../src/combat/service'

const dir = process.argv[2] ?? '.context/wasm'
const read = (file: string) => readFileSync(join(dir, file))
const manifest = JSON.parse(read('active.json').toString())
const files = new Map([
	['/api/pob/active.json', 'active.json'],
	[`/api/pob/${manifest.wasm.runtime}`, 'runtime.wasm'],
	[`/api/pob/${manifest.wasm.bundle}`, 'bundle.bin']
])
globalThis.fetch = async input => {
	const file = files.get(String(input))
	assert.ok(file, 'Unexpected calculator network access')
	return new Response(read(file))
}
const imported = await parseBuild(readFileSync('engine/fixtures/three-sets.xml', 'utf8'))
const group = imported.skillSets.find(s => s.id === imported.active.skills)!.groups[0]
async function change(name: string) {
	const next = editBuild(imported.xml, [
		{
			op: 'group',
			set: imported.active.skills,
			index: 1,
			group: {
				...group,
				includeInFullDPS: true,
				gems: [group.gems[0], { name, level: 1, quality: 0, enabled: true }]
			}
		}
	])
	const build = await parseBuild((await exportText(next.xml, 'code')).content)
	assert.deepEqual(build.itemSets, imported.itemSets)
	assert.deepEqual(build.skillSets.slice(1), imported.skillSets.slice(1))
	assert.match(build.xml, /VaalglassFixture/)
	return build.xml
}
const build = await change('Controlled Destruction')
const candidate = await change('Elemental Focus')
const { calculated, engine_error } = await compareBuilds({ build, candidate, clean: true }, jobs =>
	runBundle(jobs, manifest.revision, run)
)
assert.ok(calculated, engine_error ?? 'Missing calculation')
assert.deepEqual(calculated.weapon_set, { baseline: 3, candidate: 3 })
assert.deepEqual(calculated.skill, { baseline: 'Fireball', candidate: 'Fireball' })
const expected = {
	Life: [1195, 1195],
	FireResist: [-20, -20],
	ColdResist: [-25, -25],
	LightningResist: [-30, -30],
	ChaosResist: [0, 0],
	TotalDPS: [145.8333, 156.0417],
	FullDPS: [146.5969, 156.0417]
}
for (const [stat, [a, b]] of Object.entries(expected)) {
	const row = calculated.rows.find(r => r.stat === stat)
	assert.ok(row && row.baseline !== null && row.candidate !== null)
	const tolerance = Number.isInteger(a) ? 0 : 0.00005
	assert.ok(Math.abs(row.baseline - a) <= tolerance && Math.abs(row.candidate - b) <= tolerance, JSON.stringify(row))
	console.info(row)
}

// Give the control character enough Intelligence for its level 20 Fireball.
const caster = await parseBuild(
	readFileSync('engine/fixtures/control.xml', 'utf8').replace(
		'</CustomModifierBlock>',
		'+200 to Intelligence\n</CustomModifierBlock>'
	)
)
const job = engineOptions(caster, { build: caster.xml, clean: false })
const items = [
	{
		price: 1.25,
		text: 'Rarity: UNIQUE\nSanguine Diviner\nBone Wand\nImplicits: 0\n40% more Spell Damage\n25% of Spell Mana Cost Converted to Life Cost'
	},
	{
		price: 5.5,
		text: 'Rarity: UNIQUE\nSnakepit\nPearl Ring\nImplicits: 1\n9% increased Cast Speed\n25% increased Spell Damage\n13% increased Cast Speed'
	},
	{
		price: 1,
		text: "Rarity: UNIQUE\nMing's Heart\nAmethyst Ring\nImplicits: 0\nGain 35% of Damage as Extra Chaos Damage\n20% reduced maximum Life"
	},
	{ price: 7, text: 'Rarity: UNIQUE\nExpensive\nPearl Ring\nImplicits: 0\n300% increased Spell Damage' }
]
const upgrades = {
	items,
	goal: 'CombinedDPS' as const,
	budget: 6.75,
	keepLife: true,
	keepResists: true,
	noLifeCost: false,
	combine: true
}
const [search, noLifeCost] = await runBundle(
	[
		{ ...job, upgrades },
		{ ...job, upgrades: { ...upgrades, noLifeCost: true } }
	],
	manifest.revision,
	run
)
assert.ok(search.upgrades && noLifeCost.upgrades)
assert.deepEqual(
	search.upgrades.plans.map(p => p.cost),
	[1.25, 5.5, 6.75]
)
assert.deepEqual(
	noLifeCost.upgrades.plans.map(p => p.cost),
	[5.5]
)
const best = search.upgrades.plans.at(-1)!
assert.ok(best.stats.LifeCost > 0)
assert.ok(best.stats.CombinedDPS > search.upgrades.singles.at(-1)!.stats.CombinedDPS)
const equipped = editBuild(
	caster.xml,
	Object.entries(best.swaps).map(([slot, index]) => ({
		op: 'item',
		set: caster.active.items,
		slot,
		text: items[index].text
	}))
)
const [reloaded] = await runBundle([{ ...job, xml: equipped.xml }], manifest.revision, run)
assert.equal(best.stats.CombinedDPS, reloaded.stats.CombinedDPS)
console.info('Upgrade search agrees with the equipped build', best.stats.CombinedDPS)
