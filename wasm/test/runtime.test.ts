// Contract tests for the Wasm engine against the reference engine's recorded baseline. They need the private build:
//   node wasm/build.ts && node wasm/bundle.ts vaalglass-engine:amd64 && node --test wasm/test/*.test.ts
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { CalculationError, type Job, run } from '../runtime.ts'

const root = join(import.meta.dirname, '../..')
const files = { wasm: join(root, '.context/wasm/runtime.wasm'), bundle: join(root, '.context/wasm/bundle.bin') }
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
