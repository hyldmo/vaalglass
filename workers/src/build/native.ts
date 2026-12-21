import { z } from 'zod'
import { treeId } from '../engine'
import { MAX_XML_BYTES } from './codec'
import type { Gem, NormalizedBuild } from './model'
import { buildFilename, load, normalize } from './model'
import { BuildError, first, parseXml, serializeXml, textOf, type XmlElement } from './xml'

// XML 1.0 cannot store these characters, even escaped.
// biome-ignore lint/suspicious/noControlCharactersInRegex: The pattern exists to reject control characters.
const unstorable = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/
const text = z.string().refine(value => !unstorable.test(value), 'Text contains characters a build file cannot store.')
const gameId = text.regex(/^\S+$/, 'IDs cannot be empty or contain spaces.')
const line = text.regex(/^[^\r\n]+$/, 'Use one line of text.')
const note = text.optional()
const uint = z.number().int().min(0).max(0xffff_ffff)
const levels = z.union([uint, z.array(uint)]).optional()

// Unknown keys stay, so a round trip keeps fields added after version 1.
const passive = z.union([
	gameId,
	z.looseObject({
		id: gameId,
		level_interval: levels,
		weapon_set: z.number().int().min(0).max(2).optional(),
		additional_text: note
	})
])
const support = z.union([gameId, z.looseObject({ id: gameId, level_interval: levels, additional_text: note })])
const skill = z.union([
	gameId,
	z.looseObject({
		id: gameId,
		level_interval: levels,
		additional_text: note,
		support_skills: z.array(support).optional()
	})
])
const slot = z.looseObject({
	inventory_id: gameId,
	slot_x: uint.optional(),
	slot_y: uint.optional(),
	level_interval: levels,
	unique_name: line.optional(),
	additional_text: note
})

/** Path of Exile 2 Build Planner file, version 1: https://www.pathofexile.com/developer/docs/game#buildplanner */
const nativeBuild = z.looseObject({
	name: text,
	author: text.optional(),
	link: text.optional(),
	description: text.optional(),
	ascendancy: text.regex(/^\S*$/, 'IDs cannot contain spaces.').optional(),
	passives: z.array(passive).optional(),
	skills: z.array(skill).optional(),
	inventory_slots: z.array(slot).optional()
})
export type NativeBuild = z.infer<typeof nativeBuild>
type Passive = z.infer<typeof passive>
type Skill = z.infer<typeof skill>
type Slot = z.infer<typeof slot>

/** The imported file, kept in the build XML. `kept` lists entries Path of Building cannot hold. */
const SECTION = 'BuildPlanner'
const planner = z.object({
	build: nativeBuild,
	mapped: z.record(z.string().regex(/^\d+$/), gameId),
	kept: z.object({ passives: z.array(passive), inventory_slots: z.array(slot) })
})
type Planner = z.infer<typeof planner>

/** Game ID maps from the passive tree and gem catalog. The `build.ids` query returns this. */
export interface NativeIds {
	tree: string
	/** Numeric Path of Building node IDs to PassiveSkills string IDs. */
	passiveIds: Record<string, string>
	/** Gem names, game IDs and skill IDs to catalog gem IDs. */
	gemIds: [string, string][]
	/** Catalog gem IDs to gem names. */
	gemNames?: Record<string, string>
	/** Ascendancy internal IDs, such as Witch1, to ascendancy names. */
	ascendancies?: Record<string, string>
}

export interface NativeOptions {
	name?: string
	/** Numeric Path of Building node IDs to PassiveSkills string IDs, from the passive tree catalog. */
	passiveIds?: Record<string, string>
	gemIds?: Map<string, string>
	ascendancyId?: string
}

// Only the inventory IDs the documentation names. Other slots are reported as omitted.
const INVENTORY: Record<string, string> = {
	'Weapon 1': 'Weapon1',
	Helmet: 'Helm1',
	'Body Armour': 'BodyArmour1',
	Gloves: 'Gloves1',
	Boots: 'Boots1',
	Amulet: 'Amulet1',
	'Ring 1': 'Ring1',
	'Ring 2': 'Ring2',
	Belt: 'Belt1'
}
const SLOT_OF = new Map(Object.entries(INVENTORY).map(([slot, id]) => [id, slot]))

