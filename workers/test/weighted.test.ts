import { expect, test } from 'vitest'
import { z } from 'zod'
import { load, normalize } from '../src/build/model'
import { WEAPON_SETS } from '../src/build/slots'
import { weightedSearch, weightedShape } from '../src/companion/weighted-search'
import { type Calculator, upstream } from '../src/engine'

// Original fixture. The item names are invented.
const item = (id: number, text: string) => `<Item id="${id}">\n${text}\n</Item>`
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build level="70" className="Warrior" ascendClassName="None" mainSocketGroup="1"/>
	<Tree activeSpec="1"><Spec title="Main" treeVersion="0_3" classId="1" ascendClassId="0" nodes="1"/></Tree>
	<Skills activeSkillSet="1">
		<SkillSet id="1" title="Main">
			<Skill enabled="true" set1="true" set2="true" set3="true" mainActiveSkill="1">
				<Gem nameSpec="Boneshatter" skillId="BoneshatterPlayer" gemId="Metadata/Items/Gems/SkillGemBoneshatter" level="20" quality="0" enabled="true"/>
			</Skill>
		</SkillSet>
	</Skills>
	<Items activeItemSet="1">
		${item(1, 'Rarity: RARE\nGrim Edge\nIron Greatsword\n+20 to Strength')}
		${item(2, 'Rarity: RARE\nTaut Arc\nRecurve Bow\n+10 to Dexterity')}
		${item(3, 'Rarity: RARE\nWorn Grip\nRiveted Gloves\n+15 to Strength\n+12 to Dexterity\n+20% to Fire Resistance')}
		<ItemSet id="1" weaponSet="1">
			<Slot name="Weapon 1" itemId="1"/>
			<Slot name="Weapon 1 Swap" itemId="2"/>
			<Slot name="Gloves" itemId="3"/>
		</ItemSet>
	</Items>
	<Config/>
