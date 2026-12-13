// biome-ignore-all lint/suspicious/noMisplacedAssertion: Executable private-candidate acceptance test.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runBundle } from '../../src/combat/bundle'
import { run } from '../../wasm/runtime'
import { editBuild, exportText, parseBuild } from '../src/build/model'
import { compareBuilds } from '../src/combat/service'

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
