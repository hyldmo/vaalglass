// Evaluates every active patch against a PoB2 checkout and writes report.json and baseline.json.
// Usage: node scripts/evaluate.ts <pob checkout> <work dir> --out=<dir> [--commit=<sha>]
// Exit code 1 means hold: keep the current release and review the report.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { type Job, runJob } from '../bridge/run.ts'
import { type Expectation, engineDir, loadPatches, upstream } from './patches.ts'
import { PatchError, prepare } from './prepare.ts'

type Result = {
	stats?: Record<string, number>
	unsupported?: string[]
	skill?: string
	weaponSet?: number
	error?: string
}

const [source, work] = process.argv.slice(2).filter(arg => !arg.startsWith('--'))
const option = (name: string) => process.argv.find(arg => arg.startsWith(`--${name}=`))?.split('=')[1]
const out = option('out')
if (!(source && work && out))
	throw new Error('Usage: evaluate.ts <pob checkout> <work dir> --out=<dir> [--commit=<sha>]')
const commit = option('commit') ?? upstream.commit

// Control builds use nothing any patch targets. Any clean-to-patched change on them is unexplained drift.
const controls = [{ build: 'control.xml' }]
// Regression cases recorded in fixtures/baseline.json.
const cases: { build: string; request?: Partial<Job> }[] = [
	{ build: 'control.xml' },
	{ build: 'control.xml', request: { configuration: { enemyIsBoss: 'Pinnacle', usePowerCharges: true } } },
	{ build: 'three-sets.xml' },
	{ build: 'three-sets.xml', request: { weaponSet: 1 } },
	{ build: 'three-sets.xml', request: { weaponSet: 2, skill: 2 } },
	{ build: 'twister-spear.xml' },
	{ build: 'thorns-belt.xml' },
	{ build: 'skill-groups.xml', request: { skill: 2 } },
	{ build: 'leviathan.xml' },
	{ build: 'leviathan.xml', request: { configuration: { multiplierLeviathanScale: 0 } } },
	{ build: 'treefingers-rage.xml' },
	{ build: 'barrage-bow.xml' },
	{ build: 'long-fuse.xml' },
	{ build: 'charge-regulation.xml', request: { configuration: { usePowerCharges: true } } },
	{ build: 'rage-loss.xml', request: { configuration: { multiplierRage: 10 } } },
	{ build: 'zenith-mana.xml', request: { configuration: { conditionAbove90Mana: true } } },
	{ build: 'uruks-smelting.xml', request: { configuration: { multiplierUruksSmeltingStacks: 4 } } },
	{ build: 'dark-effigy.xml' },
	{
		build: 'elemental-confluence.xml',
		request: { configuration: { conditionEnemyIgnited: true, conditionEnemyShocked: true } }
	}
]
const recorded = [
	'Life',
	'EnergyShield',
	'Mana',
	'Spirit',
	'Armour',
	'Evasion',
	'FireResist',
	'ColdResist',
	'LightningResist',
	'ChaosResist',
	'TotalEHP',
	'AverageDamage',
	'Speed',
	'HitSpeed',
	'CritChance',
	'TotalDPS',
	'CombinedDPS',
	'FullDPS',
	'StrRequirementsOnWeapon 1',
	'MaximumRage',
	'InherentRageLossDelay',
	'InherentRageLoss'
]

async function run(tree: string, build: string, request: Partial<Job> = {}): Promise<Result> {
	const xml = readFileSync(join(engineDir, 'fixtures', build), 'utf8')
	const outcome = await runJob(tree, { ...request, xml }, 120_000)
	return outcome.status === 200 ? outcome.body : { error: String(outcome.body.error ?? outcome.status) }
}

function failures(result: Result, expect: Expectation) {
	if (!(result.stats && result.unsupported)) return [`No result: ${result.error}`]
	const found: string[] = []
	for (const [key, want] of Object.entries(expect.stats ?? {})) {
		const { value, tolerance } = typeof want === 'number' ? { value: want, tolerance: 0 } : want
		const actual = result.stats[key]
		if (actual === undefined || Math.abs(actual - value) > tolerance)
			found.push(`${key} is ${actual}, expected ${value} ± ${tolerance}.`)
	}
	for (const line of expect.supported ?? [])
		if (result.unsupported.some(entry => entry.endsWith(`: ${line}`))) found.push(`Unsupported: ${line}`)
	return found
}

