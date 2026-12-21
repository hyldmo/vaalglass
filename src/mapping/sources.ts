import type { BuildEdit, NormalizedBuild } from '../../workers/src/build'
import { engineOptions } from '../../workers/src/combat/service'
import type { Calculator } from '../../workers/src/engine'
import { OLD_CALCULATOR, skillSets } from './loot'

/**
 * Explains attributes, attribute requirements and resistances by source on each weapon set with an enabled skill, in one
 * calculator job. When a set misses an attribute requirement, it suggests the fewest changes to allocated attribute
 * travel nodes that PoB confirms on every set, as `attribute` build edits.
 */
export async function statSources(
	{ build, options }: { build: NormalizedBuild; options?: Parameters<typeof engineOptions>[1] },
	calculate: Calculator
) {
	const active = build.itemSets.find(set => set.id === build.active.items)?.weaponSet || 1
	const found = skillSets(build)
	const sets = found.length ? found : [{ weaponSet: active, skill: build.mainSkill?.index }]
	const main = sets.find(entry => entry.weaponSet === active) ?? sets[0]
	const [result] = await calculate([
		{
			...engineOptions(build, {
				clean: false,
				...options,
				build: build.xml,
				weapon_set: main.weaponSet,
				skill: main.skill
			}),
			sources: { sets }
		}
	])
	if (!result.sources) throw new Error(OLD_CALCULATOR)
	const { note, suggestion } = result.sources
	return {
		// Sets the build cannot use are left out.
		sets: result.sources.sets.filter(entry => !/is not available/.test(entry.error ?? '')),
		note: note ?? null,
		suggestion: suggestion && {
			...suggestion,
			edits: suggestion.changes.map(
				(change): BuildEdit => ({
					op: 'attribute',
					id: build.active.tree,
					node: change.node,
					attribute: change.to.toLowerCase() as 'strength' | 'dexterity' | 'intelligence'
				})
			)
		},
		skill: result.skill,
		weaponSet: result.weaponSet,
		version: result.version,
		assumptions: result.assumptions,
		unsupported: result.unsupported
	}
}
