import { useEffect, useState } from 'react'
import type { ConfigValue, NormalizedBuild } from '../../workers/src/build'
import { engineOptions } from '../../workers/src/combat/service'
import { browserCalculator } from '../combat/local'
import { useBuild } from '../lib/build'

export type SkillStats = {
	bySkill: Map<number, Record<string, number>>
	/** Configuration options that PoB shows for the main skill, with the value it calculates with. */
	options?: Record<string, ConfigValue>
	pending: boolean
	error?: Error
}

// One PoB job takes several seconds and a few hundred MiB, so two run at once and each result shows as it lands.
const PARALLEL = 2
const DEBOUNCE_MS = 800
const idle: SkillStats = { bySkill: new Map(), pending: false }
// The last finished run, so returning to the page does not recalculate an unchanged build.
let last: { key: string; bySkill: SkillStats['bySkill']; options: SkillStats['options'] } | undefined

/** Fresh PoB output for every enabled skill group with an active gem, keyed by 1-based group index. */
export function useSkillStats(build: NormalizedBuild | null): SkillStats {
	const { revision } = useBuild()
	const [state, setState] = useState<SkillStats>(idle)
	// biome-ignore lint/correctness/useExhaustiveDependencies: The XML holds every input, so other build fields never change alone.
	useEffect(() => {
		const key = build && `${revision}\n${build.xml}`
		const groups = build?.skillSets.find(set => set.id === build.active.skills)?.groups ?? []
		const queue = groups
			.flatMap((group, at) =>
				group.enabled && group.gems.some(gem => !gem.support && gem.enabled) ? [at + 1] : []
			)
			.sort((a, b) => Number(b === build?.mainSkill?.index) - Number(a === build?.mainSkill?.index))
		if (!(build && key && queue.length)) {
			setState(idle)
			return
		}
		if (last?.key === key) {
			setState({ bySkill: last.bySkill, options: last.options, pending: false })
			return
		}
		// Keep the previous options until the main skill recalculates, so the Conditions tab does not jump after each edit.
		setState(previous => ({ bySkill: new Map(), options: previous.options, pending: true }))
		const controller = new AbortController()
		const calculate = browserCalculator(controller.signal, revision)
		const bySkill = new Map<number, Record<string, number>>()
		const main = queue[0]
		let options: SkillStats['options']
		async function next(): Promise<void> {
			const skill = queue.shift()
			if (skill === undefined || controller.signal.aborted || !build) return
			try {
				const [result] = await calculate([engineOptions(build, { build: build.xml, skill, clean: false })])
				bySkill.set(skill, result.stats)
				if (skill === main) options = result.options
				if (!controller.signal.aborted)
					setState(previous => ({
						bySkill: new Map(bySkill),
						options: skill === main ? options : previous.options,
						pending: true
					}))
			} catch (error) {
				// Nothing calculated yet means the calculator itself is unavailable. A later failure skips one skill.
				if (!bySkill.size) throw error
			}
			return next()
		}
		const timer = setTimeout(
			() =>
				Promise.all(Array.from({ length: PARALLEL }, next)).then(
					() => {
						if (controller.signal.aborted) return
						last = { key, bySkill, options }
						setState({ bySkill, options, pending: false })
					},
					(error: unknown) => {
						if (controller.signal.aborted) return
						controller.abort()
						setState({
							...idle,
							error: error instanceof Error ? error : new Error('Calculation failed.')
						})
					}
				),
			DEBOUNCE_MS
		)
		return () => {
			clearTimeout(timer)
			controller.abort()
		}
	}, [build?.xml, revision])
	return state
}