function difference(before: Result, after: Result) {
	if (before.error || after.error) return { error: [before.error ?? null, after.error ?? null] }
	const keys = [...new Set([...Object.keys(before.stats!), ...Object.keys(after.stats!)])].sort()
	const stats = Object.fromEntries(
		keys
			.filter(k => before.stats![k] !== after.stats![k])
			.map(k => [k, [before.stats![k] ?? null, after.stats![k] ?? null]])
	)
	const removed = before.unsupported!.filter(line => !after.unsupported!.includes(line))
	const added = after.unsupported!.filter(line => !before.unsupported!.includes(line))
	return Object.keys(stats).length || removed.length || added.length
		? { stats, unsupported: { removed, added } }
		: null
}

const { patches } = loadPatches()
const hold: string[] = []
const report: Record<string, unknown> = { upstream: commit, patches: [], hold }
const kept: string[] = []

for (const patch of patches.filter(p => p.status === 'active')) {
	const dir = join(work, patch.id)
	const entry: Record<string, unknown> = { id: patch.id, title: patch.title }
	;(report.patches as unknown[]).push(entry)
	try {
		prepare(source, dir, { patches: patch.id, commit })
	} catch (error) {
		if (!(error instanceof PatchError)) throw error
		entry.status = error.reason === 'upstream' ? 'retire' : 'hold'
		entry.reason = error.message
		if (error.reason === 'conflict') hold.push(error.message)
		continue
	}
	const { build, request, expect } = patch.fixture
	const [clean, patched] = await Promise.all([
		run(join(dir, 'clean'), build, request),
		run(join(dir, 'patched'), build, request)
	])
	entry.difference = difference(clean, patched)
	entry.cleanFailures = failures(clean, expect)
	entry.patchedFailures = failures(patched, expect)
	if (entry.difference === null) {
		entry.status = 'retire'
		entry.reason = 'The patch changes nothing on this upstream revision. Upstream covers it.'
	} else if ((entry.patchedFailures as string[]).length) {
		entry.status = 'hold'
		entry.reason = `${patch.id} does not meet its fixture expectation.`
	} else if (!(entry.cleanFailures as string[]).length) {
		entry.status = 'hold'
		entry.reason = `Clean upstream already meets the ${patch.id} expectation, but the patch still changes results.`
	} else {
		entry.status = 'keep'
		kept.push(patch.id)
	}
	if (entry.status === 'hold') hold.push(entry.reason as string)
}

// Every kept patch together, against its own fixture and the unchanged control builds.
const combined = join(work, 'combined')
const versions = prepare(source, combined, { patches: kept.join(',') || 'none', commit })
report.version = versions.patched
for (const patch of patches.filter(p => kept.includes(p.id))) {
	const found = failures(
		await run(join(combined, 'patched'), patch.fixture.build, patch.fixture.request),
		patch.fixture.expect
	)
	if (found.length) hold.push(`${patch.id} fails when combined: ${found.join(' ')}`)
}
report.drift = {}
for (const { build } of controls) {
	const [clean, patched] = await Promise.all([
		run(join(combined, 'clean'), build),
		run(join(combined, 'patched'), build)
	])
	const drift = difference(clean, patched)
	;(report.drift as Record<string, unknown>)[build] = drift
	if (drift) hold.push(`Unexplained drift on control build ${build}.`)
}

// Regression outputs. The same upstream and Vaalglass revision must reproduce the recorded baseline exactly.
const outputs = []
for (const { build, request } of cases) {
	const entry: Record<string, unknown> = { build, request: request ?? {} }
	for (const mode of ['clean', 'patched'] as const) {
		const result = await run(join(combined, mode), build, request)
		entry[mode] = result.error
			? { error: result.error }
			: {
					skill: result.skill,
					weaponSet: result.weaponSet,
					stats: Object.fromEntries(recorded.filter(k => k in result.stats!).map(k => [k, result.stats![k]])),
					unsupported: result.unsupported
				}
	}
	outputs.push(entry)
}
const baseline = { upstream: commit, revision: versions.patched.revision, outputs }
const baselineFile = join(engineDir, 'fixtures/baseline.json')
if (existsSync(baselineFile)) {
	const previous = JSON.parse(readFileSync(baselineFile, 'utf8'))
	const changed = outputs.filter((entry, i) => !isDeepStrictEqual(entry, previous.outputs?.[i]))
	report.baselineChanges = changed.map(({ build, request }) => ({ build, request }))
	if (previous.upstream === commit && previous.revision === baseline.revision && changed.length)
		hold.push('The same release did not reproduce fixtures/baseline.json.')
}

report.result = hold.length ? 'hold' : 'pass'
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'report.json'), `${JSON.stringify(report, null, '\t')}\n`)
writeFileSync(join(out, 'baseline.json'), `${JSON.stringify(baseline, null, '\t')}\n`)
console.info(`Evaluation ${report.result}: ${kept.length} kept, ${hold.length} held. Report in ${out}.`)
process.exitCode = hold.length ? 1 : 0
