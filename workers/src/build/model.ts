import { z } from 'zod'
import { decodeContent, encodeCode, MAX_XML_BYTES } from './codec'
import { BuildError, elements, ensure, first, parseXml, serializeXml, textOf, type XmlElement } from './xml'

export interface Gem {
	name: string
	gemId: string
	skillId: string
	level: number
	quality: number
	enabled: boolean
	support: boolean
}
export interface SkillGroup {
	label: string
	slot: string
	source: string
	enabled: boolean
	includeInFullDPS: boolean
	weaponSets: number[]
	gems: Gem[]
}
export interface Item {
	slot: string
	itemId: string
	name: string
	base: string
	rarity: string
	text: string
}
export interface TreeSet {
	id: string
	title: string
	treeVersion: string
	classId: string
	ascendClassId: string
	secondaryAscendClassId: string
	ascendancyId: string
	nodes: string[]
	weaponSets: Record<string, string[]>
	masteries: Record<string, string>
	notes: Record<string, string>
	overrides: { strength: string[]; dexterity: string[]; intelligence: string[]; variants: Record<string, string> }
	jewels: { nodeId: string; itemId: string; name: string; text: string }[]
}
export interface SkillSet {
	id: string
	title: string
	groups: SkillGroup[]
}
export interface ItemSet {
	id: string
	title: string
	weaponSet: number
	items: Item[]
}
export type ConfigValue = boolean | number | string
export interface ConfigSet {
	id: string
	title: string
	inputs: Record<string, ConfigValue>
}

/** A Path of Building 2 build. `xml` always contains every edit and every section Vaalglass does not model. */
export interface NormalizedBuild {
	xml: string
	notes: string
	className: string
	ascendancy: string
	level: number
	treeVersion: string
	/** Allocated nodes, skills and items of the active sets. */
	nodes: string[]
	skills: { name: string; supports: string[]; enabled: boolean }[]
	items: Item[]
	mainSkill: { index: number; name: string } | null
	config: Record<string, ConfigValue>
	/** Values saved in the file by Path of Building. They are not a fresh calculation. */
	stats: Record<string, number>
	active: { tree: string; skills: string; items: string; config: string }
	treeSets: TreeSet[]
	skillSets: SkillSet[]
	itemSets: ItemSet[]
	configSets: ConfigSet[]
	sections: string[]
	warnings: string[]
}

export type Kind = 'tree' | 'skills' | 'items' | 'config'
const KINDS: Record<Kind, { section: string; set: string; active: string; legacy: string[]; label: string }> = {
	tree: { section: 'Tree', set: 'Spec', active: 'activeSpec', legacy: [], label: 'tree' },
	skills: { section: 'Skills', set: 'SkillSet', active: 'activeSkillSet', legacy: ['Skill'], label: 'skill' },
	items: {
		section: 'Items',
		set: 'ItemSet',
		active: 'activeItemSet',
		legacy: ['Slot', 'SocketIdURL'],
		label: 'item'
	},
	config: {
		section: 'Config',
		set: 'ConfigSet',
		active: 'activeConfigSet',
		legacy: ['Input', 'Placeholder'],
		label: 'config'
	}
}

/**
 * Classes by Path of Building integer ID, with ascendancy names and internal IDs in tree order.
 * From PoB2 v0.27.0 TreeData/1_0/tree.lua. A tree set stores them as classInternalId and ascendancyInternalId.
 */
export const CLASSES = [
	{
		name: 'Witch',
		id: 1,
		ascendancies: [
			['Infernalist', 'Witch1'],
			['Blood Mage', 'Witch2'],
			['Lich', 'Witch3'],
			['Abyssal Lich', 'Witch3b']
		]
	},
	{
		name: 'Ranger',
		id: 2,
		ascendancies: [
			['Deadeye', 'Ranger1'],
			['Pathfinder', 'Ranger3']
		]
	},
	{
		name: 'Duelist',
		id: 3,
		ascendancies: [
			['Master at Arms', 'Duelist1'],
			['Knight', 'Duelist2']
		]
	},
	{
		name: 'Shadow',
		id: 4,
		ascendancies: [
			['Assassin', 'Shadow1'],
			['Infiltrator', 'Shadow2']
		]
	},
	{
		name: 'Warrior',
		id: 6,
		ascendancies: [
			['Titan', 'Warrior1'],
			['Warbringer', 'Warrior2'],
			['Smith of Kitava', 'Warrior3']
		]
	},
	{
		name: 'Sorceress',
		id: 7,
		ascendancies: [
			['Stormweaver', 'Sorceress1'],
			['Chronomancer', 'Sorceress2'],
			['Disciple of Varashta', 'Sorceress3']
		]
	},
	{
		name: 'Huntress',
		id: 8,
		ascendancies: [
			['Amazon', 'Huntress1'],
			['Spirit Walker', 'Huntress2'],
			['Ritualist', 'Huntress3']
		]
	},
	{
		name: 'Mercenary',
		id: 9,
		ascendancies: [
			['Tactician', 'Mercenary1'],
			['Witchhunter', 'Mercenary2'],
			['Gemling Legionnaire', 'Mercenary3']
		]
	},
	{
		name: 'Monk',
		id: 10,
		ascendancies: [
			['Martial Artist', 'Monk1'],
			['Invoker', 'Monk2'],
			['Acolyte of Chayula', 'Monk3']
		]
	},
	{
		name: 'Druid',
		id: 11,
		ascendancies: [
			['Oracle', 'Druid1'],
			['Shaman', 'Druid2']
		]
	}
] as const

