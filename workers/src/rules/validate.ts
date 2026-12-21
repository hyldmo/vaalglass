import type { NormalizedBuild } from '../build'
import type { Entry } from '../catalog'
import type { Calculation } from '../engine'
import { analyzeTree, passiveGraph, treeVersionFinding } from './graph'

export type Finding = {
	severity: 'error' | 'warning' | 'info'
	code: string
	message: string
	evidence: string[]
}
export type Fit = 'compatible' | 'conflict' | 'ineffective' | 'unknown'

export const strings = (value: unknown) =>
	Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : undefined
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)
const lower = (values: string[]) => new Set(values.map(value => value.toLowerCase()))

export function lookup(entries: Entry[], kinds: Entry['kind'][], ref: string) {
	const name = ref.trim().toLowerCase()
	const pool = entries.filter(entry => kinds.includes(entry.kind))
	return (
		pool.find(entry => entry.id === ref || entry.fields.gameId === ref || entry.fields.skillId === ref) ??
		pool.find(entry => entry.name.toLowerCase() === name)
	)
}

const evidence = (...entries: Entry[]) => entries.map(entry => `${entry.id} (${entry.source})`)

// SkillType expressions from PoB2 v0.27.0, Modules/CalcTools.lua and Data/Global.lua.
function matches(expression: unknown, types: unknown, minion?: unknown) {
	if (!(Array.isArray(expression) && expression.length)) return false
	if (!Array.isArray(types)) return null
	const stack: boolean[] = []
	for (const value of expression) {
		if (!Number.isInteger(value)) return null
		if (value === 75) {
			if (!stack.length) return null
			stack.push(!stack.pop())
		} else if (value === 73 || value === 74) {
			if (stack.length < 2) return null
			const b = stack.pop(),
				a = stack.pop()
			stack.push(Boolean(value === 73 ? a || b : a && b))
		} else stack.push(types.includes(value) || (Array.isArray(minion) && minion.includes(value)))
	}
	return stack.includes(true)
}
function families(gem: Entry) {
	return strings(gem.fields.families) ?? (typeof gem.fields.family === 'string' ? [gem.fields.family] : [])
}
export function sharedFamily(a: Entry, b: Entry) {
	return families(a).find(id => families(b).includes(id))
}
export function supportFit(skill: Entry, support: Entry, chosen: Entry[]) {
	const requires = strings(support.fields.requires)
	const excludes = strings(support.fields.excludes)
	const tags = lower(skill.tags)
	const reasons: string[] = []
	let fit: Fit = 'compatible'
	const rules = support.fields
	const active = skill.fields
	const needed = rules.requireSkillTypes
	const effects = [active, ...(Array.isArray(active.additionalSkills) ? active.additionalSkills : [])]
	const checks = effects.map(effect => ({
		blocked: matches(rules.excludeSkillTypes, effect.skillTypes),
		allowed:
			Array.isArray(needed) && needed.length
				? matches(needed, effect.skillTypes, rules.ignoreMinionTypes ? undefined : effect.minionTypes)
				: true
	}))
	const { blocked, allowed } = checks.find(check => check.blocked === false && check.allowed === true) ?? checks[0]
	if (active.cannotBeSupported || (active.fromItem && (rules.supportGemsOnly || rules.fromItem))) {
		fit = 'conflict'
		reasons.push('This skill cannot receive the selected support from this source.')
	} else if (
		(blocked || allowed === false) &&
		active.additionalSkills === undefined &&
		active.skillId === 'WolfPouncePlayer'
	) {
		fit = 'unknown'
		reasons.push(
			'Pounce also grants a mark and a summon. This catalog lacks secondary effects. Check a connected PoB calculation.'
		)
	} else if (blocked) {
		fit = 'conflict'
		reasons.push('The skill matches an excluded skill type.')
	} else if (allowed === false) {
		fit = 'ineffective'
		reasons.push('The required skill type expression is not satisfied.')
	} else if (blocked === null || allowed === null) {
		fit = 'unknown'
		reasons.push('The skill type expression is incomplete.')
	} else if (!(requires || excludes || needed || rules.excludeSkillTypes))
		return { fit: 'unknown' as Fit, reasons: ['The catalog has no skill-type rules for it.'] }
	const excluded = (excludes ?? []).filter(tag => tags.has(tag.toLowerCase()))
	if (excluded.length) {
		fit = 'conflict'
		reasons.push(`It cannot support ${excluded.join(', ')} skills.`)
	}
	const lacking = (requires ?? []).filter(tag => !tags.has(tag.toLowerCase()))
	if (lacking.length) {
		if (fit === 'compatible') fit = 'ineffective'
		reasons.push(`It needs ${requires!.join(' and ')} skills. ${skill.name} is not ${lacking.join(' or ')}.`)
	}
	const twin = chosen.find(other => other.id !== support.id && sharedFamily(other, support))
	if (twin) {
		const family = sharedFamily(twin, support)
		fit = 'conflict'
		reasons.push(`${twin.name} is from the same ${String(family)} family.`)
	}
	if (fit === 'compatible' && (rules.isTrigger || support.tags.some(tag => tag.toLowerCase() === 'trigger'))) {
		if (active.actor === 'minion') {
			fit = 'conflict'
			reasons.push('Only the player can own this trigger.')
		} else if (active.actor !== 'player') {
			fit = 'unknown'
			reasons.push('Trigger ownership is not verified in this catalog.')
		}
	}
	return { fit, reasons }
}

