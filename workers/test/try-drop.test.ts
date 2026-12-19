import { expect, test } from 'vitest'
import { fits, readDrop, tryDrop } from '../../src/mapping/loot'
import { load, normalize } from '../src/build/model'
import { type Calculator, upstream } from '../src/engine'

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

// A stand-in for PoB: it sums Life and Fire Resistance on the equipped items, skips a base it does not know, and
// names the lines it cannot model.
const calculator: Calculator = async jobs =>
	jobs.map(job => {
		const items = normalize(load(job.xml), job.xml).items.filter(entry => entry.base !== 'Mystery Ring')
		const sum = (pattern: RegExp) =>
			items.reduce((total, entry) => total + Number(pattern.exec(entry.text)?.[1] ?? 0), 0)
		return {
			stats: {
				Life: 1000 + sum(/\+(\d+) to maximum Life/),
				FireResist: Math.min(75, sum(/\+(\d+)% to Fire Resistance/))
			},
			skill: 'Spark',
			weaponSet: job.weaponSet ?? 1,
			version: { upstream, game: '0.3', revision: 'test', fixes: [] },
			assumptions: [],
			unsupported: items.flatMap(entry =>
				entry.text.includes('Strange power') ? [`${entry.name} (${entry.slot}): Strange power`] : []
			)
		}
	})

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

	// PoB skips a base it does not know, such as one from a newer patch. The result then equals an empty slot.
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
})