const markup = (text: string) => text.replace(/[<>{}]/g, '')
const idOf = (entry: string | { id: string }) => (typeof entry === 'string' ? entry : entry.id)
const setOf = (entry: Passive) => (typeof entry === 'string' ? 0 : (entry.weapon_set ?? 0))
const own = (record: Record<string, string> | undefined, key: string) =>
	record && Object.hasOwn(record, key) ? record[key] : undefined

/** Removes and returns the first match, so duplicate entries pair up in order. */
function take<T>(pool: T[], test: (entry: T) => boolean) {
	const index = pool.findIndex(test)
	return index < 0 ? undefined : pool.splice(index, 1)[0]
}

function readPlanner(build: NormalizedBuild, omissions: string[]) {
	if (!build.sections.includes(SECTION)) return
	const section = first(parseXml(build.xml), SECTION)
	let json: unknown
	try {
		json = JSON.parse(section ? textOf(section) : '')
	} catch {
		json = undefined
	}
	const parsed = planner.safeParse(json)
	if (parsed.success) return parsed.data
	omissions.push('The saved Build Planner details are damaged and were not used.')
}

/** Reuses each imported entry the export still matches, so planner-only fields survive, and appends kept entries. */
function restore(fresh: Required<Pick<NativeBuild, 'passives' | 'skills' | 'inventory_slots'>>, saved: Planner) {
	const {
		name: _name,
		ascendancy: _ascendancy,
		passives = [],
		skills = [],
		inventory_slots = [],
		...meta
	} = saved.build
	const pool = { passives: [...passives], skills: [...skills], slots: [...inventory_slots] }
	const exported = fresh.passives.map(
		entry => take(pool.passives, old => idOf(old) === idOf(entry) && setOf(old) === setOf(entry)) ?? entry
	)
	const allocated = new Set(exported.map(idOf))
	return {
		meta,
		passives: [...exported, ...saved.kept.passives.filter(entry => !allocated.has(idOf(entry)))],
		skills: fresh.skills.map((entry): Skill => {
			const old = take(pool.skills, candidate => idOf(candidate) === idOf(entry))
			if (!old) return entry
			const oldSupports = typeof old === 'string' ? [] : [...(old.support_skills ?? [])]
			const support_skills = (typeof entry === 'string' ? [] : (entry.support_skills ?? [])).map(
				support => take(oldSupports, candidate => idOf(candidate) === idOf(support)) ?? support
			)
			if (typeof old === 'string') return support_skills.length ? { id: old, support_skills } : old
			const { support_skills: _supports, ...rest } = old
			return support_skills.length || old.support_skills ? { ...rest, support_skills } : rest
		}),
		inventory_slots: [
			...fresh.inventory_slots.map(
				entry =>
					take(
						pool.slots,
						old =>
							old.inventory_id === entry.inventory_id &&
							(entry.unique_name
								? old.unique_name === entry.unique_name
								: !old.unique_name && old.additional_text === entry.additional_text)
					) ?? entry
			),
			...saved.kept.inventory_slots
		]
	}
}

