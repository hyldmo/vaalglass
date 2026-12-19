import type { NormalizedBuild } from '../build/model'

export const elements = ['Fire', 'Cold', 'Lightning', 'Chaos'] as const
type Stats = Record<string, number>

/** The 1.0 tree's Chaos Inoculation allocation. One life alone doesn't establish immunity. */
function hasCI(build?: NormalizedBuild) {
	if (!(build && /^1[._]0(?:[._]0)*$/.test(build.treeVersion) && build.nodes.includes('56349'))) return false
	const sets = build.treeSets.find(set => set.id === build.active.tree)?.weaponSets ?? {}
	const active = build.itemSets.find(set => set.id === build.active.items)?.weaponSet ?? 1
	return !Object.values(sets).some(nodes => nodes.includes('56349')) || !!sets[active]?.includes('56349')
}

export function mappingPlan(stats: Stats, build?: NormalizedBuild) {
	const chaosInoculation = hasCI(build)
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
		.filter(row => Number.isFinite(row.value))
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
