// Contract tests for the Wasm engine against the reference engine's recorded baseline. They need the private build:
//   node wasm/build.ts && node wasm/bundle.ts vaalglass-engine:amd64 && node --test wasm/test/*.test.ts
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { CalculationError, type Job, run } from '../runtime.ts'

const root = join(import.meta.dirname, '../..')
// WASM_DIR points at another local build, such as .context/pob-tooling.
const dir = process.env.WASM_DIR ?? join(root, '.context/wasm')
const files = { wasm: join(dir, 'runtime.wasm'), bundle: join(dir, 'bundle.bin') }
const skip = !(existsSync(files.wasm) && existsSync(files.bundle)) && 'Build .context/wasm first.'
const fixture = (name: string) => readFileSync(join(root, 'engine/fixtures', name), 'utf8')
const baseline = JSON.parse(readFileSync(join(root, 'engine/fixtures/baseline.json'), 'utf8'))
const upstream = JSON.parse(readFileSync(join(root, 'engine/upstream.json'), 'utf8'))
const { patches } = JSON.parse(readFileSync(join(root, 'engine/patches/manifest.json'), 'utf8'))
const fixes = patches.filter((p: { status: string }) => p.status === 'active').map((p: { id: string }) => p.id)
const module = skip ? undefined : new WebAssembly.Module(readFileSync(files.wasm))
const bundle = skip ? new Uint8Array() : new Uint8Array(readFileSync(files.bundle))
const calculate = (job: Job) => run(module!, bundle, job)

test('reproduces the reference baseline with and without Vaalglass fixes', { skip }, async () => {
	for (const output of baseline.outputs)
		for (const clean of [true, false]) {
			const label = `${output.build} ${JSON.stringify(output.request)}${clean ? ' clean' : ''}`
			const expected = clean ? output.clean : output.patched
			const result = await calculate({ xml: fixture(output.build), ...output.request, clean })
			assert.equal(result.skill, expected.skill, label)
			assert.equal(result.weaponSet, expected.weaponSet, label)
			assert.deepEqual(result.unsupported, expected.unsupported, label)
			for (const [key, value] of Object.entries(expected.stats))
				assert.equal(result.stats[key], value, `${label} ${key}`)
			assert.deepEqual(result.version, {
				upstream: upstream.commit,
				game: upstream.game,
				revision: clean ? 'clean' : baseline.revision,
				fixes: clean ? [] : fixes
			})
		}
})

test('repeats exactly and rejects invalid jobs like the reference engine', { skip }, async () => {
	const first = await calculate({ xml: fixture('thorns-belt.xml') })
	const again = await calculate({ xml: fixture('thorns-belt.xml') })
	assert.deepEqual({ ...again, memoryBytes: 0 }, { ...first, memoryBytes: 0 })
	const status = (job: Job) =>
		calculate(job).then(
			() => 200,
			(error: unknown) => (error instanceof CalculationError ? error.status : 0)
		)
	assert.equal(await status({ xml: fixture('control.xml'), weaponSet: 3 }), 400)
	assert.equal(await status({ xml: fixture('control.xml'), skill: 9 }), 400)
	assert.equal(await status({ xml: fixture('skill-groups.xml'), skill: 3 }), 422)
	assert.equal(await status({ xml: '<PathOfBuilding2><Build' }), 400)
})

test('tries items on every weapon set and explains attributes in one job', { skip }, async () => {
	const ring = (lines: string[], base = 'Iron Ring') =>
		[
			'Item Class: Rings',
			'Rarity: Rare',
			'Test Loop',
			base,
			'--------',
			'Item Level: 60',
			'--------',
			...lines
		].join('\n')
	const sets = [
		{ weaponSet: 3, skill: 1 },
		{ weaponSet: 1, skill: 1 },
		{ weaponSet: 2, skill: 2 }
	]
	const result = await calculate({
		xml: fixture('three-sets.xml'),
		skill: 1,
		weaponSet: 3,
		trials: {
			slot: 'Ring 2',
			items: [
				{ text: ring(['+30 to Intelligence', '+50 to maximum Life']), clear: [] },
				{ text: ring(['+90 to maximum Life'], 'Mystery Ring'), clear: [] }
			],
			sets,
			stats: ['Int', 'Life']
		},
		sources: { sets }
	})
	const [known, unknown] = result.trials?.items ?? []
	assert.equal(known.verified, true)
	assert.deepEqual(
		known.sets?.map(run => [run.weaponSet, run.skill, run.stats?.Int, run.stats?.Life]),
		result.trials?.baseline.map(run => [
			run.weaponSet,
			run.skill,
			(run.stats?.Int ?? 0) + 30,
			(run.stats?.Life ?? 0) + 50
		])
	)
	assert.deepEqual(unknown, {
		error: 'PoB does not recognise this item or its base.',
		verified: false,
		unsupported: []
	})
	// Each attribute is the sum of its sources times its multiplier, and the fixture has no attribute travel nodes.
	for (const set of result.sources?.sets ?? [])
		for (const attribute of set.attributes ?? [])
			assert.equal(
				Math.round(attribute.sources.reduce((sum, source) => sum + source.value, 0) * attribute.multiplier),
				attribute.have
			)
	assert.equal(result.sources?.sets.length, 3)
	assert.match(result.sources?.note ?? '', /No set of attribute travel-node changes/)
})
