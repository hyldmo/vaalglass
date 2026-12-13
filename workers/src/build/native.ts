import { treeId } from '../engine'
import type { Gem, NormalizedBuild } from './model'
import { buildFilename } from './model'

/** Path of Exile 2 Build Planner file, version 1: https://www.pathofexile.com/developer/docs/game */
export interface NativeBuild {
	name: string
	ascendancy?: string
	passives: (string | { id: string; weapon_set: number })[]
	skills: { id: string; support_skills?: string[] }[]
	inventory_slots: { inventory_id: string; unique_name?: string; additional_text?: string }[]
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

const markup = (text: string) => text.replace(/[<>{}]/g, '')

export function toNative(build: NormalizedBuild, options: NativeOptions = {}) {
	const omissions: string[] = []
	const tree = build.treeSets.find(set => set.id === build.active.tree)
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
	const passives: NativeBuild['passives'] = []
	let unmapped = 0
	for (const node of tree?.nodes ?? []) {
		const id = options.passiveIds?.[node]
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
	const skills: NativeBuild['skills'] = []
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
			const entry: NativeBuild['skills'][number] = { id }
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

	const inventory_slots: NativeBuild['inventory_slots'] = []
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

	const native: NativeBuild = {
		name: options.name?.trim() || `${build.ascendancy || build.className || 'Build'} level ${build.level}`,
		...(ascendancy && { ascendancy }),
		passives,
		skills,
		inventory_slots
	}
	return { native, omissions }
}

export function exportNative(
	build: NormalizedBuild,
	options: NativeOptions,
	ids: { tree: string; passiveIds: Record<string, string>; gemIds: [string, string][] } | null,
	requested = true
) {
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