function findClass(className: string, ascendancy?: string | null) {
	const same = (a: string, b: string) => a.toLowerCase() === b.trim().toLowerCase()
	const entry = CLASSES.find(item => same(item.name, className))
	if (!entry) throw new BuildError(`Unknown class ${className}. Choose ${CLASSES.map(item => item.name).join(', ')}.`)
	if (!ascendancy) return { entry, index: 0, name: 'None', internalId: '' }
	const index = entry.ascendancies.findIndex(([name]) => same(name, ascendancy))
	if (index < 0)
		throw new BuildError(
			`${entry.name} has no ascendancy ${ascendancy}. Choose ${entry.ascendancies.map(([name]) => name).join(', ')}.`
		)
	const [name, internalId] = entry.ascendancies[index]
	return { entry, index: index + 1, name, internalId }
}

/** Class and ascendancy names of a tree set, from its class ID and ascendancy internal ID. Empty when unknown. */
export function treeClass(tree: Partial<Pick<TreeSet, 'classId' | 'ascendancyId'>>) {
	const entry =
		CLASSES.find(item => item.ascendancies.some(([, value]) => value === tree.ascendancyId)) ??
		CLASSES.find(item => String(item.id) === tree.classId)
	const ascendancy = entry?.ascendancies.find(([, value]) => value === tree.ascendancyId)?.[0]
	return { className: entry?.name ?? '', ascendancy: ascendancy ?? '' }
}

function classOf(spec: XmlElement) {
	const classId = spec.attrs.classInternalId ?? spec.attrs.classId
	const names = treeClass({ classId, ascendancyId: spec.attrs.ascendancyInternalId })
	return [names.className || `class ${classId ?? 'unknown'}`, names.ascendancy || spec.attrs.ascendancyInternalId]
		.filter(Boolean)
		.join(' ')
}

// XML 1.0 cannot store these characters, even escaped.
// biome-ignore lint/suspicious/noControlCharactersInRegex: The pattern exists to reject control characters.
const unstorable = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/
const text = (max: number) =>
	z
		.string()
		.max(max)
		.refine(value => !unstorable.test(value), 'Text contains characters a build file cannot store.')
const setId = z.string().regex(/^\d{1,4}$/)
const kind = z.enum(['tree', 'skills', 'items', 'config'])
const nodeId = z.string().regex(/^\d{1,7}$/)
const nodeList = z.array(nodeId).max(2000)

export const skillGroupInput = z.object({
	label: text(100).default(''),
	slot: text(64).default(''),
	enabled: z.boolean().default(true),
	includeInFullDPS: z.boolean().optional(),
	weaponSets: z.array(z.number().int().min(1).max(3)).max(3).default([1, 2, 3]),
	gems: z
		.array(
			z.object({
				name: text(100).trim().min(1),
				level: z.number().int().min(1).max(40).default(20),
				quality: z.number().int().min(0).max(40).default(0),
				enabled: z.boolean().default(true)
			})
		)
		.max(20)
})