export function checkSupports(entries: Entry[], skillRef: string, supportRefs: string[]) {
	const findings: Finding[] = []
	const skipped: string[] = []
	const skill = lookup(entries, ['spell'], skillRef)
	const resolved = supportRefs.map(ref => ({ ref, entry: lookup(entries, ['support'], ref) }))
	const chosen = resolved.flatMap(({ entry }) => (entry ? [entry] : []))
	for (const { ref } of resolved.filter(({ entry }) => !entry))
		skipped.push(`Support "${ref}" is not in this catalog.`)
	const seen = new Set<string>()
	for (const entry of chosen) {
		if (seen.has(entry.id))
			findings.push({
				severity: 'error',
				code: 'duplicate-support',
				message: `${entry.name} is listed more than once.`,
				evidence: evidence(entry)
			})
		seen.add(entry.id)
	}
	if (!skill) {
		skipped.push(`Skill "${skillRef}" is not in this catalog, so support rules were not checked.`)
		return { skill: null, supports: resolved.map(({ ref, entry }) => status(ref, entry)), findings, skipped }
	}
	const supports = resolved.map(({ ref, entry }) => {
		if (!entry) return status(ref)
		const { fit, reasons } = supportFit(skill, entry, chosen)
		if (fit === 'unknown') skipped.push(`${entry.name}: ${reasons.join(' ')}`)
		else if (fit !== 'compatible')
			findings.push({
				severity: fit === 'conflict' ? 'error' : 'warning',
				code: fit === 'conflict' ? 'incompatible-support' : 'ineffective-support',
				message: `${entry.name} with ${skill.name}: ${reasons.join(' ')}`,
				evidence: evidence(skill, entry)
			})
		return { ...status(ref, entry), fit, reasons }
	})
	return { skill: { id: skill.id, name: skill.name, tags: skill.tags }, supports, findings, skipped }
}

function status(ref: string, entry?: Entry) {
	return entry
		? { ref, id: entry.id, name: entry.name, fit: 'unknown' as Fit, reasons: [] as string[] }
		: { ref, id: null, name: null, fit: 'unknown' as Fit, reasons: ['Not in this catalog.'] }
}

export function supportCandidates(entries: Entry[], skillRef: string, supportRefs: string[]) {
	const skill = lookup(entries, ['spell'], skillRef)
	const chosen = supportRefs.flatMap(ref => lookup(entries, ['support'], ref) ?? [])
	return entries
		.filter(entry => entry.kind === 'support')
		.map(entry => ({
			id: entry.id,
			name: entry.name,
			tags: entry.tags,
			...(skill
				? supportFit(skill, entry, chosen)
				: { fit: 'unknown' as Fit, reasons: ['Choose a skill from this catalog.'] })
		}))
}

