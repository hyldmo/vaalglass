import { expect, test } from 'vitest'
import { fits, readDrop, tryDrop, tryDrops } from '../../src/mapping/loot'
import { statSources } from '../../src/mapping/sources'
import { editBuild, load, normalize } from '../src/build/model'
import { WEAPON_SETS } from '../src/build/slots'
import { type Calculation, type Calculator, type Job, upstream } from '../src/engine'

// Original fixture. The item names are invented.
const item = (id: number, text: string) => `<Item id="${id}">\n${text}\n</Item>`
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build level="70" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
	<Tree activeSpec="1"><Spec title="Main" treeVersion="0_3" classId="3" ascendClassId="0" nodes="1"/></Tree>
	<Items activeItemSet="1">
		${item(1, 'Rarity: RARE\nOld Loop\nIron Ring\n+30 to maximum Life\n+20% to Fire Resistance')}
		${item(2, 'Rarity: RARE\nOld Rod\nOak Wand\n+10 to maximum Life')}
		${item(3, 'Rarity: RARE\nOld Lens\nCrystal Focus\n+5 to maximum Life')}
		<ItemSet id="1" weaponSet="2">
			<Slot name="Ring 1" itemId="1"/>
			<Slot name="Weapon 1 Swap" itemId="2"/>
			<Slot name="Weapon 2 Swap" itemId="3"/>
		</ItemSet>
	</Items>
	<Config/>
