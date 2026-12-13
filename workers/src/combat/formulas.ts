// Every formula mirrors a calculation in the pinned PoB2 release. Sources point at the exact lines.
const commit = '9a094f80853e72e5ca4a71530363dd5ea478dcb0'

function source(file: string, lines: string) {
	const [from, to] = lines.split('-')
	return {
		file,
		lines,
		url: `https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/${commit}/src/${file}#L${from}${to ? `-L${to}` : ''}`
	}
}

type Input = { name: string; label: string; default: number }
type Values = Record<string, number>

export interface Formula {
	id: string
	name: string
	expression: string
	inputs: Input[]
	sources: ReturnType<typeof source>[]
	notes: string[]
	evaluate: (values: Values) => Values
}

const input = (name: string, label: string, value = 0): Input => ({ name, label, default: value })
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const ailmentNote =
	'Uses one hit value. PoB weights critical and non-critical hits and the average roll of stacked applications.'

function ailment(
	id: string,
	name: string,
	types: string,
	perMinute: number,
	duration: number,
	constants: string
): Formula {
	return {
		id,
		name,
		expression: `damage per second = ${types} hit damage × ${perMinute / 60}% × magnitude multiplier; base duration ${duration} s`,
		inputs: [
			input('hit_damage', `${types} hit damage before mitigation`, 1000),
			input('magnitude', 'Magnitude multiplier', 1)
		],
		sources: [
			source('Modules/Data.lua', '277-282'),
			source('Data/Misc.lua', constants),
			source('Modules/Data.lua', '453-473'),
			source('Modules/CalcOffence.lua', '5702-5707')
		],
		notes: [
			ailmentNote,
			'Damage over time modifiers and enemy resistance apply afterwards. Use the damage_over_time formula.'
		],
		evaluate: ({ hit_damage, magnitude }) => {
			const damage_per_second = ((hit_damage * perMinute) / 6000) * magnitude
			return { damage_per_second, duration_seconds: duration, total_damage: damage_per_second * duration }
		}
	}
}