export const activeWeaponSets = (build: Partial<Pick<NormalizedBuild, 'treeSets' | 'active'>>) =>
	build.treeSets?.find(set => set.id === build.active?.tree)?.weaponSets

const elements = ['Fire', 'Cold', 'Lightning'] as const
const attributes = [
	['Str', 'Strength'],
	['Dex', 'Dexterity'],
	['Int', 'Intelligence']
] as const

export function checkBuild(
	entries: Entry[],
	snapshot: { tree: string },
	build: Pick<NormalizedBuild, 'className' | 'ascendancy' | 'treeVersion' | 'nodes' | 'skills' | 'stats'> &
		Partial<Pick<NormalizedBuild, 'treeSets' | 'active' | 'skillSets'>>,
	calculated?: Calculation
) {
	const findings: Finding[] = []
	const skipped: string[] = []
	const stats = calculated?.stats ?? build.stats
	const groups = build.skillSets?.find(set => set.id === build.active?.skills)?.groups
	const activeGroups = groups?.flatMap((group, index) =>
		group.gems.filter(gem => !gem.support).map(gem => ({ index: index + 1, gem, group }))
	)
	const catalog_gaps = new Set<string>()
	function reference(gem: { name: string; gemId: string; skillId: string }, kind: 'spell' | 'support') {
		return [gem.gemId, gem.skillId].find(id => id && lookup(entries, [kind], id)) ?? gem.name
	}
	const seen = new Set<number>()
	const basis = calculated ? 'PoB' : 'saved'
	findings.push(...treeVersionFinding(build.treeVersion, snapshot.tree))

	const uses = new Map<string, { entry: Entry; skills: string[] }>()
	for (const [at, group] of build.skills.entries()) {
		if (!group.enabled) continue
		const linked = activeGroups?.[at]
		const index = linked?.index
		const actual = calculated?.gems?.filter(g => g.group === index && g.recognized && g.effects.length)
		const applied = new Set(actual?.map(g => g.name))
		const supports =
			linked?.group.gems.filter(gem => gem.support && gem.enabled).map(gem => reference(gem, 'support')) ??
			group.supports
		const result = checkSupports(entries, linked ? reference(linked.gem, 'spell') : group.name, supports)
		for (const finding of result.findings) {
			// A secondary effect (such as Pounce's mark) can receive a support the primary skill cannot.
			const support = result.supports.find(
				s => s.name && applied.has(s.name) && finding.evidence.some(e => e.startsWith(`${s.id} (`))
			)
			if (
				support &&
				(finding.code === 'ineffective-support' || finding.code === 'incompatible-support') &&
				!support.reasons.some(reason => reason.includes('family'))
			)
				continue
			findings.push(finding)
		}
		for (const gap of result.skipped) catalog_gaps.add(gap)
		if (!applied.has(group.name) || group.supports.some(name => !applied.has(name))) skipped.push(...result.skipped)
		if (index && calculated?.gems && linked?.group.weaponSets.includes(calculated.weaponSet)) {
			for (const name of [group.name, ...group.supports])
				if (!applied.has(name)) skipped.push(`Group ${index}: no applied effect verified by PoB for ${name}.`)
		}
		if (index && seen.has(index)) continue
		if (index) seen.add(index)
		for (const support of supports) {
			const entry = lookup(entries, ['support'], support)
			if (entry) uses.set(entry.id, { entry, skills: [...(uses.get(entry.id)?.skills ?? []), group.name] })
		}
	}
	for (const { entry, skills } of uses.values()) {
		// CalcSetup sets one copy per Lineage gem before character modifiers.
		const lineage = entry.fields.lineage === true
		const known = number(stats.MaxLineageCount)
		const limit = lineage ? (known ?? 1) : number(entry.fields.limit)
		if (limit === undefined) continue
		if (skills.length > limit)
			findings.push({
				severity: lineage && known === undefined ? 'warning' : 'error',
				code: 'support-limit',
				message: `${entry.name} is used by ${skills.length} skills (${skills.join(', ')}), but the ${lineage && known === undefined ? 'base Lineage limit (before modifiers)' : 'limit'} is ${limit}.`,
				evidence: evidence(entry)
			})
	}
	if (calculated && !calculated.gems) skipped.push('This calculator does not report which gem effects applied.')
	if ([...uses.values()].some(({ entry }) => number(entry.fields.limit) === undefined))
		skipped.push('Per-character support limits are unknown for some supports in this catalog.')

	for (const [short, label] of attributes) {
		const required = number(stats[`Req${short}`])
		const have = number(stats[short])
		if (required === undefined || have === undefined)
			skipped.push(`${label} requirement: ${basis} stats are missing.`)
		else if (required > have)
			findings.push({
				severity: 'error',
				code: 'attribute-requirement',
				message: `${label} is ${have}, but the build requires ${required}.`,
				evidence: [`${basis} stat Req${short}=${required}`, `${basis} stat ${short}=${have}`]
			})
	}

	for (const element of elements) {
		const value = number(stats[`${element}Resist`])
		const missing = number(stats[`Missing${element}Resist`])
		const saved =
			number(stats[`${element}ResistMax`]) ??
			(missing !== undefined && value !== undefined ? value + missing : undefined)
		const max = saved ?? 75
		if (value === undefined) skipped.push(`${element} resistance: ${basis} value is missing.`)
		else if (value < max)
			findings.push({
				severity: 'warning',
				code: 'resistance-below-max',
				message: `${element} resistance is ${value}%, below its ${max}% maximum.`,
				evidence: [
					`${basis} stat ${element}Resist=${value}`,
					saved === undefined
						? 'base maximum resistance 75% (no saved maximum)'
						: `${basis} stat ${element}ResistMax=${max}`
				]
			})
	}
	const chaos = number(stats.ChaosResist)
	if (chaos !== undefined && chaos < 0)
		findings.push({
			severity: 'info',
			code: 'negative-chaos-resistance',
			message: `Chaos resistance is ${chaos}%.`,
			evidence: [`${basis} stat ChaosResist=${chaos}`]
		})

	const spirit = number(stats.SpiritUnreserved)
	if (spirit === undefined) skipped.push(`Spirit: ${basis} unreserved Spirit is missing.`)
	else if (spirit < 0)
		findings.push({
			severity: 'error',
			code: 'spirit-overreserved',
			message: `Reservations exceed available Spirit by ${-spirit}.`,
			evidence: [`${basis} stat SpiritUnreserved=${spirit}`]
		})

	const ehp = number(stats.TotalEHP)
	if (ehp === undefined) skipped.push(`Survivability: ${basis} effective life (TotalEHP) is missing.`)
	else
		findings.push({
			severity: 'info',
			code: 'effective-life',
			message: `Effective life is ${ehp} (${basis}). Recalculate to confirm it after edits.`,
			evidence: [`${basis} stat TotalEHP=${ehp}`]
		})

	if (treeVersionFinding(build.treeVersion, snapshot.tree).length) {
		skipped.push('Paths require a matching tree revision.')
		return { findings, skipped, catalog_gaps: [...catalog_gaps] }
	}
	const tree = analyzeTree(passiveGraph(entries), {
		nodes: build.nodes,
		className: build.className,
		ascendancy: build.ascendancy,
		weaponSets: activeWeaponSets(build),
		choices: build.treeSets?.find(set => set.id === build.active?.tree)?.overrides.variants
	})
	findings.push(...tree.findings)
	skipped.push(...tree.skipped)
	return { findings, skipped, catalog_gaps: [...catalog_gaps] }
}

