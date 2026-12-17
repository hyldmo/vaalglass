import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { z } from 'zod'
import { activeRelease } from '../src/engine.ts'

const [action, root, source, reviewPath] = process.argv.slice(2)
if (!(root && source && ['compare', 'stage', 'activate'].includes(action)))
	throw new Error('Expected compare|stage <store> <catalog.json> [review.json] or activate <store> <revision>')
const active = join(root, 'active.json')
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const previous = existsSync(active) ? activeRelease.parse(read(active)) : null
const name = activeRelease.shape.revision
const file = (revision: string, leaf: string) => join(root, 'releases', name.parse(revision), leaf)
const activating = action === 'activate'
const data = readFileSync(activating ? file(source, 'catalog.json') : source, 'utf8')
const digest = createHash('sha256').update(data).digest('hex')
const nonempty = z.string().trim().min(1)
const entry = z.looseObject({ kind: nonempty, id: nonempty, name: nonempty, source: nonempty })
const catalog = z.object({
	snapshot: z.object({
		revision: name,
		engine: z.string().optional(),
		game: nonempty,
		tree: nonempty,
		checksum: nonempty,
		sources: z
			.array(
				z.object({
					id: nonempty,
					rights: nonempty,

					permittedUses: z.array(nonempty)
				})
			)
			.nonempty()
	}),
	entries: z.array(entry).nonempty()
})
const raw = JSON.parse(data)
const { snapshot, entries } = catalog.parse(raw)
if (createHash('sha256').update(JSON.stringify(raw.entries)).digest('hex') !== snapshot.checksum)
	throw new Error('Catalog checksum mismatch.')
const { revision, tree, game } = snapshot
const key = (item: z.infer<typeof entry>) => item.id
const oldEntries = previous ? catalog.parse(read(file(previous.revision, 'catalog.json'))).entries : []
const old = new Map(oldEntries.map(item => [key(item), JSON.stringify(item)]))
const seen = new Set<string>()
let added = 0,
	changed = 0
const counts: Record<string, number> = Object.create(null)
for (const item of entries) {
	const id = key(item)
	if (seen.has(id)) throw new Error(`Duplicate catalog key ${id}`)
	seen.add(id)
	counts[item.kind] = (counts[item.kind] ?? 0) + 1
	if (!old.has(id)) added++
	else if (old.get(id) !== JSON.stringify(item)) changed++
	old.delete(id)
}
const comparison = {
	revision,
	game,
	tree,
	sha256: digest,
	previous: previous?.revision ?? null,
	added,
	changed,
	removed: old.size,
	counts
}
console.info(JSON.stringify(comparison, null, 2))
if (action === 'compare') process.exit(0)
const permitted = new Set(
	snapshot.sources
		.filter(source => ['hosted-processing', 'public-display'].every(use => source.permittedUses.includes(use)))
		.map(source => source.id)
)
for (const source of snapshot.sources)
	if (!permitted.has(source.id)) throw new Error(`Missing hosting or display rights for ${source.id}`)
for (const item of entries)
	if (!permitted.has(item.source)) throw new Error(`Missing hosting or display rights for ${item.source}`)

const review = z
	.object({
		release: activeRelease,
		sha256: z.literal(digest),
		reviewer: nonempty,
		evidence: z.object({
			rights: nonempty,
			redistribution: nonempty.optional(),
			coverage: nonempty,
			desktop: nonempty,
			patches: nonempty,
			regression: nonempty
		}),
		conflicts: z.literal(0),
		unexplainedChanges: z.literal(0),
		passed: z.literal(true)
	})
	.parse(read(activating ? file(source, 'review.json') : reviewPath))
const release = review.release
if (
	(snapshot.engine && release.engine !== snapshot.engine) ||
	release.revision !== revision ||
	release.tree !== tree ||
	release.game !== game ||
	(activating && revision !== source)
)
	throw new Error('Review is for a different catalog or tree.')
const assets = new Map<string, Buffer>()
if (release.wasm) {
	if (!review.evidence.redistribution)
		throw new Error('Browser redistribution review required for interpreter, source and data.')
	for (const [name, hash] of [
		['runtime.wasm', release.wasm.runtime],
		['bundle.bin', release.wasm.bundle]
	]) {
		const bytes = readFileSync(activating ? file(source, name) : join(dirname(reviewPath), name))
		if (createHash('sha256').update(bytes).digest('hex') !== hash)
			throw new Error(`Calculator checksum mismatch for ${name}`)
		assets.set(name, bytes)
	}
}
if (activating) {
	const next = join(root, `active-${randomUUID()}.json`)
	writeFileSync(next, JSON.stringify(release))
	renameSync(next, active)
} else {
	const temp = join(root, 'releases', `.staging-${randomUUID()}`)
	mkdirSync(temp, { recursive: true })
	writeFileSync(join(temp, 'catalog.json'), data)
	for (const [name, bytes] of assets) {
		writeFileSync(join(temp, name), bytes)
		writeFileSync(join(temp, `${name}.gz`), gzipSync(bytes, { level: 9 }))
	}
	writeFileSync(join(temp, 'review.json'), JSON.stringify(review, null, 2))
	writeFileSync(join(temp, 'comparison.json'), JSON.stringify(comparison, null, 2))
	const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
	const sql = entries.map(item => {
		const row = [revision, item.kind, item.id].map(quote).join(',')
		return `INSERT INTO catalog_index (revision,kind,id) VALUES (${row});`
	})
	writeFileSync(join(temp, 'index.sql'), sql.join('\n'))
	renameSync(temp, join(root, 'releases', revision))
}
