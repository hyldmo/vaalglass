// Builds one immutable catalog release from a source bundle. See catalog/README.md.
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const kinds = ['spell', 'support', 'keystone', 'notable', 'node', 'unique', 'base', 'mod', 'effect'] as const
type Kind = (typeof kinds)[number]
type Entry = {
	id: string
	kind: Kind
	name: string
	text: string
	tags: string[]
	stats: string[]
	source: string
	fields: Record<string, unknown>
}
type Source = {
	id: string
	name: string
	url: string
	revision: string
	retrievedAt: string
	rights: string
	attribution: string
	permittedUses: string[]
	files: string[]
}
type Override = { kind: string; id: string; changes: Record<string, unknown> }

const { values: options, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		overrides: { type: 'string', default: resolve(import.meta.dirname, '../engine/patches/overrides.json') },
		previous: { type: 'string' },
		'allow-drop': { type: 'boolean', default: false }
	}
})
const [sourceDir, output] = positionals
if (!(sourceDir && output)) {
	console.error(
		'Usage: node --experimental-transform-types catalog/import.ts <source-dir> <output.json> [--overrides <file>] [--previous <catalog.json>] [--allow-drop]'
	)
	process.exit(2)
}

const errors: string[] = []
const gaps: string[] = []
const gapKinds = new Set<Kind>()
const checksums = new Map<string, string>()
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

async function read<T>(file: string): Promise<T> {
	const text = await readFile(join(sourceDir, file), 'utf8')
	checksums.set(file, sha256(text))
	return JSON.parse(text)
}

const manifest = await read<{
	revision: string
	game: string
	tree: string
	sources: Source[]
	engine?: string
	gaps?: string[]
	coverage: Partial<Record<Kind, string>>
}>('manifest.json')
if (!/^[\w.-]{1,64}$/.test(manifest.revision)) errors.push(`Invalid revision "${manifest.revision}".`)
gaps.push(...(manifest.gaps ?? []))
const sourceOf = (file: string) => manifest.sources.find(source => source.files.includes(file))?.id ?? 'unknown'

const translations = await read<{ ids: string[]; English: { string: string }[] }[]>('stat_translations.json')
const number = String.raw`\(?[+-]?\d+(?:\.\d+)?(?:-[+-]?\d+(?:\.\d+)?)?\)?`
const plain = (line: string) =>
	line
		.replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1')
		.replace(/\{(?:variant|range|tags):[^}]+\}/gi, '')
		.trim()
const key = (line: string) => line.toLowerCase().replace(/[^a-z]/g, '')
const matchers = new Map<string, { ids: string[]; pattern: RegExp }[]>()
for (const rule of translations.flatMap(({ ids, English }) =>
	English.map(({ string }) => ({
		ids,
		key: key(plain(string)),
		pattern: new RegExp(
			`^${plain(string)
				.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
				.replace(/\\\{\d+\\\}/g, number)}$`,
			'i'
		)
	}))
)) {
	const rules = matchers.get(rule.key) ?? []
	rules.push(rule)
	matchers.set(rule.key, rules)
}
function statIds(kind: Kind, id: string, lines: string[]) {
	return lines.flatMap(line => {
		const ids = matchers.get(key(plain(line)))?.find(({ pattern }) => pattern.test(plain(line)))?.ids
		if (!ids) {
			gaps.push(`${kind} ${id}: no stat ID for "${line}"`)
			gapKinds.add(kind)
		}
		return ids ?? []
	})
}

const entries: Entry[] = []
function add(entry: Omit<Entry, 'source'>, file: string) {
	entries.push({ ...entry, source: sourceOf(file) })
}

type Gem = {
	name: string
	type: Kind
	tags: string[]
	description: string
	stats: string[]
	requires?: string[]
	excludes?: string[]
	family?: string
	effects?: string[]
	[field: string]: unknown
}
for (const [
	id,
	{ name, type, tags, description, stats, requires, excludes, family, effects, ...rest }
] of Object.entries(await read<Record<string, Gem>>('gems.json'))) {
	if (type !== 'spell' && type !== 'support') errors.push(`Gem ${id} has unknown type "${type}".`)
	add(
		{
			id,
			kind: type,
			name,
			text: description,
			tags,
			stats,
			fields: {
				...rest,
				requires: requires ?? [],
				excludes: excludes ?? [],
				family: family ?? null,
				effects: effects ?? []
			}
		},
		'gems.json'
	)
}