</PathOfBuilding2>`

const copy = (itemClass: string, name: string, base: string, lines: string[], requires = 'Level 44') =>
	[
		`Item Class: ${itemClass}`,
		'Rarity: Rare',
		name,
		base,
		'--------',
		`Requires: ${requires}`,
		'--------',
		'Item Level: 60',
		'--------',
		...lines
	].join('\n')
// Ctrl+Alt+C adds affix headers and roll ranges.
const ring = copy('Rings', 'Gale Coil', 'Sapphire Ring', [
	'{ Prefix Modifier "Hale" (Tier: 3) — Life }',
	'+50(40-59) to maximum Life',
	'Strange power'
])

// A stand-in for PoB. It sums lines on the items worn in the calculated weapon set, skips a base it does not know and
// names the lines it cannot model. For a trial it equips each item like wasm/trials.lua and runs the empty-slot control.
const version = { upstream, game: '0.3', revision: 'test', fixes: [] }
function stats(source: string, weaponSet: number) {
	const items = normalize(load(source), source).items.filter(
		entry =>
			entry.base !== 'Mystery Ring' &&
			!WEAPON_SETS.some(
				(pair, index) => index + 1 !== weaponSet && (pair as readonly string[]).includes(entry.slot)
			)
	)
	const sum = (pattern: RegExp) =>
		items.reduce((total, entry) => total + Number(pattern.exec(entry.text)?.[1] ?? 0), 0)
	const damage = sum(/(\d+)% increased Damage/)
	const cost = 20 + sum(/Skills cost \+(\d+) Mana/)
	return {
		Life: 1000 + sum(/\+(\d+) to maximum Life/),
		FireResist: Math.min(75, sum(/\+(\d+)% to Fire Resistance/)),
		Int: 10 + sum(/\+(\d+) to Intelligence/),
		ReqInt: Math.max(0, ...items.map(entry => Number(/Requires:.*?(\d+) Int\b/.exec(entry.text)?.[1] ?? 0))),
		CombinedDPS: 100 + damage,
		ManaCost: cost,
		// The damage stands for faster casts, which spend more mana each second.
		ManaPerSecondCost: cost * (1 + damage / 100),
		LifeLeechGainRate: 10 * sum(/Leeches (\d+)% of Physical Attack Damage as Life/)
	}
}
function trials({ xml: source, trials: request }: Job): Calculation['trials'] {
	if (!request) return undefined
	const set = normalize(load(source), source).active.items
	const run = (built: string) =>
		request.sets.map(({ weaponSet }) => ({ weaponSet, skill: 'Spark', stats: stats(built, weaponSet) }))
	return {
		baseline: run(source),
		items: request.items.map(({ text, clear }) => {
			if (text.includes('Mystery Ring'))
				return { error: 'PoB does not recognise this item or its base.', verified: false, unsupported: [] }
			const place = (value: string | null) =>
				editBuild(source, [
					{ op: 'item', set, slot: request.slot, text: value },
					...clear.map(slot => ({ op: 'item' as const, set, slot, text: null }))
				]).xml
			const sets = run(place(text))
			const empty = stats(place(null), request.sets[0].weaponSet)
			return {
				sets,
				verified: JSON.stringify(sets[0].stats) !== JSON.stringify(empty),
				unsupported: text.includes('Strange power') ? ['Strange power'] : []
			}
		})
	}
}
const calculator: Calculator = async jobs =>
	jobs.map(job => ({
		stats: stats(job.xml, job.weaponSet ?? 1),
		skill: 'Spark',
		weaponSet: job.weaponSet ?? 1,
		version,
		assumptions: [],
		unsupported: [],
		trials: trials(job)
	}))
// A calculator release built before trials ignores them and calculates the build alone.
const old: Calculator = async jobs => (await calculator(jobs)).map(({ trials: _, ...result }) => result)

test('a copied item is tried in the slot it fits and compared with what PoB calculates', async () => {
	const build = normalize(load(xml), xml)
	const drop = readDrop(ring)
	if ('error' in drop) throw new Error(drop.error)
	expect(fits(drop, build)).toEqual({ slots: ['Ring 1', 'Ring 2'], slot: 'Ring 2' })

	const added = await tryDrop({ build, text: ring, slot: 'Ring 2' }, calculator)
	expect(added).toMatchObject({
		verified: true,
		verdict: 'upgrade',
		gains: ['Life'],
		losses: [],
		unsupported: ['Strange power']
	})
	expect(added.candidate.items.find(entry => entry.slot === 'Ring 2')?.text).toContain('\n+50 to maximum Life\n')
	expect(build.xml).toBe(xml)

	const swapped = await tryDrop({ build, text: ring, slot: 'Ring 1' }, calculator)
	expect(swapped).toMatchObject({
		verdict: 'tradeoff',
		gains: ['Life'],
		losses: ['FireResist'],
		replaced: { name: 'Old Loop' }
	})

	const staff = copy('Staves', 'Doom Pillar', 'Ashen Staff', ['+40 to maximum Life'])
	const weapon = readDrop(staff)
	if ('error' in weapon) throw new Error(weapon.error)
	const trial = await tryDrop({ build, text: staff, slot: fits(weapon, build).slot }, calculator)
	expect(trial).toMatchObject({ slot: 'Weapon 1 Swap', weaponSet: 2, verdict: 'upgrade' })
	expect(trial.freed.map(entry => entry.name)).toEqual(['Old Lens'])
	const withKeystone = xml
		.replace('0_3', '1_0')
		.replace('nodes="1"/>', 'nodes="1,32349"><WeaponSet2 nodes="32349"/></Spec>')
	const giant = normalize(load(withKeystone), withKeystone)
	const mace = copy('Two Hand Maces', 'Earth Splitter', 'Oak Greathammer', ['+40 to maximum Life'])
	const swap = await tryDrop({ build: giant, text: mace, slot: 'Weapon 1 Swap' }, calculator)
	expect(swap.freed).toEqual([])
	expect(swap.candidate.items.some(item => item.name === 'Old Lens')).toBe(true)
	await expect(tryDrop({ build: giant, text: mace, slot: 'Weapon 2' }, calculator)).rejects.toThrow(/does not fit/)
})

test('gives no verdict that PoB cannot back', async () => {
	const build = normalize(load(xml), xml)
	expect(readDrop('Hello there')).toEqual({ error: expect.stringMatching(/not a copied item/) })
	expect(readDrop(`${ring}\n${ring}`)).toEqual({ error: expect.stringMatching(/one complete item/) })
	expect(readDrop('Item Class: Stackable Currency\nRarity: Currency\nExalted Orb')).toEqual({
		error: expect.stringMatching(/cannot equip Stackable Currency/)
	})
	await expect(tryDrop({ build, text: ring, slot: 'Helmet' }, calculator)).rejects.toThrow(/does not fit/)

	// PoB skips a base it does not know, such as one from a newer patch.
	const unknown = copy('Rings', 'Odd Band', 'Mystery Ring', ['+90 to maximum Life'])
	for (const slot of ['Ring 1', 'Ring 2'])
		expect(await tryDrop({ build, text: unknown, slot }, calculator)).toMatchObject({
			verified: false,
			verdict: 'unverified'
		})

	const high = copy('Rings', 'Far Coil', 'Sapphire Ring', ['+60 to maximum Life'], 'Level 80')
	expect(await tryDrop({ build, text: high, slot: 'Ring 2' }, calculator)).toMatchObject({
		verdict: 'blocked',
		blockers: ['Needs level 80. The build is level 70.']
	})

	const offline: Calculator = async () => {
		throw new Error('No calculator release is active.')
	}
	await expect(tryDrop({ build, text: ring, slot: 'Ring 2' }, offline)).rejects.toThrow(/No calculator/)
	// An old calculator release tries a few items one after another, and still sees when PoB skips one.
	expect(await tryDrops({ build, texts: [ring, high], slot: 'Ring 2' }, old)).toMatchObject([
		{ verdict: 'upgrade', skipped: [] },
		{ verdict: 'blocked', blockers: ['Needs level 80. The build is level 70.'] }
	])
	await expect(tryDrops({ build, texts: Array(6).fill(ring), slot: 'Ring 2' }, old)).rejects.toThrow(/up to 5 items/)
	expect(await tryDrop({ build, text: unknown, slot: 'Ring 1' }, old)).toMatchObject({ verdict: 'unverified' })
})

// Three weapon sets with a different skill on set III, whose staff needs the Intelligence from Ring 1.
const sets = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build level="90" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
	<Tree activeSpec="1"><Spec title="Main" treeVersion="1_0" classId="3" ascendClassId="0" nodes="1,7741"><Overrides><AttributeOverride strNodes="7741" dexNodes="" intNodes=""/></Overrides></Spec></Tree>
	<Skills activeSkillSet="1"><SkillSet id="1">
		<Skill enabled="true" set1="true" set2="true" set3="false"><Gem nameSpec="Spark" skillId="SparkPlayer" enabled="true"/></Skill>
		<Skill enabled="true" set1="false" set2="false" set3="true"><Gem nameSpec="Arc" skillId="ArcPlayer" enabled="true"/></Skill>
	</SkillSet></Skills>
	<Items activeItemSet="1">
		${item(1, 'Rarity: RARE\nOld Loop\nIron Ring\n+35 to Intelligence\nLeeches 2% of Physical Attack Damage as Life')}
		${item(2, 'Rarity: RARE\nOld Rod\nOak Wand\n+10 to maximum Life')}
		${item(3, 'Rarity: RARE\nOld Pillar\nAshen Staff\nRequires: Level 40, 40 Int\n+10 to maximum Life')}
		<ItemSet id="1" weaponSet="1">
			<Slot name="Ring 1" itemId="1"/>
			<Slot name="Weapon 1" itemId="2"/>
			<Slot name="Weapon 1 Set 3" itemId="3"/>
		</ItemSet>
	</Items>
	<Config/>
</PathOfBuilding2>`

