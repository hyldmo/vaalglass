import type { NormalizedBuild } from '../build/model'

export const elements = ['Fire', 'Cold', 'Lightning', 'Chaos'] as const
type Stats = Record<string, number>

/** Check an allocation in the 1.0 tree only, including passives specific to one weapon set. */
export function allocated(build: NormalizedBuild | undefined, node: string, weaponSet?: number) {
	if (!(build && /^1[._]0(?:[._]0)*$/.test(build.treeVersion) && build.nodes.includes(node))) return false
	const sets = build.treeSets.find(set => set.id === build.active.tree)?.weaponSets ?? {}
	const active = weaponSet ?? build.itemSets.find(set => set.id === build.active.items)?.weaponSet ?? 1
	return !Object.values(sets).some(nodes => nodes.includes(node)) || !!sets[active]?.includes(node)
}

export function mappingPlan(stats: Stats, build?: NormalizedBuild, weaponSet?: number) {
	const chaosInoculation = allocated(build, '56349', weaponSet)
	const resists = elements.flatMap(type => {
		const value = stats[`${type}Resist`]
		if (!Number.isFinite(value) || value < -200 || value > 90 || (type === 'Chaos' && chaosInoculation)) return []
		const over = stats[`${type}ResistOverCap`]
		const missing = stats[`Missing${type}Resist`]
		// PoB saves the capped value but can omit the maximum. Positive excess proves we're at the cap.
		const assumed = missing === undefined && !(over > 0)
		const cap = assumed ? Math.max(75, value) : Math.min(90, value + Math.max(0, missing ?? 0))
		const gap = Math.max(0, cap - value)
		return [{ type, value, cap, assumed, over, gap, lessDamage: gap ? (100 * gap) / (100 - value) : 0 }]
	})
	const gaps = resists
		.filter(row => row.gap > 0)
		.sort((a, b) => Number(a.type === 'Chaos') - Number(b.type === 'Chaos') || b.lessDamage - a.lessDamage)
	const hits = ['Physical', ...elements]
		.map(type => ({ type, value: stats[`${type}MaximumHitTaken`] }))
		.filter(row => Number.isFinite(row.value) && !(row.type === 'Chaos' && chaosInoculation))
		.sort((a, b) => a.value - b.value)
	const requirements = ['Strength', 'Dexterity', 'Intelligence'].flatMap(type => {
		const key = type.slice(0, 3)
		const gap = stats[`Req${key}`] - stats[key]
		return gap > 0 ? [{ type, gap }] : []
	})
	if (stats.SpiritUnreserved < 0) requirements.push({ type: 'Spirit', gap: -stats.SpiritUnreserved })
	const regen = stats.NetManaRegen ?? stats.ManaRegenRecovery
	const cost = stats.ManaPerSecondCost
	const mana = Number.isFinite(regen) && cost > 0 ? { cost, regen, balance: regen - cost } : null
	return { resists, gaps, hits, requirements, mana, chaosInoculation }
}