type TreeNode = {
	name: string
	gameId?: string
	stats: string[]
	group: string | number
	orbit: number
	orbitIndex: number
	out: string[]
	in: string[]
	isKeystone?: boolean
	isNotable?: boolean
	isJewelSocket?: boolean
	isMastery?: boolean
	isAscendancyStart?: boolean
	ascendancyName?: string
	x?: number
	y?: number
	classStartIndex?: number | number[]
}
const tree = await read<{
	classes: { name: string; ascendancies: { id: string; name: string }[] }[]
	constants?: { orbitRadii: number[]; skillsPerOrbit: number[] }
	groups: Record<string, { x: number; y: number }>
	nodes: Record<string, TreeNode>
}>('tree.json')
const neighbors = new Map<string, Set<string>>()
for (const [id, node] of Object.entries(tree.nodes)) {
	for (const other of [...node.out, ...node.in]) {
		neighbors.set(id, (neighbors.get(id) ?? new Set()).add(other))
		neighbors.set(other, (neighbors.get(other) ?? new Set()).add(id))
	}
}
for (const [id, node] of Object.entries(tree.nodes)) {
	const group = tree.groups[node.group]
	if (!group) errors.push(`Node ${id} references missing group ${node.group}.`)
	const radius = tree.constants?.orbitRadii[node.orbit] ?? 0
	// shortcut: assumes evenly spaced orbit slots, upgrade when an export uses uneven slot angles.
	const angle = (2 * Math.PI * node.orbitIndex) / (tree.constants?.skillsPerOrbit[node.orbit] ?? 1)
	const type = node.isKeystone
		? 'keystone'
		: node.isNotable
			? 'notable'
			: node.classStartIndex !== undefined
				? 'start'
				: node.isJewelSocket
					? 'socket'
					: node.isMastery
						? 'mastery'
						: node.isAscendancyStart
							? 'ascendancy-start'
							: 'small'
	const ascendancy = node.ascendancyName ?? null
	const starts = node.classStartIndex
	const classes = (Array.isArray(starts) ? starts : starts === undefined ? [] : [starts])
		.map(i => tree.classes[i]?.name)
		.filter(Boolean)
	const className =
		classes[0] ??
		(ascendancy
			? tree.classes.find(({ ascendancies }) =>
					ascendancies.some(a => a.id === ascendancy || a.name === ascendancy)
				)?.name
			: null) ??
		null
	const kind = node.isKeystone ? 'keystone' : node.isNotable ? 'notable' : 'node'
	add(
		{
			id,
			kind,
			name: node.name || node.gameId || `Node ${id}`,
			text: node.stats.join('\n'),
			tags: ascendancy ? [type, 'ascendancy'] : [type],
			stats: statIds(kind, id, node.stats),
			fields: {
				x: node.x ?? Math.round((group?.x ?? 0) + radius * Math.sin(angle)),
				y: node.y ?? Math.round((group?.y ?? 0) - radius * Math.cos(angle)),
				neighbors: [...(neighbors.get(id) ?? [])].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b)),
				type,
				class: className,
				...(classes.length > 1 ? { classes } : {}),
				ascendancy,
				...(node.gameId ? { gameId: node.gameId } : {})
			}
		},
		'tree.json'
	)
}

type Mod = {
	is_essence_only?: boolean
	name: string
	generation_type: string
	domain: string
	groups: string[]
	required_level: number
	spawn_weights: { tag: string; weight: number }[]
	stats: { id: string; min: number; max: number }[]
	text: string
}
const mods = await read<Record<string, Mod>>('mods.json')
for (const [id, mod] of Object.entries(mods)) {
	add(
		{
			id,
			kind: 'mod',
			name: mod.name || id,
			text: mod.text,
			tags: [mod.generation_type, mod.domain],
			stats: mod.stats.map(stat => stat.id),
			fields: {
				...(mod.groups.length > 1 ? { groups: mod.groups } : {}),
				group: mod.groups[0] ?? id,
				level: mod.required_level,
				weights: Object.fromEntries(mod.spawn_weights.map(({ tag, weight }) => [tag, weight])),
				generation: mod.generation_type,
				domain: mod.domain,
				essenceOnly: mod.is_essence_only,
				values: mod.stats
			}
		},
		'mods.json'
	)
}