test('ranks several items for one slot and checks gear worn in every weapon set', async () => {
	const build = normalize(load(sets), sets)
	const lines = (...rest: string[]) => ['+35 to Intelligence', ...rest]
	const better = copy(
		'Rings',
		'Sage Coil',
		'Iron Ring',
		lines('+20 to maximum Life', 'Leeches 2% of Physical Attack Damage as Life')
	)
	// More damage for less recovery and a higher skill cost is a trade-off, not an upgrade. The cost per second rises
	// with any faster cast, so it informs without deciding.
	const sharper = copy('Rings', 'Keen Coil', 'Iron Ring', lines('15% increased Damage', 'Skills cost +5 Mana'))
	const faster = copy(
		'Rings',
		'Quick Coil',
		'Iron Ring',
		lines('15% increased Damage', 'Leeches 2% of Physical Attack Damage as Life')
	)
	const empty = copy('Rings', 'Swift Band', 'Iron Ring', ['+60 to maximum Life'])
	const helmet = copy('Helmets', 'Iron Hood', 'Iron Hat', ['+20 to maximum Life'])
	const ranked = await tryDrops(
		{ build, texts: [empty, helmet, sharper, better, faster], slot: 'Ring 1' },
		calculator
	)
	expect(ranked.map(entry => ('error' in entry ? entry.error : `${entry.drop.name}: ${entry.verdict}`))).toEqual([
		'Quick Coil: upgrade',
		'Sage Coil: upgrade',
		'Keen Coil: tradeoff',
		'Swift Band: blocked',
		'Iron Hood does not fit Ring 1.'
	])
	const [quick, , trade, blocked] = ranked
	if ('error' in quick || 'error' in trade || 'error' in blocked) throw new Error('Expected three trials.')
	expect(quick).toMatchObject({ gains: ['CombinedDPS'], losses: [] })
	expect(quick.rows.find(row => row.stat === 'ManaPerSecondCost')).toMatchObject({ better: 'lower', difference: 3 })
	expect(trade).toMatchObject({ gains: ['CombinedDPS'], losses: ['ManaCost', 'LifeLeechGainRate'] })
	expect(trade.rows.find(row => row.stat === 'ManaCost')).toMatchObject({ better: 'lower', difference: 5 })
	expect(blocked.weapon_sets.map(check => check.weapon_set)).toEqual([1, 2, 3])
	expect(blocked.blockers).toEqual(['Weapon set III: Needs 30 more Int: 40 required, 10 with this item.'])
	expect(blocked.edits).toEqual([
		{ op: 'item', set: '1', slot: 'Ring 1', text: expect.stringContaining('Swift Band') }
	])
	expect(build.xml).toBe(sets)

	// An old calculator release checks the first weapon set alone, with the same numbers, and says so.
	const first = await tryDrop({ build, text: empty, slot: 'Ring 1' }, old)
	expect(first).toMatchObject({
		verified: true,
		verdict: 'tradeoff',
		rows: blocked.rows,
		weapon_sets: [blocked.weapon_sets[0]],
		skipped: [expect.stringMatching(/checked one weapon set/)]
	})
})

