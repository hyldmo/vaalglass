// Contract tests for the engine's HTTP bridge. They need a running engine container:
//   docker build -t vaalglass-engine engine && docker run --rm --read-only --tmpfs /tmp -p 8080:8080 vaalglass-engine
//   node --test engine/test/*.test.ts
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const url = process.env.ENGINE_URL ?? 'http://127.0.0.1:8080'
const engine = join(import.meta.dirname, '..')
const fixture = (name: string) => readFileSync(join(engine, 'fixtures', name), 'utf8')
const upstream = JSON.parse(readFileSync(join(engine, 'upstream.json'), 'utf8'))
const { patches } = JSON.parse(readFileSync(join(engine, 'patches/manifest.json'), 'utf8'))
const fixes = patches.filter((p: { status: string }) => p.status === 'active').map((p: { id: string }) => p.id)
const baseline = JSON.parse(readFileSync(join(engine, 'fixtures/baseline.json'), 'utf8'))
const recorded = (build: string, request = {}) =>
	baseline.outputs.find(
		(o: { build: string; request: object }) =>
			o.build === build && JSON.stringify(o.request) === JSON.stringify(request)
	)

async function calculate(body: Record<string, unknown>) {
	const response = await fetch(`${url}/calculate`, { method: 'POST', body: JSON.stringify(body) })
	return { status: response.status, body: await response.json() }
}

test('calculates a build and reports the engine version', async () => {
	const { status, body } = await calculate({ xml: fixture('control.xml') })
	assert.equal(status, 200)
	assert.equal(body.skill, 'Fireball')
	assert.equal(body.weaponSet, 1)
	assert.deepEqual(body.version, {
		upstream: upstream.commit,
		game: upstream.game,
		revision: baseline.revision,
		fixes
	})
	for (const [key, value] of Object.entries(recorded('control.xml').patched.stats))
		assert.equal(body.stats[key], value, key)
	assert.ok(Array.isArray(body.assumptions) && Array.isArray(body.unsupported))
})

test('ignores saved statistics and selects the requested weapon set and skill', async () => {
	const saved = await calculate({ xml: fixture('three-sets.xml') })
	assert.equal(saved.status, 200)
	assert.equal(saved.body.weaponSet, 3)
	assert.notEqual(saved.body.stats.Life, 1, 'the fixture saves an outdated Life of 1')
	assert.equal(saved.body.stats.Life, recorded('three-sets.xml').patched.stats.Life)

	const { body } = await calculate({ xml: fixture('three-sets.xml'), weaponSet: 2, skill: 2 })
	assert.equal(body.skill, 'Twister')
	assert.equal(body.weaponSet, 2)
})

test('clean mode runs upstream without Vaalglass fixes', async () => {
	const [clean, patched] = await Promise.all([
		calculate({ xml: fixture('twister-spear.xml'), clean: true }),
		calculate({ xml: fixture('twister-spear.xml') })
	])
	assert.deepEqual(clean.body.version, {
		upstream: upstream.commit,
		game: upstream.game,
		revision: 'clean',
		fixes: []
	})
	assert.equal(clean.body.stats.HitSpeed, recorded('twister-spear.xml').clean.stats.HitSpeed)
	assert.equal(patched.body.stats.HitSpeed, recorded('twister-spear.xml').patched.stats.HitSpeed)
})

test('reports the configuration options that PoB shows because of an item', async () => {
	const leviathan = fixture('control.xml').replace(
		/(<Item id="2">)[\s\S]*?(<\/Item>)/,
		'$1\nRarity: UNIQUE\nThe Leviathan\nChieftain Cuirass\nImplicits: 0\nGain 1 Leviathan Scale every 4 seconds\n$2'
	)
	const [plain, worn] = await Promise.all([
		calculate({ xml: fixture('control.xml') }),
		calculate({ xml: leviathan, configuration: { multiplierLeviathanScale: 3 } })
	])
	assert.equal(plain.status, 200)
	assert.equal(plain.body.options.multiplierLeviathanScale, undefined)
	assert.equal(worn.status, 200)
	assert.equal(worn.body.options.multiplierLeviathanScale, 3)
})

test('calculates the skill group the caller chose and never substitutes another skill', async () => {
	// Group 1 comes from a missing item, so PoB drops it before it calculates. Group 2 is still Fireball.
	const main = await calculate({ xml: fixture('skill-groups.xml'), skill: 2 })
	assert.equal(main.status, 200)
	assert.equal(main.body.skill, 'Fireball')
	assert.ok(main.body.unsupported.includes("Group 3: unrecognised gem 'Unknown Strike'."))

	const unknown = await calculate({ xml: fixture('skill-groups.xml'), skill: 3 })
	assert.equal(unknown.status, 422)
	assert.match(unknown.body.error, /skill group 3 .*'Unknown Strike'/)
	assert.equal((await calculate({ xml: fixture('skill-groups.xml'), skill: 1 })).status, 422)
})

test('a job cannot see the previous job and repeats exactly', async () => {
	const first = await calculate({ xml: fixture('thorns-belt.xml') })
	const other = await calculate({ xml: fixture('control.xml') })
	const again = await calculate({ xml: fixture('thorns-belt.xml') })
	assert.deepEqual(again.body, first.body)
	assert.ok(!JSON.stringify(other.body).includes('Cat O'), 'another build leaked into this result')
	assert.equal(other.body.stats.Life, recorded('control.xml').patched.stats.Life)
})

test('rejects unsafe or invalid input', async () => {
	const entity = '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><PathOfBuilding2>&e;</PathOfBuilding2>'
	assert.equal((await calculate({ xml: entity })).status, 400)
	assert.equal((await calculate({ xml: '<a>'.repeat(100) })).status, 400)
	assert.equal((await calculate({ xml: fixture('control.xml'), script: 'os.exit()' })).status, 400)
	assert.equal((await calculate({ xml: '<PathOfBuilding2><Build' })).status, 400)
	assert.equal((await calculate({ xml: fixture('control.xml'), weaponSet: 3 })).status, 400)
	assert.equal((await calculate({ xml: 'x'.repeat(3 * 1024 * 1024) })).status, 413)
})
