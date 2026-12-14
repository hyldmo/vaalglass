import { z } from 'zod'
import type { Bindings } from '../auth'
import { getRelease } from '../engine'
import fixture from './fixture.json'

export const kinds = ['spell', 'support', 'keystone', 'notable', 'node', 'unique', 'base', 'mod', 'effect'] as const
export type Kind = (typeof kinds)[number]

/**
 * Gems: fields.requires (every tag must be on the skill), excludes (no tag may be on the skill), family.
 * Passives: fields.x, y, neighbors, type, class, ascendancy, ascendancyId, icon, arcs, group, effectImage, free,
 * hideLinks, blighted, unlock, choice, choiceParent, variants, overrides, artSlot, alternates. Mods: fields.group, level,
 * weights (ordered, first matching base tag wins), generation, values. All references are entry IDs.
 */
const entrySchema = z.object({
	id: z.string().min(1),
	kind: z.enum(kinds),
	name: z.string(),
	text: z.string(),
	tags: z.array(z.string()),
	stats: z.array(z.string()),
	source: z.string(),
	fields: z.record(z.string(), z.unknown())
})
const snapshotSchema = z.looseObject({
	revision: z.string(),
	game: z.string(),
	tree: z.string(),
	retrievedAt: z.string(),
	checksum: z.string(),
	counts: z.record(z.string(), z.number()),
	coverage: z.record(z.string(), z.string()),
	sources: z.array(
		z.looseObject({
			id: z.string(),
			name: z.string(),
			url: z.string(),
			revision: z.string(),
			retrievedAt: z.string(),
			rights: z.string(),
			attribution: z.string(),
			permittedUses: z.array(z.string())
		})
	),
	overrides: z.array(z.object({ kind: z.string(), id: z.string() })),
	gaps: z.array(z.string())
})
const releaseSchema = z.object({ snapshot: snapshotSchema, entries: z.array(entrySchema) })
export const revisionSchema = z.string().regex(/^[\w.-]{1,64}$/, 'Use a catalog revision such as fixture-2026-12-13.')

export type Entry = z.infer<typeof entrySchema>
export type Snapshot = z.infer<typeof snapshotSchema>
export type Catalog = { entries: Entry[]; snapshot: Snapshot; byId: Map<string, Entry> }

/** A missing revision or record. Callers keep import and export working and report the gap. */
export class CatalogGap extends Error {}

function indexed(release: z.infer<typeof releaseSchema>): Catalog {
	return { ...release, byId: new Map(release.entries.map(entry => [entry.id, entry])) }
}

const bundled = indexed(releaseSchema.parse(fixture))
/** Original fixture entries bundled with the Worker. They work without R2. */
export const entries = bundled.entries

/** The release in R2's active.json, read with the same rules as the status page and the browser calculator. */
export async function activeRelease(env: Bindings) {
	try {
		return await getRelease(env)
	} catch (cause) {
		throw new CatalogGap('No valid catalog release is active.', { cause })
	}
}

let last: Catalog | undefined

/** Resolve one release per operation. Without a revision, use active.json, or the bundled fixtures without R2. */
export async function loadCatalog(env: Bindings, revision?: string): Promise<Catalog> {
	const id = revision ?? (await activeRelease(env))?.revision ?? bundled.snapshot.revision
	if (id === bundled.snapshot.revision) return bundled
	const bucket = env.CATALOG
	if (!(bucket && revisionSchema.safeParse(id).success))
		throw new CatalogGap(`Catalog revision ${id} is not available.`)
	if (last?.snapshot.revision === id) return last
	const object = await bucket.get(`releases/${id}/catalog.json`)
	if (!object) throw new CatalogGap(`Catalog revision ${id} is not available.`)
	const catalog = indexed(releaseSchema.parse(await object.json()))
	if (catalog.snapshot.revision !== id || catalog.byId.size !== catalog.entries.length)
		throw new CatalogGap('Catalog identifiers do not match this revision.')
	last = catalog
	return catalog
}
