import type { mappingPlan } from './mapping'

type Plan = ReturnType<typeof mappingPlan>
type Warning = { tag: string; note: string; high: boolean; lines: string[] }

/** English Ctrl+C and advanced copies, including the 1.0 format with the tier only in the name. */
export function readWaystone(text: string, plan?: Plan) {
	const lines = text
		.replace(/\r/g, '')
		.split('\n')
		.map(line => line.trim())
		.filter(Boolean)
	const split = lines.findIndex(line => /^-{8,}$/.test(line))
	const header = lines.slice(0, split)
	if (!(/^Item Class: Waystones?$/i.test(lines[0]) && /^Rarity: /i.test(lines[1])) || split < 3) return null
	const property = (key: string) => {
		const line = lines.find(line => line.startsWith(`${key}: `))
		const value = line?.slice(key.length + 2).match(/^\+?(\d+)/)?.[1]
		return value ? Number(value) : undefined
	}
	const tier = Number(/\bWaystone \(Tier (\d+)\)/i.exec(header.join(' '))?.[1] ?? property('Waystone Tier'))
	const level = lines.findIndex(line => /^Item Level: \d+$/.test(line))
	if (
		!(tier > 0 && Number.isSafeInteger(tier)) ||
		level <= split ||
		lines.slice(1).some(line => /^Item Class:/i.test(line))
	)
		return null
	const warnings: Warning[] = []
	const unknown: string[] = []
	let maximum = 0
	let penetration = 0
	for (const raw of lines.slice(level + 1)) {
		if (/^(?:-{8,}$|\{|Can be used in a Map Device|Corrupted$|Unidentified$)/i.test(raw)) continue
		const line = raw
			.replace(/\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)/g, '')
			.replace(/ \((?:enchant|desecrated|implicit)\)$/i, '')
		function warn(tag: string, note: string, high = false) {
			const previous = warnings.find(row => row.tag === tag)
			if (previous) previous.lines.push(line)
			else warnings.push({ tag, note, high, lines: [line] })
		}
		const minus = /[-−](\d{1,2})% (?:to )?maximum Player Resistances/i.exec(line)
		const pen = /Monster Damage Penetrates (\d{1,3})% Elemental Resistances/i.exec(line)
		const extra = /of Damage as Extra (Fire|Cold|Lightning|Chaos)/i.exec(line)?.[1]
		if (minus) {
			maximum += Number(minus[1])
			warn('Lower caps', 'Excess resistance cannot restore a lowered maximum.', true)
		} else if (pen) {
			penetration += Number(pen[1])
			warn('Penetration', 'Elemental hits bypass resistance, even at cap.', true)
		} else if (extra) {
			const row = plan?.resists.find(r => r.type.toLowerCase() === extra.toLowerCase())
			const ci = plan?.chaosInoculation && extra.toLowerCase() === 'chaos'
			warn(
				`Extra ${extra.toLowerCase()}`,
				ci
					? 'Chaos Inoculation is allocated.'
					: row
						? `Your ${row.type} resistance is ${row.value}%${row.gap ? `, ${row.gap} points below target` : ''}.`
						: `Check your ${extra.toLowerCase()} resistance.`,
				!!row?.gap
			)
		} else if (/less Recovery Rate of Life and Energy Shield/i.test(line))
			warn('Reduced recovery', 'Allow more time to recover between packs.', true)
		else if (/less Cooldown Recovery Rate/i.test(line))
			warn('Cooldowns', 'Movement and defensive cooldowns take longer to return.')
		else if (/reduced Flask Charges/i.test(line))
			warn('Flask charges', 'Check whether you can sustain without frequent flask use.')
		else if (/increased Monster Damage/i.test(line))
			warn('Monster damage', 'Watch for other damage modifiers on this stone.')
		else if (/increased (?:Monster )?Critical Hit Chance|Critical Damage Bonus/i.test(line))
			warn('Critical hits', 'Critical hits can burst through your defences.')
		else if (/increased (?:Monster )?(?:Attack, Cast and Movement|Attack|Movement|Cast) Speed/i.test(line))
			warn('Speed', 'Leave room to dodge faster attacks and spells.')
		else if (/periodically Cursed with/i.test(line))
			warn(
				'Curse',
				/Elemental Weakness/i.test(line)
					? 'Check excess elemental resistance and curse mitigation.'
					: 'Check your curse mitigation.'
			)
		else if (/Ground\b/i.test(line)) warn('Ground effects', 'Keep moving and watch your footing.')
		else if (/Break Armour|increased (?:Monster )?Accuracy Rating/i.test(line))
			warn('Defence loss', 'Check reliance on armour or evasion.')
		else if (/Stun Buildup|Poison on Hit|Bleeding on Hit|Elemental Ailment Application/i.test(line))
			warn('Stuns & ailments', 'Match your charms and avoidance to these effects.')
		else if (
			/more Monster Life|Monster Elemental Resistances|Monsters are Armoured|Monster.*(?:Energy Shield|Evasion Rating|reduced Extra Damage from Critical)/i.test(
				line
			)
		)
			warn('Tougher packs', 'Expect longer fights if these defences counter your main skill.')
		else if (/Marked for Death|cannot deal Damage|deal no Damage/i.test(line))
			warn('Special rule', 'Check the timing of this effect before committing.', true)
		else unknown.push(line)
	}
	const burst = warnings.filter(
		row => ['Monster damage', 'Critical hits', 'Speed'].includes(row.tag) || row.tag.startsWith('Extra ')
	)
	const stacked = burst.length > 1 || (burst.length > 0 && maximum + penetration > 0)
	const hits = (plan?.resists ?? []).flatMap(({ type, value, cap, assumed }) => {
		const capped = Math.max(-200, Math.min(value, cap - maximum))
		const after = type === 'Chaos' || capped <= 0 ? capped : Math.max(0, capped - penetration)
		return after < value
			? [
					{
						type,
						before: value,
						after,
						assumed: assumed && maximum > 0,
						more: (100 * (value - after)) / (100 - value)
					}
				]
			: []
	})
	const unidentified = lines.includes('Unidentified')
	const incomplete = !(warnings.length || unknown.length || /^Rarity: Normal$/i.test(lines[1]))
	return {
		name: header[2],
		tier,
		level: property('Monster Level'),
		revives: property('Revives Available'),
		drops: property('Waystone Drop Chance'),
		rarity: property('Item Rarity'),
		pack: property('Pack Size') ?? property('Monster Pack Size'),
		corrupted: lines.includes('Corrupted'),
		unidentified,
		incomplete,
		unknown,
		stacked,
		hits,
		warnings: warnings.sort((a, b) => Number(b.high) - Number(a.high))
	}
}

/** The helper has no live character stats. Keep its F7 summary independent of the active draft. */
export function waystoneTag(text: string) {
	if (!/^Item Class: Waystones?\s*$/im.test(text)) return null
	const stone = readWaystone(text)
	if (!stone) return 'Incomplete Waystone'
	const flags = stone.warnings.map(row => row.tag)
	if (stone.stacked) flags.unshift('Stacked threats')
	if (stone.unidentified) flags.unshift('Unidentified')
	else if (stone.incomplete || stone.unknown.length) flags.unshift('Check mods')
	if (stone.revives === 0) flags.unshift('No revives')
	const more = flags.length > 3 ? ` +${flags.length - 3}` : ''
	return `T${stone.tier} · ${flags.slice(0, 3).join(' · ') || 'No flags found'}${more}`
}