test('explains stat sources and returns attribute edits that PoB confirmed', async () => {
	const build = normalize(load(sets), sets)
	const requested: Job[] = []
	const engine: Calculator = async jobs => {
		requested.push(...jobs)
		return (await calculator(jobs)).map(result => ({
			...result,
			sources: {
				sets: [
					{ weaponSet: 1, skill: 'Spark', attributes: [], resistances: [] },
					{ weaponSet: 3, error: 'Weapon set 3 is not available. The build has 2 weapon sets.' }
				],
				suggestion: {
					changes: [{ node: '7741', from: 'Strength', to: 'Intelligence' }],
					sets: [{ weaponSet: 1, before: { Int: 10, ReqInt: 14 }, after: { Int: 15, ReqInt: 14 } }]
				}
			}
		}))
	}
	const result = await statSources({ build }, engine)
	expect(requested.map(job => job.sources)).toEqual([
		{
			sets: [
				{ weaponSet: 1, skill: 1 },
				{ weaponSet: 2, skill: 1 },
				{ weaponSet: 3, skill: 2 }
			]
		}
	])
	expect(result.sets.map(entry => entry.weaponSet)).toEqual([1])
	const edited = normalize(load(editBuild(sets, result.suggestion?.edits ?? []).xml), sets)
	expect(edited.treeSets[0].overrides).toMatchObject({ strength: [], intelligence: ['7741'] })
	await expect(statSources({ build }, calculator)).rejects.toThrow(/calculator release/)
})