export function toNative(build: NormalizedBuild, options: NativeOptions = {}) {
	const omissions: string[] = []
	const saved = readPlanner(build, omissions)
	const tree = build.treeSets.find(set => set.id === build.active.tree)
	if (build.notes || Object.keys(tree?.notes ?? {}).length) omissions.push('PoB build and passive notes are omitted.')
	if (
		tree &&
		(Object.keys(tree.overrides.variants).length ||
			tree.overrides.strength.length ||
			tree.overrides.dexterity.length ||
			tree.overrides.intelligence.length)
	)
		omissions.push('PoB attribute and variant choices are omitted.')
	const groups = build.skillSets.find(set => set.id === build.active.skills)?.groups ?? []

	const ascendancy = options.ascendancyId || tree?.ascendancyId || undefined
	if (!ascendancy && build.ascendancy)
		omissions.push(`The ascendancy ${build.ascendancy} has no game ID in this build.`)

	// weapon_set 0 is the shared tree. Path of Building's WeaponSet1 and WeaponSet2 lists map to 1 and 2.
	const weaponSetOf = new Map(
		Object.entries(tree?.weaponSets ?? {}).flatMap(([set, nodes]) =>
			nodes.map(node => [node, Number(set)] as const)
		)
	)
	const passives: Passive[] = []
	let unmapped = 0
	for (const node of tree?.nodes ?? []) {
		const id = options.passiveIds?.[node] ?? own(saved?.mapped, node)
		if (!id) unmapped++
		else {
			const weaponSet = weaponSetOf.get(node)
			if (weaponSet && weaponSet > 2) {
				omissions.push(`Passive ${id} belongs to unsupported weapon set ${weaponSet}.`)
				continue
			}
			passives.push(weaponSet ? { id, weapon_set: weaponSet } : id)
		}
	}
	if (unmapped)
		omissions.push(
			`${unmapped} allocated passive${unmapped === 1 ? '' : 's'} could not be exported without game string IDs from the passive tree catalog.`
		)

	const gameId = (gem: Gem) =>
		options.gemIds?.get(gem.gemId) || options.gemIds?.get(gem.skillId) || gem.gemId || options.gemIds?.get(gem.name)
	const skills: Skill[] = []
	for (const group of groups) {
		const label = group.gems.find(gem => !gem.support)?.name || group.label || 'A skill group'
		if (!group.enabled) {
			omissions.push(`${label} is disabled and was skipped.`)
			continue
		}
		if (group.source) {
			omissions.push(`${label} comes from an item and was skipped.`)
			continue
		}
		const gems = group.gems.filter(gem => gem.enabled)
		const supports = gems.filter(gem => gem.support)
		let supportsPlaced = false
		for (const gem of gems.filter(gem => !gem.support)) {
			if (gem.skillId.startsWith('Meta')) {
				omissions.push(`${gem.name} is a meta gem. The Build Planner does not support meta gems.`)
				continue
			}
			const id = gameId(gem)
			if (!id) {
				omissions.push(`${gem.name} has no game gem ID.`)
				continue
			}
			const entry: { id: string; support_skills?: string[] } = { id }
			if (!supportsPlaced && supports.length) {
				supportsPlaced = true
				entry.support_skills = supports.flatMap(support => {
					const supportId = gameId(support)
					if (supportId) return [supportId]
					omissions.push(`Support ${support.name} has no game gem ID.`)
					return []
				})
			}
			skills.push(entry)
		}
		if (supports.length && !supportsPlaced)
			omissions.push(
				`Supports in ${label} have no exportable active skill: ${supports.map(gem => gem.name).join(', ')}.`
			)
	}

	const inventory_slots: Slot[] = []
	for (const item of build.items) {
		const inventory_id = INVENTORY[item.slot]
		if (!inventory_id)
			omissions.push(`${item.slot} has no documented Build Planner slot. ${item.name} was skipped.`)
		else if (item.rarity === 'UNIQUE') inventory_slots.push({ inventory_id, unique_name: item.name })
		else if (item.base) inventory_slots.push({ inventory_id, additional_text: `<silver>{${markup(item.base)}}` })
	}

	if (build.treeSets.length > 1 || build.skillSets.length > 1 || build.itemSets.length > 1)
		omissions.push('Only the active tree, skill and item sets were exported.')
	omissions.push(
		'Configuration, gem levels and quality, and item modifiers are not part of the Build Planner format.'
	)

	const fresh = { passives, skills, inventory_slots }
	const { meta, ...entries } = saved ? restore(fresh, saved) : { meta: {}, ...fresh }
	const native: NativeBuild = {
		name:
			options.name?.trim() ||
			saved?.build.name ||
			`${build.ascendancy || build.className || 'Build'} level ${build.level}`,
		...meta,
		...(ascendancy && { ascendancy }),
		...entries
	}
	return { native, omissions }
}

