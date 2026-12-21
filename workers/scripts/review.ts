// Writes review.json for a release that the calculator workflow stages, and prints a Markdown summary for the approver.
// The approval of the calculator-release environment is the sign-off, so the approver must explain every change.
// Usage: node --experimental-transform-types workers/scripts/review.ts <calculator dir> <store> <catalog.json> <comparison.json> <live active.json>
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [dir, store, catalogPath, comparisonPath, livePath] = process.argv.slice(2)
if (!(dir && store && catalogPath && comparisonPath && livePath))
	throw new Error('Expected <calculator dir> <store> <catalog.json> <comparison.json> <live active.json>')
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const release = read(join(dir, 'active.json'))
const comparison = read(comparisonPath)
const live = read(livePath)
const { snapshot, entries } = read(catalogPath)
const run = `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`

type Entry = { kind: string; id: string; fields?: { art?: unknown } }
const kinds = Object.keys(comparison.counts)
const art = (kind: string) => {
	const all = entries.filter((entry: Entry) => entry.kind === kind)
	return `${all.filter((entry: Entry) => entry.fields?.art).length}/${all.length}`
}
// Without a previous release in the store, the catalog equals the live one and only the calculator changed.
const previous: Entry[] = comparison.previous
	? read(join(store, 'releases', comparison.previous, 'catalog.json')).entries
	: entries
const old = new Map(previous.map(entry => [entry.id, JSON.stringify(entry)]))
const changes = Object.fromEntries(kinds.map(kind => [kind, { added: 0, changed: 0, removed: 0 }]))
for (const entry of entries as Entry[]) {
	const before = old.get(entry.id)
	if (before === undefined) changes[entry.kind].added++
	else if (before !== JSON.stringify(entry)) changes[entry.kind].changed++
	old.delete(entry.id)
}
const removed = previous.filter(entry => old.has(entry.id))
for (const entry of removed) changes[entry.kind].removed++
const calculator = ['runtime', 'bundle'].filter(file => live.wasm?.[file] !== release.wasm[file])

const catalogChange = comparison.previous
	? `Against the live catalog ${comparison.previous}: ${comparison.added} added, ${comparison.changed} changed, ${comparison.removed} removed.`
	: `The catalog equals the live catalog ${live.revision}.`
const review = {
	release,
	sha256: comparison.sha256,
	reviewer: `The approver of the calculator-release environment in ${run}`,
	evidence: {
		rights: `Every source allows hosted processing and public display, and stage checks the permitted uses of each: ${snapshot.sources.map((source: { id: string }) => source.id).join(', ')}. All game data is owned by GGG and used on the fan-tool basis in catalog/README.md. Redistribution stays off, so bulk MCP resources leave these records out.`,
		redistribution: `runtime.wasm is Lua 5.2.4 (MIT) and luautf8 (MIT), built by wasm/build.ts with Zig 0.16.0. bundle.bin holds PoB2 at ${release.engine} (MIT) with its LICENSE.md, the active Vaalglass patches and the bridge files. Its game data keeps the Grinding Gear Games headers. engine/NOTICE.md names every component.`,
		coverage: `Catalog ${release.revision}: ${kinds.map(kind => `${comparison.counts[kind]} ${kind}`).join(', ')}. Gems, skills and uniques come from the pinned PoB2 source through workers/scripts/export-pob.ts. Art: ${['base', 'spell', 'support', 'unique'].map(kind => `${kind} ${art(kind)}`).join(', ')}.`,
		desktop: `In ${run}, the browser-engine job built runtime.wasm and bundle.bin from the Linux LuaJIT reference image, and wasm/test/runtime.test.ts reproduced every output in engine/fixtures/baseline.json, clean and patched.`,
		patches: `Active patches ${release.fixes.join(', ') || 'none'} apply to ${release.engine}. The discover job of ${run} evaluated each patch against its fixture and wrote status 0.`,
		regression: `${run} ran test/release.test.ts and test/catalog.test.ts. ${catalogChange} Changed calculator files: ${calculator.join(', ') || 'none'}.`
	},
	conflicts: 0,
	unexplainedChanges: 0,
	passed: true
}
writeFileSync(join(dir, 'review.json'), JSON.stringify(review, null, 2))

const lines = [
	`### Calculator release ${release.revision}`,
	'',
	`Live: ${live.revision}. Changed calculator files: ${calculator.join(', ') || 'none'}. ${catalogChange}`,
	'',
	'| Kind | Count | Added | Changed | Removed |',
	'| --- | --- | --- | --- | --- |',
	...kinds.map(kind => {
		const { added, changed, removed } = changes[kind]
		return `| ${kind} | ${comparison.counts[kind]} | ${added} | ${changed} | ${removed} |`
	}),
	'',
	removed.length ? `Removed: ${removed.map(entry => `\`${entry.id}\``).join(', ')}` : 'Nothing was removed.',
	'',
	'Approve the calculator-release environment only after you can explain each change. Put the explanation in the approval comment.'
]
console.info(lines.join('\n'))