</PathOfBuilding2>`

// A stand-in for PoB. It sums attributes and Fire Resistance on the items of the job's weapon set, applies fixed
// weapon requirements and multipliers, and resolves named stats unless it plays a calculator built before them.
const calculator =
	(old = false): Calculator =>
	async jobs =>
		jobs.map(job => {
			const set = job.weaponSet ?? 1
			const elsewhere: string[] = WEAPON_SETS.filter((_, at) => at !== set - 1).flat()
			const items = normalize(load(job.xml), job.xml).items.filter(entry => !elsewhere.includes(entry.slot))
			const sum = (pattern: RegExp) =>
				items.reduce((total, entry) => total + Number(pattern.exec(entry.text)?.[1] ?? 0), 0)
			const has = (base: string) => items.some(entry => entry.base === base)
			const fire = 60 + sum(/\+(\d+)% to Fire Resistance/)
			const trade = job.trade && {
				category: job.trade.slot === 'Gloves' ? 'armour.gloves' : 'weapon.twosword',
				minimum: 10,
				weights: [{ id: 'explicit.stat_3299347043', weight: 2, label: '+# to maximum Life' }],
				stats: old
					? undefined
					: job.trade.stats?.map(({ name, type = 'explicit' }) => ({
							id: `${type}.${name.replace(/\W+/g, '_')}`,
							label: name,
							type
						}))
			}
			return {
				stats: {
					Str: 100 + sum(/\+(\d+) to Strength/),
					Dex: 80 + sum(/\+(\d+) to Dexterity/),
					Int: 50,
					ReqStr: has('Iron Greatsword') ? 132 : 0,
					ReqDex: has('Recurve Bow') ? 98 : 0,
					FireResist: Math.min(75, fire),
					MissingFireResist: Math.max(0, 75 - fire),
					GlobalItemAttributeRequirements: 1,
					GlobalWeaponAttributeRequirements: 2.4,
					CombinedDPS: 1000,
					TotalEHP: 5000
				},
				skill: 'Boneshatter',
				weaponSet: set,
				version: { upstream, game: '0.3', revision: 'test', fixes: [] },
				assumptions: [],
				unsupported: [],
				trade
			}
		})
const input = (fields: Record<string, unknown>) =>
	z.object(weightedShape).parse({ build: xml, league: 'Standard', budget: 50, ...fields })
const queryOf = (url: string | null) => JSON.parse(new URL(String(url)).searchParams.get('q')!).query

test('a gloves search keeps every weapon set’s requirements and capped resistances, with named stat groups', async () => {
	const result = await weightedSearch(
		input({
			slot: 'Gloves',
			status: 'securable',
			exclude_corrupted: true,
			minimum_bonuses: { dexterity: 10 },
			any_of: [
				{
					stats: [
						{ stat: 'Leech #% of Physical Attack Damage as Life', type: 'implicit' },
						{ stat: 'Leech #% of Physical Attack Damage as Life' }
					]
				},
				{ stats: [{ stat: '+1 to Level of all Melee Skills' }, { stat: '+1 to Level of all Attack Skills' }] }
			],
			equipment: { armour: { min: 100 } }
		}),
		calculator()
	)
	const query = queryOf(result.url)
	expect(query.status).toEqual({ option: 'securable' })
	expect(query.stats[1]).toEqual({
		type: 'and',
		filters: [
			{ id: 'pseudo.pseudo_total_strength', value: { min: 12 } },
			{ id: 'pseudo.pseudo_total_fire_resistance', value: { min: 15 } },
			{ id: 'pseudo.pseudo_total_dexterity', value: { min: 10 } }
		]
	})
	expect(query.stats.slice(2)).toEqual([
		{
			type: 'count',
			value: { min: 1 },
			filters: [
				{ id: 'implicit.Leech_of_Physical_Attack_Damage_as_Life' },
				{ id: 'explicit.Leech_of_Physical_Attack_Damage_as_Life' }
			]
		},
		{
			type: 'count',
			value: { min: 1 },
			filters: [
				{ id: 'explicit._1_to_Level_of_all_Melee_Skills' },
				{ id: 'explicit._1_to_Level_of_all_Attack_Skills' }
			]
		}
	])
	expect(query.filters.req_filters.filters).toEqual({
		lvl: { max: 70 },
		str: { max: 112 },
		dex: { max: 90 },
		int: { max: 50 }
	})
	expect(query.filters.equipment_filters).toEqual({ filters: { ar: { min: 100 } } })
	expect(query.filters.misc_filters).toEqual({
		filters: { corrupted: { option: 'false' }, mirrored: { option: 'false' } }
	})
	expect(result.protect?.weapon_sets).toEqual([1, 2])
	expect(result.protect?.derived).toContainEqual(
		expect.objectContaining({ constraint: 'minimum_bonuses.dexterity', value: 8, weapon_set: 2, overridden: true })
	)
	expect(result.resolved_stats[0]).toMatchObject({
		stat: 'Leech #% of Physical Attack Damage as Life',
		type: 'implicit'
	})
})

test('a weapon search checks only its own weapon set with the weapon multiplier, and an old calculator is refused', async () => {
	const result = await weightedSearch(input({ slot: 'Weapon 1' }), calculator())
	expect(result.protect?.weapon_sets).toEqual([1])
	expect(queryOf(result.url).filters.req_filters.filters).toEqual({
		lvl: { max: 70 },
		str: { max: 48 },
		dex: { max: 38 },
		int: { max: 21 }
	})
	await expect(
		weightedSearch(input({ slot: 'Weapon 1', exclude_corrupted: true }), calculator(true))
	).rejects.toThrow(/predates/)
})

test('a derived attribute bonus counts the multiplier that PoB applies to the attribute', async () => {
	const base = calculator()
	// 15% increased Intelligence: without the gloves a raw sum of 65 shows as 75, and a +6 item shows 82.
	const calculate: Calculator = async jobs =>
		(await base(jobs)).map((result, at) => ({
			...result,
			stats: { ...result.stats, Int: jobs[at].sources ? 75 : 115, ReqInt: 82 },
			sources: jobs[at].sources && {
				sets: [
					{
						weaponSet: result.weaponSet,
						attributes: [
							{
								attribute: 'Int' as const,
								have: 75,
								required: 82,
								multiplier: 1.15,
								sources: [],
								requirements: []
							}
						]
					}
				]
			}
		}))
	const result = await weightedSearch(input({ slot: 'Gloves' }), calculate)
	expect(result.protect?.derived.find(row => row.constraint === 'minimum_bonuses.intelligence')?.value).toBe(6)
	// A calculator built before the stat sources gives no multiplier, so the search asks for the whole gap.
	const old = await weightedSearch(input({ slot: 'Gloves' }), async jobs =>
		(await calculate(jobs)).map(({ sources: _, ...result }) => result)
	)
	expect(old.protect?.derived.find(row => row.constraint === 'minimum_bonuses.intelligence')?.value).toBe(7)
})
