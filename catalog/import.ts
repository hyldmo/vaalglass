// Builds one immutable catalog release from a source bundle. See catalog/README.md.
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const kinds = ['spell', 'support', 'keystone', 'notable', 'node', 'unique', 'base', 'mod', 'effect'] as const
type Kind = (typeof kinds)[number]
const passives = new Set<Kind>(['keystone', 'notable', 'node'])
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

type Translation = { ids: string[]; English: { string: string; format?: string[] }[] }
// A number or a range, such as 5, +(10-15) or (-10-20).
const number = String.raw`[+-]?\(?[+-]?\d+(?:\.\d+)?(?:-[+-]?\d+(?:\.\d+)?)?\)?`
// The format says whether the game prints a plus: "Has 2 Charm Slots" and "Has +2 Charm Slots" are two stats.
const sign: Record<string, string> = { '#': String.raw`(?!\(?\+)`, '+#': String.raw`(?=\(?[+-])` }
/** Removes game markup: [Id|Shown] and [Shown] become Shown, <tag>{X} becomes X, <<Prefix>> goes. */
function clean(text: string) {
	let out = text
		.replace(/\r\n/g, '\n')
		.replace(/<<[^<>]*>>/g, '')
		.replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1')
	for (let last = ''; last !== out; ) {
		last = out
		out = out.replace(/<[^<>{}]*>\{([^{}]*)\}/g, '$1')
	}
	return out
}
// Also drops every PoB tag, such as {variant:1} or {desecrated}, and turns line breaks into spaces.
const plain = (line: string) =>
	clean(line)
		.replace(/\{[a-z]\w*(?::[^}]*)?\}/gi, '')
		.replace(/\s+/g, ' ')
		.trim()
const key = (line: string) => line.toLowerCase().replace(/[^a-z]/g, '')
type Rules = Map<string, { ids: string[]; pattern: RegExp }[]>
function rules(translations: Translation[]) {
	const byKey: Rules = new Map()
	for (const { ids, English } of translations)
		for (const { string, format } of English) {
			const text = plain(string)
			const pattern = text
				.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
				.replace(/\\\{(\d+)\\\}/g, (_, index) => (sign[format?.[index] ?? ''] ?? '') + number)
			const rule = { ids, pattern: new RegExp(`^${pattern}$`, 'i') }
			byKey.set(key(text), [...(byKey.get(key(text)) ?? []), rule])
		}
	return byKey
}
const translations = await read<Translation[]>('stat_translations.json')
const general = rules(translations)
// Tree text comes from the game's passive skill descriptions, which fall back to the general ones.
// Passives never carry the item-only local_ stats.
const passive = rules([
	...(await read<Translation[]>('passive_stat_translations.json')),
	...translations.filter(({ ids }) => !ids.some(id => id.startsWith('local_')))
])
/** Each stat set whose template fits the text. With `known`, only the stats of a set that it holds. */
function fits(templates: Rules, text: string, known?: Set<string>) {
	const line = plain(text)
	const sets = (templates.get(key(line)) ?? []).filter(rule => rule.pattern.test(line)).map(rule => rule.ids)
	const held = known ? sets.map(ids => ids.filter(id => known.has(id))) : sets
	return [...new Map(held.filter(ids => ids.length).map(ids => [ids.join(' '), ids])).values()]
}
// Lines that PoB2's item parser reads as item properties, such as the level requirement and variant choices.
const property =
	/^(?:Requires Level \d+|(?:Selected(?: Alt)?|Has Alt|Allow Duplicate) Variants?\b.*|(?:Sockets|Radius|Limited to|Base Type Id|Crafted): .+|Corrupted|Mirrored)$/
/**
 * Stat IDs of the lines. Several stats can share a text, and `known` holds the ones that the game gives the record.
 * A text that they do not settle is a gap, never a guess.
 */