const slots: Record<string, string> = {
	'Body Armour': 'body',
	Helmet: 'helmet',
	Gloves: 'gloves',
	Boots: 'boots',
	Belt: 'belt',
	Ring: 'ring',
	Amulet: 'amulet',
	Shield: 'offhand',
	Focus: 'offhand',
	Quiver: 'offhand',
	Jewel: 'jewel'
}
type Base = {
	domain?: string
	name: string
	item_class: string
	tags: string[]
	drop_level: number
	prefixes?: number
	suffixes?: number
	implicits: string[]
	requirements: Record<string, number>
	properties: Record<string, number>
}
const bases = await read<Record<string, Base>>('base_items.json')
for (const [id, base] of Object.entries(bases)) {
	add(
		{
			id,
			kind: 'base',
			name: base.name,
			text: [base.item_class, ...base.implicits.map(mod => mods[mod]?.text ?? mod)].join('\n'),
			tags: base.tags,
			stats: base.implicits.flatMap(mod => mods[mod]?.stats.map(stat => stat.id) ?? []),
			fields: {
				domain: base.domain,
				class: base.item_class,
				slot:
					slots[base.item_class] ?? (base.tags.includes('weapon') ? 'weapon' : base.item_class.toLowerCase()),
				level: base.drop_level,
				prefixes: base.prefixes ?? null,
				suffixes: base.suffixes ?? null,
				implicits: base.implicits,
				requirements: base.requirements,
				properties: base.properties
			}
		},
		'base_items.json'
	)
}

type Unique = {
	radius?: number
	radiusSource?: string
	tributes?: string[]
	seedMin?: number
	seedMax?: number
	name: string
	base: string
	mods: string[]
	grants: string[]
	variants: string[]
	flavour?: string
}
for (const [id, unique] of Object.entries(await read<Record<string, Unique>>('uniques.json'))) {
	const baseId = bases[unique.base] ? unique.base : Object.keys(bases).find(key => bases[key].name === unique.base)
	const base = baseId ? entries.find(entry => entry.id === baseId) : undefined
	add(
		{
			id,
			kind: 'unique',
			name: unique.name,
			text: unique.mods.join('\n'),
			tags: ['unique', String(base?.fields.slot ?? 'unknown')],
			stats: statIds('unique', id, unique.mods),
			fields: {
				base: baseId ?? unique.base,
				slot: base?.fields.slot ?? null,
				mods: unique.mods,
				grants: unique.grants,
				variants: unique.variants,
				flavour: unique.flavour ?? null,
				radius: unique.radius,
				radiusSource: unique.radiusSource,
				tributes: unique.tributes,
				seedMin: unique.seedMin,
				seedMax: unique.seedMax
			}
		},
		'uniques.json'
	)
}

type Effect = {
	seed?: number
	socket?: string
	node?: string
	tribute?: string
	jewel?: string
	name: string
	tags: string[]
	text: string
	interpretation?: string
	stats: string[]
	formula?: string
	verified: boolean
}
for (const [id, effect] of Object.entries(await read<Record<string, Effect>>('effects.json'))) {
	add(
		{
			id,
			kind: 'effect',
			name: effect.name,
			text: effect.text,
			tags: effect.tags,
			stats: effect.stats,
			fields: {
				interpretation: effect.interpretation ?? null,
				formula: effect.formula ?? null,
				verified: effect.verified,
				seed: effect.seed,
				socket: effect.socket,
				node: effect.node,
				tribute: effect.tribute,
				jewel: effect.jewel
			}
		},
		'effects.json'
	)
}

const byId = new Map<string, Entry>()
for (const entry of entries) {
	if (byId.has(entry.id)) errors.push(`Duplicate ID ${entry.id}.`)
	byId.set(entry.id, entry)
}