export const buildEdit = z.discriminatedUnion('op', [
	z.object({ op: z.literal('notes'), text: text(MAX_XML_BYTES) }),
	z.object({ op: z.literal('nodeNote'), id: setId, node: nodeId, text: text(MAX_XML_BYTES).nullable() }),
	z.object({
		op: z.literal('attribute'),
		id: setId,
		node: nodeId,
		attribute: z.enum(['strength', 'dexterity', 'intelligence']).nullable()
	}),
	z.object({ op: z.literal('variant'), id: setId, node: nodeId, effect: nodeId.nullable() }),
	z.object({
		op: z.literal('gem'),
		set: setId,
		group: z.number().int().positive(),
		index: z.number().int().positive(),
		name: text(100).trim().min(1),
		level: z.number().int().min(1).max(40).optional(),
		quality: z.number().int().min(0).max(40).optional()
	}),
	z.object({ op: z.literal('level'), level: z.number().int().min(1).max(100) }),
	z.object({ op: z.literal('activate'), kind, id: setId }),
	z.object({ op: z.literal('copySet'), kind, id: setId, title: text(100).optional() }),
	z.object({ op: z.literal('renameSet'), kind, id: setId, title: text(100) }),
	z.object({ op: z.literal('removeSet'), kind, id: setId }),
	z.object({
		op: z.literal('nodes'),
		id: setId,
		nodes: nodeList,
		weaponSets: z.partialRecord(z.enum(['1', '2', '3']), nodeList).optional()
	}),
	z.object({
		op: z.literal('group'),
		set: setId,
		index: z.number().int().min(1).optional(),
		group: skillGroupInput.nullable()
	}),
	z.object({ op: z.literal('mainSkill'), index: z.number().int().min(1) }),
	z.object({ op: z.literal('item'), set: setId, slot: text(64).trim().min(1), text: text(20_000).nullable() }),
	z.object({ op: z.literal('weaponSet'), set: setId, weaponSet: z.number().int().min(1).max(3) }),
	z.object({
		op: z.literal('config'),
		set: setId,
		// PoB quest options carry spaces and apostrophes, such as "questAct 3Jiquani's MachinariumBlackjaw".
		name: z.string().regex(/^[A-Za-z][\w ',-]{0,99}$/),
		value: z.union([z.boolean(), z.number().finite(), text(500)]).nullable()
	}),
	z
		.object({ op: z.literal('jewel'), id: setId, node: nodeId, text: text(20_000).nullable() })
		.describe('Set the item text of the jewel in an allocated jewel socket of a tree set, or null to empty it.'),
	z
		.object({
			op: z.literal('class'),
			id: setId,
			className: text(40).trim().min(1),
			ascendancy: text(40).trim().min(1).nullable()
		})
		.describe('Change the class and ascendancy of a tree set. Allocations stay. set_tree_class lists invalid ones.')
])
export type BuildEdit = z.infer<typeof buildEdit>

const ids = (value?: string): string[] => value?.match(/\d+/g) ?? []
const int = (value: string | undefined, fallback: number) => {
	const parsed = Number.parseInt(value ?? '', 10)
	return Number.isFinite(parsed) ? parsed : fallback
}
const isWeaponSet = (element: XmlElement) => /^WeaponSet\d$/.test(element.name)
const remove = (parent: XmlElement, child: XmlElement) => parent.children.splice(parent.children.indexOf(child), 1)

function listSets(root: XmlElement, kind: Kind) {
	const definition = KINDS[kind]
	const section = first(root, definition.section)
	const sets = elements(section, definition.set)
	if (kind === 'tree') return sets.map((element, index) => ({ id: String(index + 1), element }))
	if (sets.length) return sets.map((element, index) => ({ id: element.attrs.id ?? String(index + 1), element }))
	// Older files keep a single set's members directly in the section.
	return section && definition.legacy.some(name => first(section, name)) ? [{ id: '1', element: section }] : []
}

function activeSet(root: XmlElement, kind: Kind) {
	const sets = listSets(root, kind)
	const id = first(root, KINDS[kind].section)?.attrs[KINDS[kind].active]
	return sets.find(set => set.id === id) ?? sets[0]
}

function describe(item: XmlElement | undefined) {
	const text = item
		? textOf(item)
				.split('\n')
				.map(line => line.trim())
				.join('\n')
				.trim()
		: ''
	const lines = text.split('\n')
	const rarityLine = lines.findIndex(line => /^Rarity:/i.test(line))
	const rarity = rarityLine >= 0 ? lines[rarityLine].slice(7).trim().toUpperCase() : ''
	const name = lines[rarityLine + 1] ?? ''
	const next = lines[rarityLine + 2]
	const base = ['RARE', 'UNIQUE', 'RELIC'].includes(rarity) && next && !next.includes(':') ? next : name
	return { name, base, rarity, text }
}

function readGroups(set: XmlElement): SkillGroup[] {
	return elements(set, 'Skill')
		.filter(group => group.attrs.removed !== 'true')
		.map(group => {
			let hasActive = false
			const gems = elements(group, 'Gem').map(gem => {
				const id = gem.attrs.gemId || gem.attrs.skillId
				// Gems typed by hand have no IDs. Treat the first one as the active skill and the rest as supports.
				const support = group.attrs.plannerSkill === 'true' || !id ? hasActive : /support/i.test(id)
				if (!support) hasActive = true
				return {
					name: gem.attrs.nameSpec || gem.attrs.skillId || '',
					gemId: gem.attrs.gemId ?? '',
					skillId: gem.attrs.skillId ?? '',
					level: int(gem.attrs.level, 1),
					quality: int(gem.attrs.quality, 0),
					enabled: gem.attrs.enabled !== 'false',
					support
				}
			})
			return {
				label: group.attrs.label ?? '',
				slot: group.attrs.slot ?? '',
				source: group.attrs.source ?? '',
				enabled: group.attrs.enabled === 'true' || group.attrs.active === 'true',
				includeInFullDPS: group.attrs.includeInFullDPS === 'true',
				weaponSets: [1, 2, 3].filter(set => group.attrs[`set${set}`] !== 'false'),
				gems
			}
		})
}

const groupName = (group: SkillGroup | undefined) =>
	group?.gems.find(gem => !gem.support)?.name || group?.label || group?.slot || ''

export function normalize(root: XmlElement, xml: string): NormalizedBuild {
	const build = first(root, 'Build')
	const warnings: string[] = []
	const items = new Map(elements(first(root, 'Items'), 'Item').map(item => [item.attrs.id, item]))

	const treeSets = listSets(root, 'tree').map(({ id, element }): TreeSet => {
		// An empty list is a fresh tree. Path of Building allocates the class start itself.
		if (element.attrs.nodes === undefined) warnings.push(`Tree set ${id} has no node list.`)
		const attributes = first(first(element, 'Overrides'), 'AttributeOverride')?.attrs
		return {
			id,
			title: element.attrs.title ?? '',
			treeVersion: element.attrs.treeVersion ?? '',
			classId: element.attrs.classId ?? '',
			ascendClassId: element.attrs.ascendClassId ?? '',
			secondaryAscendClassId: element.attrs.secondaryAscendClassId ?? '',
			ascendancyId: element.attrs.ascendancyInternalId ?? '',
			nodes: ids(element.attrs.nodes),
			notes: Object.fromEntries(
				elements(first(element, 'Notes'), 'Note').map(note => [
					note.attrs.nodeId,
					textOf(note) || note.attrs.text || ''
				])
			),
			weaponSets: Object.fromEntries(
				elements(element)
					.filter(isWeaponSet)
					.map(set => [set.name.slice(9), ids(set.attrs.nodes)])
			),
			masteries: Object.fromEntries(
				[...(element.attrs.masteryEffects ?? '').matchAll(/\{(\d+),(\d+)\}/g)].map(([, node, effect]) => [
					node,
					effect
				])
			),
			overrides: {
				strength: ids(attributes?.strNodes),
				dexterity: ids(attributes?.dexNodes),
				intelligence: ids(attributes?.intNodes),
				variants: Object.fromEntries(
					elements(first(element, 'Overrides'), 'VariantOverride').map(override => [
						override.attrs.nodeId ?? '',
						override.attrs.effectId ?? ''
					])
				)
			},
			jewels: elements(first(element, 'Sockets'), 'Socket')
				.filter(socket => socket.attrs.itemId && socket.attrs.itemId !== '0')
				.map(socket => {
					const { name, text } = describe(items.get(socket.attrs.itemId))
					return { nodeId: socket.attrs.nodeId ?? '', itemId: socket.attrs.itemId, name, text }
				})
		}
	})

	const skillSets = listSets(root, 'skills').map(({ id, element }) => ({
		id,
		title: element.attrs.title ?? '',
		groups: readGroups(element)
	}))

	const itemSets = listSets(root, 'items').map(({ id, element }): ItemSet => {
		const weaponSet = int(element.attrs.weaponSet, element.attrs.useSecondWeaponSet === 'true' ? 2 : 1)
		return {
			id,
			title: element.attrs.title ?? '',
			weaponSet,
			items: elements(element, 'Slot')
				.filter(slot => slot.attrs.itemId && slot.attrs.itemId !== '0')
				.map(slot => {
					const item = items.get(slot.attrs.itemId)
					if (!item) warnings.push(`Item set ${id}: ${slot.attrs.name} points to a missing item.`)
					return { slot: slot.attrs.name ?? '', itemId: slot.attrs.itemId, ...describe(item) }
				})
		}
	})

	const configSets = listSets(root, 'config').map(({ id, element }) => ({
		id,
		title: element.attrs.title ?? '',
		inputs: Object.fromEntries(
			elements(element, 'Input').flatMap(({ attrs }): [string, ConfigValue][] => {
				if (!attrs.name) return []
				if (attrs.boolean !== undefined) return [[attrs.name, attrs.boolean === 'true']]
				if (attrs.number !== undefined && Number.isFinite(Number(attrs.number)))
					return [[attrs.name, Number(attrs.number)]]
				return attrs.string !== undefined ? [[attrs.name, attrs.string]] : []
			})
		)
	}))

	const active = {
		tree: activeSet(root, 'tree')?.id ?? '',
		skills: activeSet(root, 'skills')?.id ?? '',
		items: activeSet(root, 'items')?.id ?? '',
		config: activeSet(root, 'config')?.id ?? ''
	}
	const tree = treeSets.find(set => set.id === active.tree)
	const groups = skillSets.find(set => set.id === active.skills)?.groups ?? []
	const mainIndex = int(build?.attrs.mainSocketGroup, 1)
	const ascendancy = build?.attrs.ascendClassName ?? ''

	return {
		xml,
		notes: elements(root, 'Notes').map(textOf).join('\n'),
		className: build?.attrs.className ?? '',
		ascendancy: ascendancy === 'None' ? '' : ascendancy,
		level: int(build?.attrs.level, 1),
		treeVersion: tree?.treeVersion ?? '',
		nodes: tree?.nodes ?? [],
		skills: groups.flatMap(group => {
			const supports = group.gems.filter(gem => gem.support && gem.enabled).map(gem => gem.name)
			return group.gems
				.filter(gem => !gem.support)
				.map(gem => ({ name: gem.name, supports, enabled: group.enabled && gem.enabled }))
		}),
		items: itemSets.find(set => set.id === active.items)?.items ?? [],
		mainSkill: groups[mainIndex - 1] ? { index: mainIndex, name: groupName(groups[mainIndex - 1]) } : null,
		config: configSets.find(set => set.id === active.config)?.inputs ?? {},
		stats: Object.fromEntries(
			elements(build, 'PlayerStat').flatMap(({ attrs }) =>
				attrs.stat && Number.isFinite(Number(attrs.value)) ? [[attrs.stat, Number(attrs.value)]] : []
			)
		),
		active,
		treeSets,
		skillSets,
		itemSets,
		configSets,
		sections: elements(root).map(section => section.name),
		warnings
	}
}

export function load(xml: string) {
	if (xml.length > MAX_XML_BYTES || new TextEncoder().encode(xml).length > MAX_XML_BYTES)
		throw new BuildError('The build is too large.')
	const root = parseXml(xml)
	if (root.name === 'PathOfBuilding')
		throw new BuildError('This is a Path of Exile 1 build. Vaalglass reads Path of Building 2 builds.')
	if (root.name !== 'PathOfBuilding2') throw new BuildError('This XML is not a Path of Building 2 build.')
	return root
}

/** Finds a set for editing. Moves legacy members into a set element and creates a first set when none exists. */
function editSet(root: XmlElement, kind: Kind, id: string) {
	const definition = KINDS[kind]
	const section = ensure(root, definition.section)
	if (kind !== 'tree' && !first(section, definition.set)) {
		const members = elements(section).filter(child => definition.legacy.includes(child.name))
		if (members.length || id === '1') {
			section.children = section.children.filter(child => typeof child === 'string' || !members.includes(child))
			const attrs: Record<string, string> = { id: '1', title: 'Default' }
			if (kind === 'items')
				attrs.weaponSet = section.attrs.weaponSet ?? (section.attrs.useSecondWeaponSet === 'true' ? '2' : '1')
			section.children.push({ name: definition.set, attrs, children: members })
			section.attrs[definition.active] ??= '1'
		}
	}
	const sets = listSets(root, kind)
	const set = sets.find(entry => entry.id === id)?.element
	if (!set) throw new BuildError(`There is no ${definition.label} set ${id}.`)
	return { section, set, sets, isActive: activeSet(root, kind)?.element === set }
}

function countReferences(element: XmlElement, itemId: string): number {
	return elements(element).reduce(
		(count, child) =>
			count + (child.name !== 'Item' && child.attrs.itemId === itemId ? 1 : 0) + countReferences(child, itemId),
		0
	)
}

function setGroup(root: XmlElement, edit: Extract<BuildEdit, { op: 'group' }>) {
	const { set, isActive } = editSet(root, 'skills', edit.set)
	const groups = elements(set, 'Skill').filter(group => group.attrs.removed !== 'true')
	const target = edit.index ? groups[edit.index - 1] : undefined
	if (edit.index && !target) throw new BuildError(`Skill set ${edit.set} has no group ${edit.index}.`)
	const build = ensure(root, 'Build')
	if (!edit.group) {
		if (!(target && edit.index)) throw new BuildError('Choose a skill group to remove.')
		remove(set, target)
		const main = int(build.attrs.mainSocketGroup, 1)
		if (isActive && main >= edit.index) build.attrs.mainSocketGroup = String(main === edit.index ? 1 : main - 1)
		return
	}
	const input = edit.group
	let group = target
	if (!group) {
		group = {
			name: 'Skill',
			attrs: { includeInFullDPS: 'false', mainActiveSkill: '1', mainActiveSkillCalcs: '1' },
			children: []
		}
		const last = groups.at(-1)
		set.children.splice(last ? set.children.indexOf(last) + 1 : set.children.length, 0, group)
	}
	group.attrs.label = input.label
	if (input.slot) group.attrs.slot = input.slot
	else delete group.attrs.slot
	group.attrs.enabled = String(input.enabled)
	if (input.includeInFullDPS !== undefined) group.attrs.includeInFullDPS = String(input.includeInFullDPS)
	for (const weaponSet of [1, 2, 3]) group.attrs[`set${weaponSet}`] = String(input.weaponSets.includes(weaponSet))
	const previous = elements(group, 'Gem')
	const kept = new Set<XmlElement>()
	const gems = input.gems.map(gem => {
		// Keeping the matching element keeps its game IDs and stat-set choices.
		const match = previous.find(old => !kept.has(old) && (old.attrs.nameSpec || old.attrs.skillId) === gem.name)
		const element = match ?? {
			name: 'Gem',
			attrs: { nameSpec: gem.name, enableGlobal1: 'true', enableGlobal2: 'false', count: '1' },
			children: []
		}
		kept.add(element)
		element.attrs.level = String(gem.level)
		element.attrs.quality = String(gem.quality)
		element.attrs.enabled = String(gem.enabled)
		return element
	})
	group.children = [...elements(group).filter(child => child.name !== 'Gem'), ...gems]
}

/** Adds an item element after the last item with the next free ID, and returns that ID. */
function addItem(root: XmlElement, item: XmlElement) {
	const section = ensure(root, 'Items')
	const items = elements(section, 'Item')
	item.attrs.id = String(Math.max(0, ...items.map(entry => int(entry.attrs.id, 0))) + 1)
	const last = items.at(-1)
	section.children.splice(last ? section.children.indexOf(last) + 1 : 0, 0, item)
	return item.attrs.id
}

/** Stores item text for a slot or socket and returns its item ID. Reuses the current item when nothing else uses it. */
function putItem(root: XmlElement, currentId: string | undefined, raw: string) {
	const text = raw.trim()
	if (!text) throw new BuildError('Paste the item text, or clear the slot.')
	const current = elements(first(root, 'Items'), 'Item').find(item => item.attrs.id === currentId)
	if (current && describe(current).text === text) return current.attrs.id
	const item =
		current && countReferences(root, current.attrs.id) === 1 ? current : { name: 'Item', attrs: {}, children: [] }
	if (item === current) {
		for (const key of Object.keys(item.attrs)) if (key.startsWith('variant')) delete item.attrs[key]
	} else addItem(root, item)
	item.children = [`\n${text}\n`]
	return item.attrs.id
}

function setItem(root: XmlElement, edit: Extract<BuildEdit, { op: 'item' }>) {
	const { set } = editSet(root, 'items', edit.set)
	let slot = elements(set, 'Slot').find(entry => entry.attrs.name === edit.slot)
	if (edit.text === null) {
		if (slot) remove(set, slot)
		return
	}
	const itemId = putItem(root, slot?.attrs.itemId, edit.text)
	if (!slot) {
		slot = { name: 'Slot', attrs: { name: edit.slot, itemPbURL: '' }, children: [] }
		set.children.push(slot)
	}
	slot.attrs.itemId = itemId
}

function setJewel(root: XmlElement, edit: Extract<BuildEdit, { op: 'jewel' }>) {
	const { set } = editSet(root, 'tree', edit.id)
	const socket = elements(first(set, 'Sockets'), 'Socket').find(entry => entry.attrs.nodeId === edit.node)
	if (edit.text === null) {
		if (socket) remove(first(set, 'Sockets'), socket)
		return
	}
	if (!ids(set.attrs.nodes).includes(edit.node))
		throw new BuildError(`Node ${edit.node} is not allocated in tree ${edit.id}.`)
	const itemId = putItem(root, socket?.attrs.itemId, edit.text)
	if (socket) socket.attrs.itemId = itemId
	else ensure(set, 'Sockets').children.push({ name: 'Socket', attrs: { nodeId: edit.node, itemId }, children: [] })
}

function setClass(root: XmlElement, edit: Extract<BuildEdit, { op: 'class' }>) {
	const { set, isActive } = editSet(root, 'tree', edit.id)
	const { entry, index, name, internalId } = findClass(edit.className, edit.ascendancy)
	Object.assign(set.attrs, {
		classId: String(entry.id),
		ascendClassId: String(index),
		classInternalId: String(entry.id),
		ascendancyInternalId: internalId
	})
	// The legacy URL encodes the old class, and Path of Building rewrites it on save.
	set.children = set.children.filter(child => typeof child === 'string' || child.name !== 'URL')
	if (isActive) Object.assign(ensure(root, 'Build').attrs, { className: entry.name, ascendClassName: name })
}

function applyEdit(root: XmlElement, edit: BuildEdit) {
	switch (edit.op) {
		case 'notes': {
			if (elements(root, 'Notes').length > 1)
				throw new BuildError('This file has multiple Notes sections. Edit its XML to choose one.')
			const notes = ensure(root, 'Notes')
			if (elements(notes).length)
				throw new BuildError('This file has structured notes. Edit its XML to preserve them.')
			notes.children = [edit.text]
			return
		}
		case 'nodeNote': {
			const { set } = editSet(root, 'tree', edit.id)
			const notes = ensure(set, 'Notes')
			const old = elements(notes, 'Note').find(note => note.attrs.nodeId === edit.node)
			if (old) remove(notes, old)
			if (edit.text !== null)
				notes.children.push({ name: 'Note', attrs: { nodeId: edit.node }, children: [edit.text] })
			return
		}
		case 'attribute':
		case 'variant': {
			const { set } = editSet(root, 'tree', edit.id)
			if (!ids(set.attrs.nodes).includes(edit.node))
				throw new BuildError(`Node ${edit.node} is not allocated in tree ${edit.id}.`)
			const overrides = ensure(set, 'Overrides')
			if (edit.op === 'attribute') {
				const attrs = ensure(overrides, 'AttributeOverride')
				for (const key of ['strNodes', 'dexNodes', 'intNodes']) {
					const list = ids(attrs.attrs[key]).filter(node => node !== edit.node)
					if (edit.attribute?.startsWith(key.slice(0, 3))) list.push(edit.node)
					attrs.attrs[key] = list.join(',')
				}
				for (const other of elements(attrs, 'other')) if (other.attrs.id === edit.node) remove(attrs, other)
			} else {
				const current = elements(overrides, 'VariantOverride').find(e => e.attrs.nodeId === edit.node)
				if (current) remove(overrides, current)
				if (edit.effect) {
					overrides.children.push({
						name: 'VariantOverride',
						attrs: { nodeId: edit.node, effectId: edit.effect },
						children: []
					})
				}
			}
			return
		}
		case 'gem': {
			const { set } = editSet(root, 'skills', edit.set)
			const group = elements(set, 'Skill').filter(g => g.attrs.removed !== 'true')[edit.group - 1]
			const gem = elements(group, 'Gem')[edit.index - 1]
			if (!gem) throw new BuildError('Choose an existing group and gem index, both starting at 1.')
			if (gem.attrs.nameSpec !== edit.name) {
				for (const key of ['gemId', 'skillId', 'variantId']) delete gem.attrs[key]
				gem.attrs.nameSpec = edit.name
			}
			if (edit.level !== undefined) gem.attrs.level = String(edit.level)
			if (edit.quality !== undefined) gem.attrs.quality = String(edit.quality)
			return
		}
		case 'level': {
			const build = ensure(root, 'Build')
			build.attrs.level = String(edit.level)
			build.attrs.characterLevelAutoMode = 'false'
			return
		}
		case 'activate': {
			const { section } = editSet(root, edit.kind, edit.id)
			section.attrs[KINDS[edit.kind].active] = edit.id
			return
		}
		case 'copySet': {
			const { section, set, sets } = editSet(root, edit.kind, edit.id)
			const copy = structuredClone(set)
			const id =
				edit.kind === 'tree'
					? String(sets.length + 1)
					: String(Math.max(...sets.map(entry => int(entry.id, 0))) + 1)
			if (edit.kind !== 'tree') copy.attrs.id = id
			copy.attrs.title = edit.title?.trim() || `${set.attrs.title || `Set ${edit.id}`} copy`
			const last = sets.at(-1)?.element
			section.children.splice(last ? section.children.indexOf(last) + 1 : section.children.length, 0, copy)
			section.attrs[KINDS[edit.kind].active] = id
			return
		}
		case 'renameSet':
			editSet(root, edit.kind, edit.id).set.attrs.title = edit.title
			return
		case 'removeSet': {
			const { section, set, sets } = editSet(root, edit.kind, edit.id)
			if (sets.length === 1) throw new BuildError('A build needs at least one set of each kind.')
			const attr = KINDS[edit.kind].active
			const current = section.attrs[attr]
			remove(section, set)
			if (edit.kind === 'tree') {
				const active = int(current, 1)
				const removed = int(edit.id, 1)
				section.attrs[attr] = String(active === removed ? 1 : active > removed ? active - 1 : active)
			} else if (current === edit.id || current === undefined)
				section.attrs[attr] = listSets(root, edit.kind)[0].id
			return
		}
		case 'nodes': {
			const { set } = editSet(root, 'tree', edit.id)
			const weaponSets = {
				...Object.fromEntries(
					elements(set)
						.filter(isWeaponSet)
						.map(entry => [entry.name.slice(9), ids(entry.attrs.nodes)])
				),
				...edit.weaponSets
			}
			// Weapon-set allocations are a subset of the allocated nodes.
			const nodes = [
				...new Set([...edit.nodes, ...(edit.weaponSets ? Object.values(edit.weaponSets).flat() : [])])
			]
			set.attrs.nodes = nodes.join(',')
			// The legacy URL would describe the old allocation, and Path of Building rewrites it on save.
			set.children = set.children.filter(child => typeof child === 'string' || child.name !== 'URL')
			for (const [weaponSet, list] of Object.entries(weaponSets).sort()) {
				const allocated = (list ?? []).filter(node => nodes.includes(node))
				const name = `WeaponSet${weaponSet}`
				const existing = first(set, name)
				if (allocated.length) ensure(set, name).attrs.nodes = allocated.join(',')
				else if (existing) remove(set, existing)
			}
			return
		}
		case 'group':
			return setGroup(root, edit)
		case 'mainSkill': {
			const set = activeSet(root, 'skills')
			const count = set ? readGroups(set.element).length : 0
			if (edit.index > count) throw new BuildError(`The active skill set has no group ${edit.index}.`)
			ensure(root, 'Build').attrs.mainSocketGroup = String(edit.index)
			return
		}
		case 'item':
			return setItem(root, edit)
		case 'weaponSet': {
			const { section, set, isActive } = editSet(root, 'items', edit.set)
			for (const element of isActive ? [set, section] : [set]) {
				element.attrs.weaponSet = String(edit.weaponSet)
				delete element.attrs.useSecondWeaponSet
			}
			return
		}
		case 'config': {
			const { set } = editSet(root, 'config', edit.set)
			const input = elements(set, 'Input').find(entry => entry.attrs.name === edit.name)
			if (edit.value === null) {
				if (input) remove(set, input)
				return
			}
			const element = input ?? { name: 'Input', attrs: { name: edit.name }, children: [] }
			if (!input) set.children.push(element)
			delete element.attrs.boolean
			delete element.attrs.number
			delete element.attrs.string
			element.attrs[typeof edit.value] = String(edit.value)
			return
		}
		case 'jewel':
			return setJewel(root, edit)
		case 'class':
			return setClass(root, edit)
	}
}

function finish(root: XmlElement) {
	const output = serializeXml(root)
	if (new TextEncoder().encode(output).length > MAX_XML_BYTES)
		throw new BuildError('This edit would make the build too large to reimport.')
	return normalize(root, output)
}

export function editBuild(xml: string, edits: BuildEdit[]) {
	const root = load(xml)
	for (const edit of edits) applyEdit(root, edit)
	return finish(root)
}

const sameTree = (a?: string, b?: string) => (a ?? '').replaceAll('.', '_') === (b ?? '').replaceAll('.', '_')

/**
 * Copies a set from build `from` into build `xml` as a new set, and leaves the active sets as they are.
 * An item set brings its items and a tree set its socketed jewels, each under a new item ID.
 */
export function copySetFrom(xml: string, from: string, kind: Kind, id: string, title?: string) {
	const root = load(xml)
	const source = load(from)
	const definition = KINDS[kind]
	if (!listSets(source, kind).some(set => set.id === id))
		throw new BuildError(`The other build has no ${definition.label} set ${id}.`)
	// editSet moves a legacy set's members into a set element on this private copy.
	const { set: original } = editSet(source, kind, id)
	const copy = structuredClone(original)
	const warnings: string[] = []
	const activeTree = activeSet(root, 'tree')?.element
	if (kind === 'tree' && activeTree) {
		if (!sameTree(activeTree.attrs.treeVersion, copy.attrs.treeVersion))
			warnings.push(
				`The copied tree uses tree version ${copy.attrs.treeVersion || 'unknown'}, but the active tree uses ${activeTree.attrs.treeVersion || 'unknown'}.`
			)
		if (classOf(copy) !== classOf(activeTree))
			warnings.push(`The copied tree is for ${classOf(copy)}, but the active tree is for ${classOf(activeTree)}.`)
	}

	const section = ensure(root, definition.section)
	if (listSets(root, kind)[0]?.element === section) editSet(root, kind, '1')
	const sets = listSets(root, kind)
	const newId =
		kind === 'tree' ? String(sets.length + 1) : String(Math.max(0, ...sets.map(entry => int(entry.id, 0))) + 1)
	if (kind !== 'tree') copy.attrs.id = newId
	copy.attrs.title = title?.trim() || original.attrs.title || `Set ${id}`
	const last = sets.at(-1)?.element
	section.children.splice(last ? section.children.indexOf(last) + 1 : section.children.length, 0, copy)
	// A file without the attribute uses its first set. Name that set, so the copy does not become active.
	section.attrs[definition.active] ??= sets[0]?.id ?? newId

	const items = new Map(elements(first(source, 'Items'), 'Item').map(item => [item.attrs.id, item]))
	const copied = new Map<string, string>()
	const references =
		kind === 'items' ? elements(copy, 'Slot') : kind === 'tree' ? elements(first(copy, 'Sockets'), 'Socket') : []
	for (const reference of references) {
		const old = reference.attrs.itemId
		if (!old || old === '0') continue
		const item = items.get(old)
		if (!item)
			warnings.push(`${reference.attrs.name ?? `Socket ${reference.attrs.nodeId}`} pointed to a missing item.`)
		const next = item && (copied.get(old) ?? addItem(root, structuredClone(item)))
		if (next) copied.set(old, next)
		reference.attrs.itemId = next ?? '0'
	}

	const build = finish(root)
	const all = { tree: build.treeSets, skills: build.skillSets, items: build.itemSets, config: build.configSets }
	return { build, copied: all[kind].find(set => set.id === newId)!, warnings }
}

/** A minimal Path of Building 2 build with one empty set of each kind. */
export function newBuild(input: { className: string; ascendancy?: string | null; level: number; treeVersion: string }) {
	const { entry, index, name, internalId } = findClass(input.className, input.ascendancy)
	if (!(Number.isInteger(input.level) && input.level >= 1 && input.level <= 100))
		throw new BuildError('Choose a level from 1 to 100.')
	if (!/^\d+[._]\d+$/.test(input.treeVersion)) throw new BuildError('Use a tree version such as 1_0.')
	const set = (section: string, active: string, element: string, attrs: Record<string, string>): XmlElement => ({
		name: section,
		attrs: { [active]: '1' },
		children: [{ name: element, attrs: { ...attrs, title: 'Default' }, children: [] }]
	})
	return finish({
		name: 'PathOfBuilding2',
		attrs: {},
		children: [
			{
				name: 'Build',
				attrs: {
					level: String(input.level),
					targetVersion: '0_1',
					className: entry.name,
					ascendClassName: name,
					mainSocketGroup: '1',
					characterLevelAutoMode: 'false'
				},
				children: []
			},
			set('Tree', 'activeSpec', 'Spec', {
				treeVersion: input.treeVersion.replace('.', '_'),
				classId: String(entry.id),
				ascendClassId: String(index),
				classInternalId: String(entry.id),
				ascendancyInternalId: internalId,
				nodes: '',
				masteryEffects: ''
			}),
			set('Skills', 'activeSkillSet', 'SkillSet', { id: '1' }),
			set('Items', 'activeItemSet', 'ItemSet', { id: '1' }),
			set('Config', 'activeConfigSet', 'ConfigSet', { id: '1' })
		]
	})
}

export async function parseBuild(content: string): Promise<NormalizedBuild> {
	const xml = await decodeContent(content)
	return normalize(load(xml), xml)
}

export async function exportText(xml: string, format: 'xml' | 'code') {
	const build = normalize(load(xml), xml)
	const filename = buildFilename(build)
	return {
		format,
		content: format === 'xml' ? xml : await encodeCode(xml),
		filename: filename + (format === 'xml' ? '.xml' : '.txt'),
		omissions: [] as string[]
	}
}
export function buildFilename(build: NormalizedBuild) {
	return `${build.ascendancy || build.className || 'build'}-${build.level}`.replace(/[^\w.-]/g, '_')
}