/** Spawn weights are ordered: the first tag the base has decides the weight. */
export function spawnWeight(mod: Entry, base: Entry) {
	if (base.fields.domain && mod.fields.domain && base.fields.domain !== mod.fields.domain)
		return { tag: null, weight: 0, reason: 'different modifier domain' }
	if (mod.fields.essenceOnly) return { tag: null, weight: 0, reason: 'requires an essence' }
	const weights = mod.fields.weights
	if (!weights || typeof weights !== 'object') return undefined
	const tags = lower(base.tags)
	for (const [tag, weight] of Object.entries(weights as Record<string, unknown>))
		if (tags.has(tag.toLowerCase()) || tag === 'default') return { tag, weight: number(weight) ?? 0 }
	return { tag: null, weight: 0 }
}

export function checkMods(entries: Entry[], baseRef: string, modRefs: string[], itemLevel?: number) {
	const findings: Finding[] = []
	const skipped: string[] = []
	const base = lookup(entries, ['base'], baseRef)
	if (!base) {
		skipped.push(`Base "${baseRef}" is not in this catalog, so no modifier was checked.`)
		return { base: null, mods: [], findings, skipped }
	}
	const groups = new Map<string, Entry>()
	const counts = { prefix: 0, suffix: 0 }
	let affixKnown = true
	const mods = modRefs.map(ref => {
		const mod = lookup(entries, ['mod'], ref)
		if (!mod) {
			skipped.push(`Modifier "${ref}" is not in this catalog.`)
			return { ref, id: null, name: null, weight: null }
		}
		const spawn = spawnWeight(mod, base)
		if (!spawn) skipped.push(`${mod.name}: spawn weights are unknown.`)
		else if (spawn.weight <= 0)
			findings.push({
				severity: 'error',
				code: 'excluded-mod',
				message: spawn.reason
					? `${mod.name} cannot roll naturally on ${base.name} (${spawn.reason}).`
					: spawn.tag
						? `${mod.name} cannot roll on ${base.name}: its spawn weight for the "${spawn.tag}" tag is 0.`
						: `${mod.name} cannot roll on ${base.name}: no spawn weight matches its tags (${base.tags.join(', ') || 'none'}).`,
				evidence: evidence(mod, base)
			})
		const allGroups = strings(mod.fields.groups) ?? (typeof mod.fields.group === 'string' ? [mod.fields.group] : [])
		if (!allGroups.length) skipped.push(`${mod.name}: modifier group is unknown.`)
		for (const group of allGroups) {
			const other = group ? groups.get(group) : undefined
			if (other)
				findings.push({
					severity: 'error',
					code: 'duplicate-group',
					message: `${mod.name} and ${other.name} share the ${group} group. An item can have only one of them.`,
					evidence: evidence(other, mod)
				})
			else if (group) groups.set(group, mod)
		}
		const level = number(mod.fields.level)
		if (level !== undefined && itemLevel !== undefined && level > itemLevel)
			findings.push({
				severity: 'error',
				code: 'item-level',
				message: `${mod.name} needs item level ${level}, but the item is level ${itemLevel}.`,
				evidence: evidence(mod)
			})
		const generation = mod.fields.generation
		if (generation === 'prefix' || generation === 'suffix') counts[generation]++
		else affixKnown = false
		return { ref, id: mod.id, name: mod.name, weight: spawn?.weight ?? null }
	})
	if (itemLevel === undefined) skipped.push('Item level was not given, so level requirements were not checked.')
	const limits = { prefix: number(base.fields.prefixes), suffix: number(base.fields.suffixes) }
	if (!affixKnown || limits.prefix === undefined || limits.suffix === undefined)
		skipped.push('Affix limits: prefix and suffix data is incomplete for this base or its modifiers.')
	else
		for (const kind of ['prefix', 'suffix'] as const)
			if (counts[kind] > limits[kind]!)
				findings.push({
					severity: 'error',
					code: 'affix-limit',
					message: `${base.name} allows ${limits[kind]} ${kind}es, but ${counts[kind]} were given.`,
					evidence: evidence(base)
				})
	return { base: { id: base.id, name: base.name, tags: base.tags }, mods, findings, skipped }
}
