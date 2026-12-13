// Loads and validates engine/patches. Any problem stops the build: a patch that cannot be checked is never applied.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const engineDir = join(import.meta.dirname, '..')

export type Override = { kind: 'skill' | 'gem' | 'base'; id: string; changes: Record<string, unknown> }
export type Expectation = {
	stats?: Record<string, number | { value: number; tolerance: number }>
	supported?: string[]
}
export type Fixture = { build: string; request?: Record<string, unknown>; expect: Expectation }
export type Patch = {
	id: string
	title: string
	status: 'active' | 'retired'
	type: 'lua' | 'data'
	file?: string
	overrides?: { kind: string; id: string }[]
	regenerateModCache?: boolean
	purpose: string
	affects: string
	evidence: string[]
	game: string[]
	upstream: { verifiedOn: string[]; fixedIn?: string; retiredIn?: string }
	fixture: Fixture
}

const readJson = (file: string) => JSON.parse(readFileSync(join(engineDir, file), 'utf8'))
export const upstream = readJson('upstream.json') as {
	repository: string
	commit: string
	game: string
	tree: string
	limitations: string[]
}

function check(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(`engine/patches: ${message}`)
}

export function loadPatches() {
	const patches = readJson('patches/manifest.json').patches as Patch[]
	const overrides = readJson('patches/overrides.json') as Override[]
	check(Array.isArray(patches) && Array.isArray(overrides), 'manifest.patches and overrides.json must be arrays.')
	const claimed = new Map<string, string>()
	for (const patch of patches) {
		check(/^vg-\d{4}$/.test(patch.id), `invalid patch id ${patch.id}.`)
		check(patches.filter(p => p.id === patch.id).length === 1, `duplicate patch id ${patch.id}.`)
		check(['active', 'retired'].includes(patch.status), `${patch.id} needs status active or retired.`)
		check(
			patch.purpose && patch.affects && patch.evidence?.length,
			`${patch.id} needs purpose, affects and evidence.`
		)
		check(
			patch.game?.length && patch.upstream?.verifiedOn?.length,
			`${patch.id} needs game and upstream revisions.`
		)
		check(existsSync(join(engineDir, 'fixtures', patch.fixture?.build ?? '')), `${patch.id} needs a fixture build.`)
		check(
			patch.fixture.expect?.stats || patch.fixture.expect?.supported,
			`${patch.id} needs a fixture expectation.`
		)
		if (patch.type === 'lua') {
			check(
				patch.file && existsSync(join(engineDir, 'patches', patch.file)),
				`${patch.id} patch file is missing.`
			)
			check(
				typeof patch.regenerateModCache === 'boolean',
				`${patch.id} must say whether ModCache is regenerated.`
			)
		} else {
			check(patch.type === 'data' && patch.overrides?.length, `${patch.id} must be a lua or data patch.`)
			if (patch.status === 'active')
				for (const { kind, id } of patch.overrides!) claimed.set(`${kind}:${id}`, patch.id)
		}
	}
	for (const override of overrides) {
		const key = `${override.kind}:${override.id}`
		check(
			['skill', 'gem', 'base'].includes(override.kind),
			`${key}: the engine applies skill, gem and base overrides.`
		)
		check(typeof override.id === 'string' && override.id, `${key}: id is required.`)
		check(overrides.filter(o => `${o.kind}:${o.id}` === key).length === 1, `${key} appears twice.`)
		check(claimed.has(key), `${key} is not claimed by an active data patch.`)
		const paths = Object.keys(override.changes ?? {})
		check(paths.length, `${key} has no changes.`)
		for (const path of paths) check(path.split('.').every(Boolean), `${key}: invalid path ${path}.`)
	}
	for (const [key, id] of claimed)
		check(
			overrides.some(o => `${o.kind}:${o.id}` === key),
			`${id} claims ${key}, which is missing from overrides.json.`
		)
	return { patches, overrides }
}

// Selects patches by id list, 'all' active patches or 'none'. Order always follows the manifest.
export function selectPatches(patches: Patch[], selection: string) {
	if (selection === 'none') return []
	const active = patches.filter(p => p.status === 'active')
	if (selection === 'all') return active
	const ids = selection.split(',')
	for (const id of ids)
		check(
			active.some(p => p.id === id),
			`${id} is not an active patch.`
		)
	return active.filter(p => ids.includes(p.id))
}

export function overridesFor(selected: Patch[], overrides: Override[]) {
	const keys = new Set(selected.flatMap(p => (p.overrides ?? []).map(o => `${o.kind}:${o.id}`)))
	return overrides.filter(o => keys.has(`${o.kind}:${o.id}`))
}

// The Vaalglass revision names the exact patch content, so a result cannot claim fixes it did not run.
export function revision(selected: Patch[], overrides: Override[]) {
	if (!selected.length) return 'clean'
	const hash = createHash('sha256')
	for (const patch of selected) {
		hash.update(JSON.stringify(patch))
		if (patch.file) hash.update(readFileSync(join(engineDir, 'patches', patch.file)))
	}
	hash.update(JSON.stringify(overridesFor(selected, overrides)))
	return `vg-${hash.digest('hex').slice(0, 12)}`
}