export function exportNative(build: NormalizedBuild, options: NativeOptions, ids: NativeIds | null, requested = true) {
	const match = ids && build.treeVersion && treeId(ids.tree) === treeId(build.treeVersion)
	const { native, omissions } = toNative(
		build,
		match ? { ...options, passiveIds: ids.passiveIds, gemIds: new Map(ids.gemIds) } : options
	)
	if (requested && !match) omissions.unshift('No matching tree is available. Only game IDs from the build were used.')
	return {
		format: 'native' as const,
		content: JSON.stringify(native, null, 2),
		filename: `${buildFilename(build)}.build`,
		omissions
	}
}

const gemName = (id: string, ids: NativeIds | null) =>
	own(ids?.gemNames, id) ||
	// shortcut: guesses "Fast Forward" from SupportGemFastForward, upgrade when the catalog lists every gem.
	(id.split('/').at(-1) ?? id).replace(/^(?:Skill|Support|Spirit)Gem/, '').replace(/([a-z\d])([A-Z])/g, '$1 $2') ||
	id

/** Reads a Build Planner (.build) file into an editable build. The XML keeps the file, so export can restore it. */
export function parseNative(content: string, ids: NativeIds | null): NormalizedBuild {
	if (content.length > MAX_XML_BYTES) throw new BuildError('The build is too large.')
	let json: unknown
	try {
		json = JSON.parse(content.replace(/^﻿/, ''))
	} catch (cause) {
		throw new BuildError('This is not a Build Planner file. It must contain JSON.', { cause })
	}
	const parsed = nativeBuild.safeParse(json)
	if (!parsed.success) {
		const issue = parsed.error.issues[0]
		const path = issue.path.length ? ` at ${issue.path.join('.')}` : ''
		throw new BuildError(`This Build Planner file is not valid${path}: ${issue.message}`)
	}
	const native = parsed.data
	const warnings: string[] = []
	const kept: Planner['kept'] = { passives: [], inventory_slots: [] }

	const nodeOf: Record<string, string> = Object.create(null)
	for (const [node, id] of Object.entries(ids?.passiveIds ?? {})) nodeOf[id] ??= node
	const mapped: Record<string, string> = Object.create(null)
	const nodes = new Set<string>()
	const weaponSets = { 1: new Set<string>(), 2: new Set<string>() }
	for (const entry of native.passives ?? []) {
		const node = nodeOf[idOf(entry)]
		if (!node) {
			kept.passives.push(entry)
			continue
		}
		mapped[node] = idOf(entry)
		nodes.add(node)
		const set = setOf(entry)
		if (set) weaponSets[set as 1 | 2].add(node)
	}
	const count = kept.passives.length
	if (count)
		warnings.push(
			`${ids ? `${count} passive${count === 1 ? ' has' : 's have'} no node in passive tree ${ids.tree}` : `No passive tree is available, so ${count} passive${count === 1 ? '' : 's'} cannot be shown`}. They are kept for Build Planner export.`
		)

	const ascendancy = native.ascendancy ?? ''
	const ascendancyName = own(ids?.ascendancies, ascendancy) ?? ''
	if (!ascendancy) warnings.push('The file names no ascendancy, so the class is unknown.')
	else if (!ascendancyName) warnings.push(`Ascendancy ${ascendancy} has no name in this catalog.`)

	const guessed = new Set<string>()
	const gem = (id: string, support: boolean): XmlElement => {
		if (!own(ids?.gemNames, id)) guessed.add(id)
		return {
			name: 'Gem',
			attrs: {
				nameSpec: gemName(id, ids),
				gemId: id,
				level: support ? '1' : '20',
				quality: '0',
				enabled: 'true',
				enableGlobal1: 'true',
				enableGlobal2: 'false',
				count: '1'
			},
			children: []
		}
	}
	const groups = (native.skills ?? []).map(
		(entry): XmlElement => ({
			name: 'Skill',
			attrs: {
				enabled: 'true',
				label: '',
				plannerSkill: 'true',
				includeInFullDPS: 'false',
				mainActiveSkill: '1',
				mainActiveSkillCalcs: '1',
				set1: 'true',
				set2: 'true',
				set3: 'true'
			},
			children: [idOf(entry), ...(typeof entry === 'string' ? [] : (entry.support_skills ?? [])).map(idOf)].map(
				(id, index) => gem(id, index > 0)
			)
		})
	)
	if (guessed.size)
		warnings.push(
			`${guessed.size} gem name${guessed.size === 1 ? ' comes' : 's come'} from game IDs because the catalog does not list ${guessed.size === 1 ? 'it' : 'them'}.`
		)

	const items: XmlElement[] = []
	const slots: XmlElement[] = []
	for (const entry of native.inventory_slots ?? []) {
		const slotName = SLOT_OF.get(entry.inventory_id)
		// Vaalglass exports bases as <silver>{Base}. Other notes have no Path of Building item.
		const base = /^<silver>\{([^<>{}\r\n]*\S[^<>{}\r\n]*)\}$/.exec(entry.additional_text ?? '')?.[1]
		const itemText = entry.unique_name
			? `Rarity: UNIQUE\n${entry.unique_name}`
			: base
				? `Rarity: NORMAL\n${base}`
				: ''
		if (!(slotName && itemText) || slots.some(slot => slot.attrs.name === slotName)) {
			kept.inventory_slots.push(entry)
			warnings.push(
				`Inventory slot ${entry.inventory_id} cannot be shown here. It is kept for Build Planner export.`
			)
			continue
		}
		const itemId = String(items.length + 1)
		items.push({ name: 'Item', attrs: { id: itemId }, children: [`\n${itemText}\n`] })
		slots.push({ name: 'Slot', attrs: { name: slotName, itemId, itemPbURL: '' }, children: [] })
	}

	warnings.push(
		'The Build Planner format has no character level, gem levels, item modifiers or class tree ID. The build starts at level 1 with default gem levels, and Path of Building needs the class set before it can calculate.',
		'The build name, author, level ranges and notes are not shown here. They are kept for Build Planner export.'
	)

	const root: XmlElement = {
		name: 'PathOfBuilding2',
		attrs: {},
		children: [
			{
				name: 'Build',
				attrs: {
					level: '1',
					targetVersion: '0_1',
					className: /^[A-Za-z]+?(?=\d)/.exec(ascendancy)?.[0] ?? '',
					ascendClassName: ascendancyName || 'None',
					mainSocketGroup: '1',
					characterLevelAutoMode: 'true'
				},
				children: []
			},
			{
				name: 'Tree',
				attrs: { activeSpec: '1' },
				children: [
					{
						name: 'Spec',
						attrs: {
							title: 'Default',
							...(ids && { treeVersion: ids.tree.replaceAll('.', '_') }),
							ascendancyInternalId: ascendancy,
							nodes: [...nodes].join(','),
							masteryEffects: ''
						},
						children: Object.entries(weaponSets)
							.filter(([, list]) => list.size)
							.map(([set, list]) => ({
								name: `WeaponSet${set}`,
								attrs: { nodes: [...list].join(',') },
								children: []
							}))
					}
				]
			},
			{
				name: 'Skills',
				attrs: { activeSkillSet: '1' },
				children: [{ name: 'SkillSet', attrs: { id: '1', title: 'Default' }, children: groups }]
			},
			{
				name: 'Items',
				attrs: { activeItemSet: '1' },
				children: [...items, { name: 'ItemSet', attrs: { id: '1', title: 'Default' }, children: slots }]
			},
			{
				name: SECTION,
				attrs: {},
				// JSON escapes every other character XML cannot store.
				children: [
					JSON.stringify({ build: native, kept, mapped } satisfies Planner).replace(
						/[￾￿]/g,
						char => `\\u${char.charCodeAt(0).toString(16)}`
					)
				]
			}
		]
	}
	const xml = serializeXml(root)
	const build = normalize(load(xml), xml)
	return { ...build, warnings: [...build.warnings, ...warnings] }
}