function statIds(kind: Kind, id: string, lines: string[], known: Set<string>) {
	const templates = passives.has(kind) ? passive : general
	const found: string[] = []
	for (let i = 0; i < lines.length; i++) {
		if (property.test(lines[i]) || !plain(lines[i])) continue
		// PoB wraps a long modifier over up to four lines, and one of them can fit another stat alone.
		// So the longest run of lines that names a known stat wins.
		const run = [4, 3, 2, 1]
			.map(size => ({ size, sets: fits(templates, lines.slice(i, i + size).join('\n'), known) }))
			.find(({ sets }) => sets.length)
		const { size, sets } = run ?? { size: 1, sets: fits(templates, lines[i]) }
		if (sets.length === 1) {
			found.push(...sets[0])
			i += size - 1
		} else {
			gaps.push(`${kind} ${id}: ${sets.length ? 'several stat IDs fit' : 'no stat ID for'} "${lines[i]}"`)
			gapKinds.add(kind)
		}
	}
	return found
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
			text: clean(description),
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
	/** The stats that the game gives the node. Several stats can share the text in `stats`. */
	statIds?: string[]
	icon?: string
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
	isFree?: boolean
	isBlighted?: boolean
	hideConnection?: boolean
	isMultipleChoice?: boolean
	multipleChoiceParent?: number
	activeEffectImage?: string
	/** Any one of these node or variant effect IDs opens the node, for this ascendancy ID only when set. */
	unlockConstraint?: { nodes: number[]; ascendancy?: string }
	variantEffects?: { effect: number; stats: string[] }[]
	/** Size in tree units of the jewel radius that the stats name, such as the Medium Radius of Entwined Realities. */
	radius?: number
	ascendancyName?: string
	/** Class name and slot, such as Shadow1. The slot picks the ascendancy's art. */
	ascendancyId?: string
	x?: number
	y?: number
	classStartIndex?: number | number[]
	/** A non-zero orbit curves the link around orbitX, orbitY. */
	connections?: { to: string; orbit: number; orbitX?: number; orbitY?: number }[]
}
/** Node ID to override ID. */
type Pairs = Record<string, number> | never[]
const tree = await read<{
	classes: {
		name: string
		overridePairs?: Pairs
		ascendancies: { id: string; name: string | null; overridePairs?: Pairs }[]
	}[]
	constants?: { orbitRadii: number[]; skillsPerOrbit: number[] }
	groups: Record<string, { x: number; y: number }>
	nodes: Record<string, TreeNode>
	skillOverrides?: Record<string, { name: string; icon?: string; stats: string[] }>
}>('tree.json')
const ascendancyName = (id: string) =>
	tree.classes.flatMap(({ ascendancies }) => ascendancies).find(a => a.id === id)?.name ?? id