export const formulas: Formula[] = [
	{
		id: 'damage_modifiers',
		name: 'Hit damage modifiers',
		expression: 'damage = base × (1 + sum of increased% / 100) × product of more multipliers',
		inputs: [
			input('base', 'Base damage', 100),
			input('increased', 'Sum of increased and reduced %'),
			input('more', 'Product of more and less multipliers', 1)
		],
		sources: [source('Modules/CalcTools.lua', '16-19')],
		notes: ['Enter less modifiers as multipliers below 1, for example 0.8 for 20% less.'],
		evaluate: ({ base, increased, more }) => ({ damage: base * (1 + increased / 100) * more })
	},
	{
		id: 'critical_hit_chance',
		name: 'Critical hit chance',
		expression:
			'chance = min(round(base × (1 + increased / 100) × more, 0.01), cap); effective chance = chance × hit chance',
		inputs: [
			input('base', 'Base critical hit chance %', 5),
			input('increased', 'Sum of increased critical hit chance %'),
			input('more', 'Product of more multipliers', 1),
			input('cap', 'Critical hit chance cap %', 100),
			input('hit_chance', 'Chance to hit %', 100)
		],
		sources: [source('Modules/CalcOffence.lua', '4031-4043')],
		notes: ['A critical hit that fails its second accuracy check becomes a normal hit.'],
		evaluate: ({ base, increased, more, cap, hit_chance }) => {
			const chance = Math.min(Math.round(base * (1 + increased / 100) * more * 100) / 100, cap)
			return { critical_chance: chance, effective_critical_chance: (chance * hit_chance) / 100 }
		}
	},
	{
		id: 'critical_hit_effect',
		name: 'Average damage from critical hits',
		expression: 'multiplier = 1 + bonus / 100; effect = 1 − chance + chance × multiplier',
		inputs: [
			input('chance', 'Effective critical hit chance %', 20),
			input('bonus', 'Critical damage bonus %', 100)
		],
		sources: [source('Modules/CalcOffence.lua', '4181-4184'), source('Data/Misc.lua', '161')],
		notes: ['Players start with a 100% critical damage bonus.'],
		evaluate: ({ chance, bonus }) => {
			const multiplier = 1 + Math.max(0, bonus / 100)
			return {
				critical_multiplier: multiplier,
				damage_multiplier: 1 - chance / 100 + (chance / 100) * multiplier
			}
		}
	},
	{
		id: 'damage_conversion',
		name: 'Physical damage conversion',
		expression:
			'if total conversion > 100%, each conversion × 100 / total; remaining physical = damage × (1 − total / 100)',
		inputs: [
			input('damage', 'Physical damage', 100),
			input('lightning', 'Converted to lightning %'),
			input('cold', 'Converted to cold %'),
			input('fire', 'Converted to fire %'),
			input('chaos', 'Converted to chaos %')
		],
		sources: [source('Modules/CalcOffence.lua', '93-105')],
		notes: ['Does not cover gained-as-extra damage or later conversion steps between elements.'],
		evaluate: ({ damage, lightning, cold, fire, chaos }) => {
			const total = lightning + cold + fire + chaos
			const scale = total > 100 ? 100 / total : 1
			return {
				scale,
				physical: damage * (1 - Math.min(total, 100) / 100),
				lightning: (damage * lightning * scale) / 100,
				cold: (damage * cold * scale) / 100,
				fire: (damage * fire * scale) / 100,
				chaos: (damage * chaos * scale) / 100
			}
		}
	},
	{
		id: 'armour',
		name: 'Physical damage reduction from armour',
		expression: 'reduction% = min(armour / (armour + 10 × damage) × 100, cap)',
		inputs: [
			input('armour', 'Armour', 1000),
			input('damage', 'Physical hit damage', 100),
			input('cap', 'Reduction cap % (players 90, monsters 75)', 90)
		],
		sources: [
			source('Modules/CalcDefence.lua', '56-65'),
			source('Modules/Data.lua', '252-253'),
			source('Modules/Data.lua', '267'),
			source('Data/Misc.lua', '151'),
			source('Data/Misc.lua', '252')
		],
		notes: ['Negative armour from armour break increases damage taken by the same ratio.'],
		evaluate: ({ armour, damage, cap }) => {
			const raw =
				armour === 0 && damage === 0
					? 0
					: (Math.sign(armour) * Math.abs(armour) * 100) / (Math.abs(armour) + damage * 10)
			const reduction = Math.min(raw, cap)
			return { reduction_percent: reduction, damage_taken: damage * (1 - reduction / 100) }
		}
	},
	{
		id: 'resistance',
		name: 'Resistance mitigation',
		expression:
			'resistance = clamp(resistance, −200, min(maximum, 90)); damage taken = damage × (1 − resistance / 100)',
		inputs: [
			input('damage', 'Hit or damage per second', 100),
			input('resistance', 'Resistance %', 75),
			input('maximum', 'Maximum resistance %', 75)
		],
		sources: [
			source('Modules/CalcOffence.lua', '829-842'),
			source('Modules/Data.lua', '254-255'),
			source('Data/Misc.lua', '150')
		],
		notes: ['Players and monsters start with 75% maximum resistance. Penetration and exposure are not covered.'],
		evaluate: ({ damage, resistance, maximum }) => {
			const effective = clamp(resistance, -200, Math.min(maximum, 90))
			return { effective_resistance: effective, damage_taken: damage * (1 - effective / 100) }
		}
	},
	ailment('ignite', 'Ignite', 'Fire', 1200, 4, '89-98'),
	ailment('poison', 'Poison', 'Physical and chaos', 1200, 2, '90-97'),
	ailment('bleed', 'Bleeding', 'Physical', 900, 5, '88-92'),
	{
		id: 'damage_over_time',
		name: 'Damage over time against an enemy',
		expression:
			'dps = base × (1 + increased / 100) × more × (1 − resistance / 100) × (1 + taken increased / 100) × taken more',
		inputs: [
			input('base', 'Base damage per second', 100),
			input('increased', 'Sum of increased damage %'),
			input('more', 'Product of more multipliers', 1),
			input('resistance', 'Enemy resistance %'),
			input('taken_increased', 'Enemy increased damage taken %'),
			input('taken_more', 'Enemy more damage taken multiplier', 1)
		],
		sources: [source('Modules/CalcOffence.lua', '6342-6352')],
		notes: ['Enemy resistance is used as entered. Use the resistance formula for the clamp.'],
		evaluate: ({ base, increased, more, resistance, taken_increased, taken_more }) => ({
			damage_per_second:
				base * (1 + increased / 100) * more * (1 - resistance / 100) * (1 + taken_increased / 100) * taken_more
		})
	},
	{
		id: 'hit_chance',
		name: 'Chance to hit with accuracy',
		expression: 'hit% = clamp(round(1.25 × accuracy / (accuracy + 0.3 × evasion) × 100), 5, 100)',
		inputs: [input('accuracy', 'Your accuracy rating', 1000), input('evasion', 'Enemy evasion rating', 1000)],
		sources: [source('Modules/CalcDefence.lua', '32-39')],
		notes: ['Distance penalties to accuracy are not included.'],
		evaluate: ({ accuracy, evasion }) => ({
			hit_chance:
				accuracy < 0 ? 5 : clamp(Math.round(((accuracy * 1.25) / (accuracy + evasion * 0.3)) * 100), 5, 100)
		})
	},
	{
		id: 'evade_chance',
		name: 'Chance to evade enemy attacks',
		expression:
			'enemy hit% = clamp(round((1 − 0.95 × evasion / (evasion + 4 × accuracy)) × 100), 5, 100); evade% = min(100 − hit%, cap)',
		inputs: [
			input('evasion', 'Your evasion rating', 1000),
			input('accuracy', 'Enemy accuracy rating', 1000),
			input('cap', 'Evade chance cap %', 95)
		],
		sources: [
			source('Modules/CalcDefence.lua', '40-47'),
			source('Modules/CalcDefence.lua', '1510-1524'),
			source('Data/Misc.lua', '112')
		],
		notes: ['Flat evade chance modifiers and entropy are not included.'],
		evaluate: ({ evasion, accuracy, cap }) => {
			const hit =
				accuracy < 0 ? 5 : clamp(Math.round((1 - (0.95 * evasion) / (evasion + 4 * accuracy)) * 100), 5, 100)
			return { enemy_hit_chance: hit, evade_chance: Math.min(100 - hit, cap) }
		}
	},
	{
		id: 'stun',
		name: 'Chance for a hit to stun you',
		expression:
			'threshold = (life + flat) × (1 + increased / 100) × more; chance = min(200 × (damage + 0.25 × physical) / threshold, 100), or 0 when 20% or less',
		inputs: [
			input('life', 'Maximum life', 3000),
			input('flat', 'Flat stun threshold'),
			input('increased', 'Sum of increased stun threshold %'),
			input('more', 'Product of more multipliers', 1),
			input('damage', 'Hit damage taken', 500),
			input('physical', 'Physical part of the hit damage taken')
		],
		sources: [
			source('Modules/CalcDefence.lua', '2727-2739'),
			source('Modules/CalcDefence.lua', '2803-2811'),
			source('Modules/Data.lua', '291-292')
		],
		notes: ['PoB also applies melee and physical multipliers for the configured damage type and stun avoidance.'],
		evaluate: ({ life, flat, increased, more, damage, physical }) => {
			const threshold = (life + flat) * (1 + increased / 100) * more
			const chance = threshold > 0 ? Math.min((200 * (damage + physical * 0.25)) / threshold, 100) : 100
			return { stun_threshold: threshold, stun_chance: chance > 20 ? chance : 0 }
		}
	},
	{
		id: 'maximum_hit',
		name: 'Largest single-type hit you survive',
		expression:
			'solve 10·(1 − flat)·D² + (armour·(1 − flat) − armour − 10·H)·D − H·armour = 0 for D, where H = pool / (1 − resistance / 100); limit D between H and H / (1 − cap / 100)',
		inputs: [
			input('pool', 'Life plus energy shield', 5000),
			input('armour', 'Armour applied to this hit (0 for elemental and chaos)', 0),
			input('resistance', 'Resistance to this damage type %', 75),
			input('flat', 'Additional damage reduction %'),
			input('cap', 'Damage reduction cap %', 90)
		],
		sources: [source('Modules/CalcDefence.lua', '3688-3717')],
		notes: ['Covers one damage type without conversion, flat damage taken or damage taken multipliers.'],
		evaluate: ({ pool, armour, resistance, flat, cap }) => {
			const unmitigated = pool / (1 - resistance / 100)
			const oneMinusFlat = 1 - flat / 100
			const a = 10 * oneMinusFlat
			const b = armour * oneMinusFlat - armour - unmitigated * 10
			const c = -unmitigated * armour
			const raw = a === 0 ? Number.POSITIVE_INFINITY : (Math.sqrt(Math.max(b * b - 4 * a * c, 0)) - b) / (2 * a)
			const maxReduction = unmitigated / (1 - cap / 100)
			return { maximum_hit: Math.floor(Math.max(Math.min(raw, maxReduction), unmitigated)) }
		}
	}
]

export function evaluateFormula(id: string, inputs: Values = {}) {
	const formula = formulas.find(entry => entry.id === id)
	if (!formula) throw new Error(`Unknown formula "${id}". Use one of: ${formulas.map(entry => entry.id).join(', ')}.`)
	const unknown = Object.keys(inputs).filter(name => !formula.inputs.some(entry => entry.name === name))
	if (unknown.length) {
		throw new Error(
			`Unknown input ${unknown.join(', ')}. ${formula.id} accepts ${formula.inputs.map(entry => entry.name).join(', ')}.`
		)
	}
	const values = Object.fromEntries(formula.inputs.map(entry => [entry.name, inputs[entry.name] ?? entry.default]))
	return { values, outputs: formula.evaluate(values) }
}