let overrides: Override[] = []
const sources: (Omit<Source, 'files'> & { checksums: Record<string, string> })[] = manifest.sources.map(
	({ files, ...source }) => ({
		...source,
		checksums: Object.fromEntries(files.map(file => [file, checksums.get(file) ?? 'missing']))
	})
)
const overrideText = await readFile(options.overrides, 'utf8')
overrides = JSON.parse(overrideText)
if (manifest.engine) {
	const pin = JSON.parse(await readFile(resolve(import.meta.dirname, '../engine/upstream.json'), 'utf8'))
	if (pin.commit !== manifest.engine && overrides.length)
		throw new Error('Review shared overrides against the new PoB commit before importing.')
}
const applied: { kind: Kind; id: string }[] = []
const engineOnly: { kind: string; id: string }[] = []
function setPath(target: Record<string, unknown>, path: string, value: unknown) {
	const keys = path.split('.')
	if (keys.some(key => ['__proto__', 'constructor', 'prototype'].includes(key))) {
		throw new Error(`Unsafe override path ${path}.`)
	}
	let node = target
	for (const key of keys.slice(0, -1)) {
		if (typeof node[key] !== 'object' || node[key] === null) node[key] = {}
		node = node[key] as Record<string, unknown>
	}
	node[keys.at(-1) as string] = value
}
for (const { kind, id, changes } of overrides) {
	if (kind === 'skill') {
		const gems = entries.filter(e => e.fields.skillId === id)
		if (!gems.length) engineOnly.push({ kind, id })
		for (const gem of gems) {
			for (const [path, value] of Object.entries(changes)) {
				const jsonPath = path.replace(/^statSets\.(\d+)\./, (_, index) => `statSets.${Number(index) - 1}.`)
				setPath(gem.fields, jsonPath, value)
			}
			applied.push({ kind: gem.kind, id: gem.id })
		}
		continue
	}
	if (!kinds.includes(kind as Kind)) {
		engineOnly.push({ kind, id })
		continue
	}
	let target = byId.get(id)
	if (target && target.kind !== kind) {
		errors.push(`Override ${kind} ${id} targets a ${target.kind}.`)
		continue
	}
	if (!target) {
		if (typeof changes.name !== 'string') {
			errors.push(`Override ${kind} ${id} targets a missing entry and does not define a name.`)
			continue
		}
		target = {
			id,
			kind: kind as Kind,
			name: '',
			text: '',
			tags: [],
			stats: [],
			source: 'vaalglass-overrides',
			fields: {}
		}
		entries.push(target)
		byId.set(id, target)
	}
	for (const [path, value] of Object.entries(changes)) setPath(target, path, value)
	applied.push({ kind: kind as Kind, id })
}
if (overrideText && applied.length) {
	sources.push({
		id: 'vaalglass-overrides',
		name: 'Vaalglass corrections',
		url: 'https://github.com/hyldmo/vaalglass/blob/main/engine/patches/overrides.json',
		revision: sha256(overrideText).slice(0, 12),
		retrievedAt: manifest.sources[0]?.retrievedAt ?? '',
		rights: 'original',
		attribution: 'Corrections written for Vaalglass under the MIT license.',
		permittedUses: ['hosted-processing', 'public-display', 'redistribution'],
		checksums: { 'overrides.json': sha256(overrideText) }
	})
}

const passives = new Set<Kind>(['keystone', 'notable', 'node'])
function expect(owner: Entry, field: string, allowed: Kind[]) {
	const value = owner.fields[field]
	for (const id of Array.isArray(value) ? value : [value]) {
		if (!allowed.includes(byId.get(String(id))?.kind as Kind)) {
			errors.push(`${owner.kind} ${owner.id} field ${field} references missing ${allowed.join('/')} ${id}.`)
		}
	}
}
for (const entry of entries) {
	if (!kinds.includes(entry.kind)) errors.push(`${entry.id} has unknown kind ${entry.kind}.`)
	if (passives.has(entry.kind)) expect(entry, 'neighbors', [...passives])
	if (entry.kind === 'spell' || entry.kind === 'support') expect(entry, 'effects', ['effect'])
	if (entry.kind === 'unique') {
		expect(entry, 'base', ['base'])
		expect(entry, 'grants', ['spell', 'support'])
	}
	if (entry.kind === 'base') expect(entry, 'implicits', ['mod'])
}

entries.sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || a.id.localeCompare(b.id))
const counts = Object.fromEntries(kinds.map(kind => [kind, entries.filter(entry => entry.kind === kind).length]))
const coverage = Object.fromEntries(
	kinds.map(kind => {
		const declared = manifest.coverage[kind] ?? 'unknown'
		if (!counts[kind]) return [kind, 'missing']
		return [kind, declared === 'complete' && gapKinds.has(kind) ? 'partial' : declared]
	})
)

if (options.previous) {
	const previous = JSON.parse(await readFile(options.previous, 'utf8')) as {
		snapshot: { counts: Record<string, number> }
	}
	for (const kind of kinds) {
		const before = previous.snapshot.counts[kind] ?? 0
		if (before && counts[kind] < before * 0.9 && !options['allow-drop']) {
			errors.push(`${kind} count dropped from ${before} to ${counts[kind]}. Pass --allow-drop after review.`)
		}
	}
}

if (errors.length) {
	console.error(`Rejected catalog ${manifest.revision}:\n${errors.map(error => `- ${error}`).join('\n')}`)
	process.exit(1)
}

const release = {
	snapshot: {
		engine: manifest.engine,
		revision: manifest.revision,
		game: manifest.game,
		tree: manifest.tree,
		retrievedAt:
			manifest.sources
				.map(source => source.retrievedAt)
				.sort()
				.at(-1) ?? '',
		checksum: sha256(JSON.stringify(entries)),
		counts,
		coverage,
		sources,
		overrides: applied,
		gaps
	},
	entries
}
await mkdir(dirname(output), { recursive: true })
await writeFile(output, `${JSON.stringify(release, null, manifest.engine ? undefined : '\t')}\n`)
console.info(
	JSON.stringify(
		{ output, ...release.snapshot, gaps: gaps.length, sources: sources.map(source => source.id), engineOnly },
		null,
		2
	)
)