// Class and alternate-ascendancy versions of shared nodes, keyed by class or ascendancy name.
const overridesOf = new Map<string, [string, { name: string; icon?: string; stats: string[] }][]>()
// Ascendancy start art slots, and alternate ascendancies (no nodes of their own) by the base ascendancy ID.
const artSlots = new Map<string, number>()
const alternatesOf = new Map<string, { name: string; artSlot: number }[]>()
const owned = new Set(Object.values(tree.nodes).map(node => node.ascendancyId))
for (const { name, overridePairs, ascendancies } of tree.classes) {
	for (const [key, pairs] of [
		[name, overridePairs],
		...ascendancies.map(a => [a.name ?? a.id, a.overridePairs] as const)
	] as const)
		for (const [from, to] of Object.entries(pairs ?? {})) {
			const override = tree.skillOverrides?.[to]
			if (!override) errors.push(`${key} override pair ${from} references missing skill override ${to}.`)
			else overridesOf.set(from, [...(overridesOf.get(from) ?? []), [key, override]])
		}
	ascendancies.forEach((a, index) => {
		artSlots.set(a.id, index + 1)
		if (a.name) artSlots.set(a.name, index + 1)
		const bases = new Set(Object.keys(a.overridePairs ?? {}).map(id => tree.nodes[id]?.ascendancyId))
		const [base] = bases
		if (!owned.has(a.id) && bases.size === 1 && base)
			alternatesOf.set(base, [...(alternatesOf.get(base) ?? []), { name: a.name ?? a.id, artSlot: index + 1 }])
	})
}
// The game has no record for a class version of a node. Its shared texts take the stat that other passives have.
const passiveStats = new Set(Object.values(tree.nodes).flatMap(node => node.statIds ?? []))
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
	const arcs: Record<string, [number, number]> = {}
	for (const to of node.out) {
		const peer = tree.nodes[to]
		const link = node.connections?.find(c => c.to === to) ?? peer?.connections?.find(c => c.to === id)
		// An explicit link sets its own shape. Otherwise two nodes on one orbit of a group follow that orbit.
		if (link) {
			if (link.orbit && link.orbitX !== undefined && link.orbitY !== undefined)
				arcs[to] = [link.orbitX, link.orbitY]
		} else if (group && peer?.group === node.group && peer.orbit === node.orbit && node.orbit > 0)
			arcs[to] = [group.x, group.y]
	}
	const start = node.isAscendancyStart && (node.ascendancyId ?? node.ascendancyName)
	const unlock = node.unlockConstraint
	add(
		{
			id,
			kind,
			name: clean(node.name || node.gameId || `Node ${id}`),
			text: node.stats.map(clean).join('\n'),
			tags: ascendancy ? [type, 'ascendancy'] : [type],
			stats: statIds(kind, id, node.stats, node.statIds ? new Set(node.statIds) : passiveStats),
			fields: {
				x: node.x ?? Math.round((group?.x ?? 0) + radius * Math.sin(angle)),
				y: node.y ?? Math.round((group?.y ?? 0) - radius * Math.cos(angle)),
				neighbors: [...(neighbors.get(id) ?? [])].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b)),
				type,
				class: className,
				...(classes.length > 1 ? { classes } : {}),
				ascendancy,
				...(node.ascendancyId ? { ascendancyId: node.ascendancyId } : {}),
				...(node.gameId ? { gameId: node.gameId } : {}),
				...(node.icon ? { icon: node.icon } : {}),
				...(Object.keys(arcs).length ? { arcs } : {}),
				group: String(node.group),
				...(node.activeEffectImage ? { effectImage: node.activeEffectImage } : {}),
				...(node.isFree ? { free: true } : {}),
				...(node.hideConnection ? { hideLinks: true } : {}),
				...(node.isBlighted ? { blighted: true } : {}),
				...(unlock
					? {
							unlock: {
								nodes: unlock.nodes.map(String),
								...(unlock.ascendancy ? { ascendancy: ascendancyName(unlock.ascendancy) } : {})
							}
						}
					: {}),
				...(node.radius ? { radius: node.radius } : {}),
				...(node.isMultipleChoice ? { choice: true } : {}),
				...(node.multipleChoiceParent !== undefined ? { choiceParent: String(node.multipleChoiceParent) } : {}),
				...(node.variantEffects
					? {
							variants: node.variantEffects.map(({ effect, stats }) => ({
								id: String(effect),
								text: stats.map(clean).join('\n')
							}))
						}
					: {}),
				...(overridesOf.has(id)
					? {
							overrides: Object.fromEntries(
								(overridesOf.get(id) ?? []).map(([key, { name, icon, stats }]) => [
									key,
									{
										name: clean(name),
										...(icon ? { icon } : {}),
										text: stats.map(clean).join('\n'),
										stats: statIds(kind, `${id} (${key})`, stats, passiveStats)
									}
								])
							)
						}
					: {}),
				...(start
					? {
							// Ascendancies missing from the class list keep the slot digit of their ID, as in Templar1.
							artSlot: artSlots.get(start) ?? (Number(/\d+$/.exec(start)?.[0]) || 1),
							...(alternatesOf.has(start) ? { alternates: alternatesOf.get(start) } : {})
						}
					: {})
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
			text: clean(mod.text),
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
			text: [base.item_class, ...base.implicits.map(mod => clean(mods[mod]?.text ?? mod))].join('\n'),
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
	/** The stats of the item's own modifiers. Several stats can share the text in `mods`. */
	statIds?: string[]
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
			text: unique.mods.map(clean).join('\n'),
			tags: ['unique', String(base?.fields.slot ?? 'unknown')],
			stats: statIds('unique', id, unique.mods, new Set([...(unique.statIds ?? []), ...(base?.stats ?? [])])),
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

// Inventory art by entry ID: the image path without its extension and the size in inventory cells.
const artKinds: Kind[] = ['base', 'unique', 'spell', 'support']
const size = (cells: unknown) => Number.isInteger(cells) && Number(cells) >= 1 && Number(cells) <= 4
for (const [id, { path, width, height }] of Object.entries(
	await read<Record<string, { path: string; width: number; height: number }>>('art.json')
)) {
	const entry = byId.get(id)
	if (!(entry && artKinds.includes(entry.kind))) errors.push(`Art references missing base, unique or gem ${id}.`)
	else if (!(/^Art\/[\w /'-]+$/.test(path) && size(width) && size(height)))
		errors.push(`Art for ${id} has an invalid path or size.`)
	else entry.fields.art = { path, width, height }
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

const checksum = sha256(JSON.stringify(entries))
// The revision names this catalog, not the sources behind it: a changed importer publishes under a new name.
const revision = `${manifest.revision}-${checksum.slice(0, 8)}`
const release = {
	snapshot: {
		engine: manifest.engine,
		revision,
		game: manifest.game,
		tree: manifest.tree,
		retrievedAt:
			manifest.sources
				.map(source => source.retrievedAt)
				.sort()
				.at(-1) ?? '',
		checksum,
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
		{
			output,
			...release.snapshot,
			gaps: gaps.length,
			sources: sources.map(source => source.id),
			engineOnly,
			art: Object.fromEntries(
				artKinds.map(kind => [
					kind,
					`${entries.filter(entry => entry.kind === kind && entry.fields.art).length}/${counts[kind]}`
				])
			)
		},
		null,
		2
	)
)
