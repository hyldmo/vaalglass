// biome-ignore-all lint/suspicious/noMisplacedAssertion: Helpers assert the results they receive.
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test, vi } from 'vitest'
import {
	compareUpgrade,
	marketPrices,
	planGear,
	priceHistory,
	upgradePrices,
	valueBuild
} from '../src/companion/economy'
import { gameState, readClientLog, readGameConfig, readLogFile } from '../src/companion/game'
import {
	buildRolls,
	type Check,
	card,
	carried,
	defaults,
	evaluate,
	offer,
	readItem,
	statsFor,
	tradeIds,
	tradeLink
} from '../src/companion/price'
import { readRewards } from '../src/companion/runeshape'
import { planDocument } from '../src/plan'
import { ringPrediction, ringText } from './stashsage'

const league = 'Test League'

function overview(items: [id: string, name: string, divine: number][]) {
	return {
		core: { items: [], rates: { exalted: 100, chaos: 20 }, primary: 'divine', secondary: 'chaos' },
		items: items.map(([id, name]) => ({ id, name, category: 'Test', detailsId: id })),
		lines: items.map(([id, , primaryValue]) => ({
			id,
			primaryValue,
			volumePrimaryValue: 5,
			sparkline: { totalChange: 12.5, data: [null, 0, 12.5] }
		}))
	}
}

const responses: Record<string, unknown> = {
	index: [
		{ id: league, name: league },
		{ id: 'Standard', name: 'Standard' }
	],
	UniqueWeapons: overview([]),
	UniqueAccessories: {
		core: { primary: 'divine', rates: {} },
		lines: [
			{ corrupted: true },
			{ listingCount: 0 },
			{ primaryValue: 0 },
			{ explicitModifiers: [{ text: '+2 to Life', optional: true }] }
		].map(changes => ({
			detailsId: 'ring',
			name: 'Unmodeled',
			baseType: 'Iron Ring',
			listingCount: 5,
			primaryValue: 1,
			explicitModifiers: [{ text: '+2 to Life' }],
			...changes
		}))
	},
	UniqueFlasks: overview([]),
	UniqueCharms: overview([]),
	UniqueArmours: {
		core: { primary: 'divine', rates: { exalted: 97 } },
		lines: [
			{
				detailsId: 'crown',
				name: 'Crown of Eyes',
				baseType: 'Hubris Circlet',
				primaryValue: 2,
				listingCount: 9,
				corrupted: false,
				variant: 'different roll',
				requirementModifiers: [{ text: 'Level: 50' }, { text: '[Intelligence|Int]: 70' }],
				implicitModifiers: [{ text: '+(10-20) to [Life|maximum Life]' }],
				explicitModifiers: [{ text: '(1.2-1.6)% increased [CastSpeed|Cast Speed]' }]
			}
		]
	},
	Runes: overview([
		['desert-rune', 'Desert Rune', 0.02],
		['greater-desert-rune', 'Greater Desert Rune', 0.1]
	]),
	SoulCores: overview([['vitality', "Atziri's Soul Core of Vitality", 0.5]]),
	Idols: overview([]),
	LineageSupportGems: overview([['ahns-citadel', "Ahn's Citadel", 2]]),
	Currency: overview([['exalted', 'Exalted Orb', 0.01]])
}

beforeEach(() => {
	vi.stubGlobal('caches', { default: { match: async () => undefined, put: async () => undefined } })
	vi.stubGlobal('fetch', async (input: string) => {
		const url = new URL(input)
		assert.equal(url.origin, 'https://poe.ninja')
		const key = url.pathname.endsWith('/leagues') ? 'index' : (url.searchParams.get('type') ?? '')
		return Response.json(responses[key], { headers: { 'Cache-Control': 'no-cache', ETag: 'W/"1"' } })
	})
})

afterEach(() => {
	vi.unstubAllGlobals()
})

test('prices exchange goods by league and currency, with dated history', async () => {
	const runes = await marketPrices(undefined, 'Runes', 'exalted')
	assert.equal(runes.league, league)
	assert.equal(runes.currency, 'exalted')
	assert.ok(!Number.isNaN(Date.parse(runes.observed_at)))
	assert.deepEqual(
		runes.prices.map(price => [price.name, price.value, price.change_7d_percent]),
		[
			['Greater Desert Rune', 10, 12.5],
			['Desert Rune', 2, 12.5]
		]
	)
	assert.equal((await marketPrices(league, 'Runes', 'divine')).prices[0].value, 0.1)

	const history = await priceHistory(league, 'Runes', 'greater desert rune')
	assert.equal(history.item.name, 'Greater Desert Rune')
	assert.deepEqual(history.item.trend_7d, [null, 0, 12.5])
	const unique = await marketPrices(league, 'UniqueArmours', 'exalted')
	assert.equal(unique.prices[0].listing_count, 9)
	assert.equal(unique.prices[0].variant, 'different roll')
	await assert.rejects(marketPrices('Unknown League', 'Runes', 'exalted'), /Unknown league/)
})

test('prices simulated gear at the league currency rate and turns roll ranges into PoB item text', async () => {
	const result = await upgradePrices(league, 'exalted')
	assert.equal(result.items.length, 1)
	assert.equal(result.items[0].price, 200)
	assert.equal(
		result.items[0].text,
		[
			'Rarity: UNIQUE',
			'Crown of Eyes',
			'Hubris Circlet',
			'Quality: 0',
			'Requires Level 50, 70 Int',
			'Implicits: 1',
			'+15 to maximum Life',
			'1.4% increased Cast Speed'
		].join('\n')
	)
})

test('values the exchange parts of a build and ranks an upgrade by its cost', async () => {
	const helmet = {
		slot: 'Helmet',
		name: 'Crown of Eyes',
		rarity: 'UNIQUE',
		text: 'Rarity: UNIQUE\nCrown of Eyes\nHubris Circlet'
	}
	const baseline = {
		items: [
			helmet,
			{
				slot: 'Body Armour',
				name: 'Grim Shell',
				rarity: 'RARE',
				text: 'Rarity: RARE\nGrim Shell\nRune: Desert Rune'
			}
		],
		skills: [{ name: 'Fireball', supports: ["Ahn's Citadel", 'Fire Infusion'] }],
		stats: { Life: 1000, FireResist: 75 }
	}
	const candidate = {
		...baseline,
		items: [
			helmet,
			{
				slot: 'Body Armour',
				name: 'Doom Shell',
				rarity: 'RARE',
				text: 'Rarity: RARE\nDoom Shell\nRune: Greater Desert Rune\nRune: Greater Desert Rune'
			}
		],
		stats: { Life: 1200, FireResist: 75 }
	}

	const value = await valueBuild(baseline, league, 'exalted')
	assert.equal(value.total, 202)
	assert.deepEqual(
		value.components.map(component => [component.slot, component.name, component.value]),
		[
			['Body Armour', 'Desert Rune', 2],
			['Skill: Fireball', "Ahn's Citadel", 200]
		]
	)
	assert.match(value.unpriced.find(item => item.slot === 'Helmet')?.reason ?? '', /unique/)
	const shared = await valueBuild(baseline, league, 'divine', {
		gems: async () => ({ Fireball: 300, 'Fire Infusion': null })
	})
	assert.equal(shared.total, 5.02)
	assert.deepEqual(
		shared.components.map(component => [component.name, component.category, component.value]),
		[
			['Desert Rune', 'Runes', 0.02],
			['Fireball', 'SharedTrade', 3],
			["Ahn's Citadel", 'LineageSupportGems', 2]
		]
	)

	const upgrade = await compareUpgrade(baseline, candidate, league, 'exalted', 10)
	assert.deepEqual(upgrade.cost, { value: 10, estimated: false })
	assert.deepEqual(upgrade.changed_items, [{ slot: 'Body Armour', from: 'Grim Shell', to: 'Doom Shell' }])
	assert.deepEqual(
		upgrade.stats.map(stat => [stat.stat, stat.delta, stat.per_currency]),
		[['Life', 200, 20]]
	)
	assert.deepEqual((await compareUpgrade(baseline, candidate, league, 'exalted')).cost, {
		value: 18,
		estimated: true
	})
})

test('plans the gear a target build needs in buying order, with a trade search for each item and a plan to save', async () => {
	const helmet = {
		slot: 'Helmet',
		name: 'Crown of Eyes',
		base: 'Hubris Circlet',
		rarity: 'UNIQUE',
		text: [
			'Rarity: UNIQUE',
			'Crown of Eyes',
			'Hubris Circlet',
			'different roll',
			'LevelReq: 50',
			'Implicits: 0',
			'{range:0.5}+(60-80) to maximum Life',
			'+30% to Fire Resistance'
		].join('\n')
	}
	const target = {
		items: [
			helmet,
			{
				slot: 'Body Armour',
				name: 'Doom Shell',
				base: 'Vaal Cuirass',
				rarity: 'RARE',
				text: [
					'Rarity: RARE',
					'Doom Shell',
					'Vaal Cuirass',
					'Rune: Greater Desert Rune',
					'LevelReq: 75',
					'Implicits: 1',
					'{enchant}{rune}+12% to Fire Resistance',
					'+84 to maximum Life',
					'+40% to Fire Resistance',
					'{desecrated}+30% to Cold Resistance'
				].join('\n')
			},
			{
				slot: 'Weapon 1',
				name: 'Gale Skewer',
				base: 'Hungering Longsword',
				rarity: 'RARE',
				text: 'Rarity: RARE\nGale Skewer\nHungering Longsword\nLevelReq: 65\nImplicits: 0\n{fractured}+3 to Level of all Melee Skills\n170% increased Physical Damage'
			},
			{ slot: 'Charm 1', name: 'Antidote Charm', base: 'Antidote Charm', rarity: 'MAGIC', text: 'Rarity: MAGIC' }
		],
		skills: [{ name: 'Fireball', supports: ["Ahn's Citadel"] }]
	}
	const query = (search: string | null) => JSON.parse(new URL(search!).searchParams.get('q')!).query

	const plan = await planGear(target, undefined, league, 'exalted', 500)
	assert.deepEqual(
		plan.steps.map(step => [step.slot, step.item, step.price, step.requires_level]),
		[
			['Weapon 1', 'Gale Skewer', null, 65],
			['Helmet', 'Crown of Eyes', 194, 50],
			['Body Armour', 'Doom Shell', null, 75]
		]
	)
	assert.deepEqual([plan.total, plan.unpriced, plan.remaining], [404, 2, 96])
	const [sword, crown, chest] = plan.steps
	assert.equal(query(sword.search).type, 'Hungering Longsword')
	assert.deepEqual(query(sword.search).stats[0].filters, [
		{ id: 'explicit.stat_9187492', value: { min: 3 } },
		{ id: 'explicit.stat_1509134228', value: { min: 153 } }
	])
	assert.deepEqual([query(crown.search).name, query(crown.search).type], ['Crown of Eyes', 'Hubris Circlet'])
	// Only the variable roll gets a bound, at 90% of the target's roll.
	assert.deepEqual(query(crown.search).stats[0].filters, [{ id: 'explicit.stat_3299347043', value: { min: 63 } }])
	const saved = planDocument.parse({ name: 'Copy', ...plan.plan })
	assert.deepEqual(
		saved.slots.map(slot => [
			slot.slot,
			slot.expected_price,
			slot.trade_url === plan.steps.find(step => step.slot === slot.slot)?.search
		]),
		[
			['Weapon 1', undefined, true],
			['Helmet', 194, true],
			['Body Armour', undefined, true]
		]
	)
	assert.deepEqual(saved.slots[2].search.stats, {
		'pseudo.pseudo_total_elemental_resistance': { min: 63, label: 'Total elemental resistance' },
		'explicit.stat_3299347043': { min: 76, label: 'Maximum Life' }
	})
	assert.deepEqual(chest.socketed, [{ name: 'Greater Desert Rune', quantity: 1, value: 10 }])
	assert.deepEqual('look_for' in chest && chest.look_for, ['Total elemental resistance ≥ 63%', 'Maximum Life ≥ 76'])
	assert.equal(query(chest.search).filters.req_filters, undefined)

	const mine = { level: 68, items: [helmet], skills: target.skills }
	const classes = new Map([['Hungering Longsword', 'One Hand Sword']])
	const rest = await planGear(target, mine, league, 'exalted', undefined, { classes }, 'securable')
	assert.deepEqual(
		rest.steps.map(step => step.slot),
		['Weapon 1', 'Body Armour']
	)
	assert.deepEqual([rest.total, rest.gems, rest.remaining], [10, [], null])
	const blade = query(rest.steps[0].search)
	assert.deepEqual(
		[
			blade.type,
			blade.status.option,
			blade.filters.type_filters.filters.category.option,
			blade.filters.req_filters
		],
		[undefined, 'securable', 'weapon.onesword', { filters: { lvl: { max: 68 } } }]
	)
	const filters = query(rest.steps[1].search).filters
	assert.equal(filters.type_filters.filters.category.option, 'armour.chest')
	assert.deepEqual(filters.req_filters, { filters: { lvl: { max: 68 } } })
})

test('reads Client.txt into a snapshot without chat, addresses or other players', () => {
	const line = (time: string, message: string) => `2026/12/13 ${time} 1000 abcd [INFO Client 42] ${message}`
	const first = [
		line('18:00:00', 'Connecting to lon01.login.pathofexile.com:20481'),
		line('18:00:05', 'Connecting to instance server at 203.0.113.9:6112'),
		line('18:00:06', 'Generating level 15 area "G1_4" with seed 12345'),
		line('18:00:06', '[SCENE] Set Source [(null)]'),
		line('18:00:07', '[SCENE] Set Source [Clearfell]'),
		line('18:00:30', '[SCENE] Set Source [Act 1]'),
		line('18:01:00', ': Kalandra_Test (Witch) is now level 23'),
		line('18:01:30', ': Stranger (Lich) is now level 61'),
		line('18:02:00', '@From SecretFriend: meet me at 198.51.100.7 private-marker'),
		line('18:02:30', '#Shouter: Spoofer (Warrior) is now level 99'),
		line('18:02:35', ': Stranger has been slain.'),
		line('18:02:40', 'Shouter: Spoofer has been slain.'),
		line('18:03:00', ': Kalandra_Test has been slain.'),
		line('18:03:10', 'Generating level 15 area "G1_4" with seed 12345'),
		line('18:03:11', '[SCENE] Set Source [Clearfell]'),
		line('18:04:00', ': AFK mode is now ON. Autoreply "brb"')
	].join('\r\n')
	const state = readClientLog(first)
	const snapshot = gameState(state)
	assert.deepEqual(snapshot, {
		characters: [{ name: 'Kalandra_Test', class: 'Witch', level: 23, deaths: 1 }],
		area: { name: 'Clearfell', level: 15, entered_at: '2026-12-13 18:03:11' },
		afk: true,
		gateway: 'lon01',
		last_event_at: '2026-12-13 18:04:00',
		lines_read: 16,
		events_recognized: 10,
		runs: []
	})
	const shared = JSON.stringify(snapshot)
	for (const secret of ['SecretFriend', '198.51.100.7', '203.0.113.9', 'private-marker', 'Spoofer', 'Stranger']) {
		assert.ok(!shared.includes(secret), secret)
	}

	const next = gameState(
		readClientLog(
			[
				line('18:05:00', ': AFK mode is now OFF.'),
				line('18:06:00', 'Generating level 60 area "G1_town" with seed 1'),
				line('18:06:01', '[SCENE] Set Source [Clearfell Encampment]'),
				line('18:07:00', ': Altchar (Ranger) is now level 2'),
				line('18:08:00', ': Altchar has been slain.'),
				line('18:08:20', 'Generating level 60 area "G1_town" with seed 1')
			].join('\n'),
			state
		)
	)
	assert.equal(next.afk, false)
	assert.deepEqual(next.area, { name: 'Clearfell Encampment', level: 60, entered_at: '2026-12-13 18:06:01' })
	assert.deepEqual(
		next.characters.map(({ name }) => name),
		['Altchar', 'Kalandra_Test']
	)
	assert.equal(next.lines_read, 22)
})

test('groups map runs by instance, skips hideout time and shares only your own deaths', () => {
	const line = (time: string, message: string) => `2026/12/13 ${time} 1000 abcd [DEBUG Client 42] ${message}`
	const area = (time: string, level: number, code: string, seed: number, name?: string) => [
		line(time, `Generating level ${level} area "${code}" with seed ${seed}`),
		...(name ? [line(time, '[SCENE] Set Source [(null)]'), line(time, `[SCENE] Set Source [${name}]`)] : [])
	]
	const log = [
		...area('20:00:00', 65, 'HideoutFelled', 1, 'Felled Hideout'),
		...area('20:01:00', 80, 'MapRiverside', 4229399266, 'Riverside'),
		line('20:03:00', ': Kalandra_Test has been slain.'),
		// Your own death respawns you in the same map. It neither ends the visit nor starts a new run.
		...area('20:03:04', 80, 'MapRiverside', 4229399266, 'Riverside'),
		line('20:04:00', ': Partymember has been slain.'),
		...area('20:05:00', 81, 'Abyss_Depths2', 993971715, 'Abyssal Depths'),
		...area('20:07:00', 80, 'MapRiverside', 4229399266),
		...area('20:08:00', 65, 'HideoutFelled', 1, 'Felled Hideout'),
		line('20:12:00', ': Kalandra_Test has been slain.'),
		...area('20:18:00', 80, 'MapRiverside', 4229399266),
		...area('20:20:00', 65, 'HideoutFelled', 1, 'Felled Hideout'),
		...area('20:21:00', 81, 'MapBluff_NoBoss', 42, 'Bluff'),
		line('20:22:00', ': Kalandra_Test has been slain.'),
		line('20:22:30', 'Tile hash: 1'),
		// The game closed inside the map. Its visit ends at the last line before the next launch.
		'2026/12/13 21:00:00 ***** LOG FILE OPENING *****',
		...area('21:01:00', 65, 'HideoutFelled', 1, 'Felled Hideout'),
		...area('21:02:00', 82, 'MapCrimsonShores', 7, 'Crimson Shores')
	].join('\n')
	const cut = log.indexOf('2026/12/13 20:04:00')
	const { runs } = gameState(readClientLog(log.slice(cut), readClientLog(log.slice(0, cut))))
	assert.deepEqual(runs, [
		{
			code: 'MapCrimsonShores',
			name: 'Crimson Shores',
			level: 82,
			started_at: '2026-12-13 21:02:00',
			ended_at: null,
			seconds: 0,
			entries: 1,
			deaths: []
		},
		{
			code: 'MapBluff_NoBoss',
			name: 'Bluff',
			level: 81,
			started_at: '2026-12-13 20:21:00',
			ended_at: '2026-12-13 20:22:30',
			seconds: 90,
			entries: 1,
			deaths: [{ name: 'Kalandra_Test', count: 1 }]
		},
		{
			code: 'MapRiverside',
			name: 'Riverside',
			level: 80,
			started_at: '2026-12-13 20:01:00',
			ended_at: '2026-12-13 20:20:00',
			seconds: 7 * 60 + 2 * 60,
			entries: 2,
			deaths: [{ name: 'Kalandra_Test', count: 1 }]
		}
	])
	const shared = JSON.stringify(runs)
	for (const secret of ['4229399266', '993971715', 'Partymember']) assert.ok(!shared.includes(secret), secret)
})

test('summarizes the game config without account details or raw settings', () => {
	const summary = readGameConfig(
		[
			'[LOGIN]',
			'gateway=Europe (Amsterdam)',
			'login_email=player@example.com',
			'[ACCOUNT]',
			'account_name=SecretAccount',
			'[DISPLAY]',
			'resolution_width=2560',
			'resolution_height=1440',
			'vsync=true',
			'renderer_type=Vulkan',
			'last_server_ip=192.0.2.4',
			'screenshot_path=C:\\Users\\Someone\\Pictures',
			'[INPUT]',
			'use_controller=false',
			'[GENERAL]',
			'language=en',
			'[CHAT]',
			'chat_filter=badword'
		].join('\n')
	)
	assert.deepEqual(summary, {
		gateway: 'Europe (Amsterdam)',
		language: 'en',
		display: { resolution_width: '2560', resolution_height: '1440', vsync: 'true', renderer_type: 'Vulkan' },
		input: { use_controller: 'false' },
		omitted: 5
	})
	const shared = JSON.stringify(summary)
	for (const secret of ['player@example.com', 'SecretAccount', '192.0.2.4', 'Someone', 'badword']) {
		assert.ok(!shared.includes(secret), secret)
	}
})

test('log refresh handles partial lines and a longer replacement file without carrying old events', async () => {
	const level = [
		'2026/12/13 13:20:00 11 22 [Client 3] Generating level 12 area "G1_3" with seed 7',
		'2026/12/13 13:20:44 11 22 [Client 3] : Alice (Witch) is now level 27',
		'2026/12/13 13:21:00 11 22 [Client 3] : Alice has been slain.',
		'2026/12/13 13:21:09 11 22 [Client 3] Generating level 12 area "G1_3" with seed 7'
	].join('\n')
	const partial = await readLogFile(new Blob([level]))
	assert.deepEqual(gameState(partial.state).characters, [])
	const complete = await readLogFile(new Blob([level, '\n']), partial)
	assert.equal(gameState(complete.state).characters[0]?.level, 27)
	const next = await readLogFile(new Blob([level.replaceAll('Alice', 'Belinda'), '\n']), complete)
	assert.deepEqual(
		gameState(next.state).characters.map(({ name }) => name),
		['Belinda']
	)
	assert.equal(gameState(next.state).events_recognized, 4)
})

test('reads runeshape rewards from OCR lines and skips text outside the panel', () => {
	// Windows OCR of a real 761 px wide panel capture, plus a ground label and a stack.
	const lines = [
		['Zuneshape Combimttou', 493],
		['Verisium Pile', 708],
		['Skill: Rain of Blades', 707],
		['Support: Runic Infusion', 706],
		['Support: Runic Extraction', 706],
		['Support: Fist Of Kalguur', 708],
		['Skill: Wardbound Minions', 707],
		['Skill:', 419],
		['Skill: Voltaic Barrier', 709],
		['Skill: Hollow Shell', 706],
		['Explosive Transmutation', 707],
		['Skill: Animus Splinters', 707],
		['3x Greater Exalted Orb', 708],
		['Divine Orb', 120]
	].map(([text, right]) => ({ text: String(text), right: Number(right) / 761 }))
	assert.deepEqual(
		readRewards(lines).map(reward => [reward.name, reward.quantity]),
		[
			['Verisium Pile', 1],
			['Rain of Blades', 1],
			['Runic Infusion', 1],
			['Runic Extraction', 1],
			['Fist Of Kalguur', 1],
			['Wardbound Minions', 1],
			['Voltaic Barrier', 1],
			['Hollow Shell', 1],
			['Explosive Transmutation', 1],
			['Animus Splinters', 1],
			['Greater Exalted Orb', 3]
		]
	)
})

test('F7 filters saved listings locally and suggests a range only from four or more matches', () => {
	const item = readItem(ringText)
	assert.ok(item)
	assert.deepEqual(
		item.mods.map(mod => [mod.pattern, mod.value]),
		[
			['+#% to Rarity of Items found', 12],
			['+# to maximum Life', 84],
			['+#% to Fire Resistance', 43],
			['+#% to Cold Resistance', 28],
			['+# Life Regeneration per second', 3]
		]
	)
	const check: Check = {
		league,
		item,
		asOf: ringPrediction.release.training_data_as_of,
		listings: ringPrediction.knn.neighbors.map(n => ({
			name: n.item_name,
			base: n.base_type,
			price: n.price_exalts,
			mods: n.mods
		})),
		checkedAt: 0
	}
	// The Gold Ring's implicit rarity and the life regeneration stay off.
	assert.deepEqual(defaults(check), {
		'# to maximum life': { on: true, min: 80 },
		'total-res': { on: true, min: 68 }
	})
	const filters = { '# to maximum life': { on: true, min: 80 }, 'total-res': { on: true, min: 68 } }
	const ranged = evaluate(check, filters)
	assert.equal(ranged.matches.length, 5)
	assert.deepEqual(ranged.range, [12, 16])
	assert.equal(evaluate(check, { ...filters, '# to maximum life': { on: false, min: 80 } }).matches.length, 7)
	const fire = evaluate(check, { ...filters, '#% to fire resistance': { on: true, min: 43 } })
	assert.deepEqual([fire.matches.map(m => m.name), fire.range, fire.reason], [['Rift Loop'], null, 'Too few matches'])
	assert.equal(evaluate(check, { 'total-res': { on: true, min: 80, max: 70 } }).reason, 'Check your limits')
	assert.equal(evaluate(check, { 'total-res': { on: true } }).reason, 'No filters selected')

	const { url, manual } = tradeLink(check, { ...filters, '# life regeneration per second': { on: true, min: 3 } })
	const search = new URL(url ?? '')
	assert.equal(search.pathname, '/trade2/search/poe2/Test%20League')
	const query = JSON.parse(search.searchParams.get('q') ?? '')
	assert.equal(query.query.type, 'Gold Ring')
	assert.deepEqual(query.query.stats[0].filters, [
		{ id: 'pseudo.pseudo_total_elemental_resistance', value: { min: 68 } },
		{ id: 'explicit.stat_3299347043', value: { min: 80 } }
	])
	assert.deepEqual(manual, ['Life Regeneration per second ≥ 3'])
	assert.equal(tradeLink({ ...check, league: '' }, filters).url, null)
	// The helper passes the trade site's own stat list, so every bound reaches the search. Armour pieces use the (Local) stat.
	const listed = [
		{ id: 'explicit.stat_1', text: '# Life Regeneration per second' },
		{ id: 'explicit.stat_2', text: '# to Armour' },
		{ id: 'explicit.stat_3', text: '# to Armour (Local)' }
	]
	const regen = { ...filters, '# life regeneration per second': { on: true, min: 3 } }
	assert.deepEqual(tradeLink(check, regen, tradeIds(listed, 'Rings')).manual, [])
	assert.deepEqual(
		[tradeIds(listed, 'Gloves')('# to armour'), tradeIds(listed, 'Rings')('# to armour')],
		['explicit.stat_3', 'explicit.stat_2']
	)

	// A listing without rolls or base data can match nothing it cannot show, and only listings on the same base set a range.
	const unknown = { ...check, listings: check.listings.map(({ mods, ...listing }) => listing) }
	assert.equal(evaluate(unknown, filters).matches.length, 0)
	const unplaced = { ...check, listings: check.listings.map(({ base, ...listing }) => listing) }
	assert.deepEqual(
		[evaluate(unplaced, filters).matches.length, evaluate(unplaced, filters).reason],
		[5, 'Too few matches']
	)
	const total = statsFor(check).find(stat => stat.key === 'total-res')
	const rolls = [
		{ pattern: '+#% to all Elemental Resistances', value: 10, display: '+10% to all Elemental Resistances' },
		{ pattern: '#% to fire and chaos resistances', value: 12, display: '12% to fire and chaos resistances' },
		{ pattern: '+#% to maximum Fire Resistance', value: 2, display: '+2% to maximum Fire Resistance' }
	]
	assert.equal(total?.read({ mods: rolls }), 42)

	const mace = readItem(
		[
			'Item Class: Two Hand Maces',
			'Rarity: Rare',
			'Stone Breaker',
			'Warpick',
			'--------',
			'Physical Damage: 160-320 (augmented)',
			'Critical Hit Chance: 7.00%',
			'Attacks per Second: 1.50',
			'--------',
			'Item Level: 80',
			'--------',
			'+80% increased Physical Damage'
		].join('\n')
	)
	assert.equal(mace?.pdps, 360)
	assert.ok(mace)
	assert.deepEqual(defaults({ item: mace, listings: [] }), { pdps: { on: true, min: 342 } })
	// StashSage's physical DPS keys are unverified, so listings without one cannot pass a DPS bound.
	const weapons: Check = {
		league,
		item: mace,
		asOf: null,
		listings: [{ name: 'Skull Knell', price: 92, mods: [] }],
		checkedAt: 0
	}
	assert.equal(evaluate(weapons, defaults(weapons)).reason, 'Saved listings cannot verify Physical DPS')
	assert.equal(readItem(ringText.replace('Rarity: Rare', 'Rarity: Unique')), null)

	// Gloves that are worth their damage rolls: the search carries them. The filler roll and the low cold roll stay off.
	const gloves = readItem(
		[
			'Item Class: Gloves',
			'Rarity: Rare',
			'Demon Vise',
			'Goldcast Cuffs',
			'--------',
			'Armour: 49',
			'Energy Shield: 15',
			'--------',
			'Requires: Level 33, 19 Str, 19 Int',
			'--------',
			'Item Level: 34',
			'--------',
			'Adds 8 to 13 Fire damage to Attacks',
			'Adds 1 to 2 Cold damage to Attacks',
			'Adds 1 to 26 Lightning damage to Attacks',
			'20% reduced Attribute Requirements',
			'+18% to Cold Resistance'
		].join('\r\n')
	)
	assert.ok(gloves)
	const worn: Check = { league, item: gloves, asOf: null, listings: [], checkedAt: 0 }
	assert.deepEqual(card(worn).columns, ['Fire', 'Lightning'])
	// The trade search that opens for a check.
	const sent = (opened: Check) =>
		JSON.parse(new URL(tradeLink(opened, defaults(opened)).url ?? '').searchParams.get('q') ?? '').query
	assert.deepEqual(sent(worn).stats[0].filters, [
		{ id: 'pseudo.pseudo_total_elemental_resistance', value: { min: 18 } },
		{ id: 'explicit.stat_1573130764', value: { min: 10 } },
		{ id: 'explicit.stat_1754445556', value: { min: 13 } }
	])
	// Gloves on a better base are as good, so the search covers every pair of gloves with at least these defences.
	assert.deepEqual(
		[sent(worn).type, sent(worn).filters.type_filters.filters.category, sent(worn).filters.equipment_filters],
		[undefined, { option: 'armour.gloves' }, { filters: { ar: { min: 47 }, es: { min: 15 } } }]
	)
	// The card lists the filters that the search can carry, one check box each. A filter that is off leaves the search.
	const boxes = { ...defaults(worn), 'made up roll': { on: true, min: 1 } }
	assert.deepEqual(
		card(worn, carried(boxes, tradeIds([], 'Gloves'))).filters.map(box => [box.label, box.value, box.on]),
		[
			['Fire', '10', true],
			['Lightning', '13', true],
			['Ele res', '18%', true],
			['Armour', '47', true],
			['Energy Shield', '15', true]
		]
	)
	const bare = { ...defaults(worn), ar: { on: false, min: 47 }, es: { on: false, min: 15 } }
	const open = JSON.parse(new URL(tradeLink(worn, bare).url ?? '').searchParams.get('q') ?? '').query
	assert.equal(open.filters.equipment_filters, undefined)
	// The trade site's cheapest listings that are at least as good price the item. This is a real listing.
	const offered = offer(
		{
			listing: { price: { amount: 1, currency: 'divine' } },
			item: {
				name: 'Torment Touch',
				baseType: 'Goldcast Cuffs',
				extended: { ar: 59, es: 18 },
				explicitMods: [
					{ description: 'Adds 24 to 33 [Fire] damage to [Attack|Attacks]' },
					{ description: 'Adds 1 to 25 [Lightning] damage to [Attack|Attacks]' },
					{ description: '+18% to [Resistances|Fire Resistance]' }
				]
			}
		},
		{ exalted: 1, divine: 323 },
		'Gloves'
	)
	const live = card({ ...worn, total: 2, listings: [offered] })
	assert.deepEqual(
		[live.price, live.source, live.note, live.rows],
		[
			'~323 ex',
			'2 as good or better',
			'Live trade',
			[{ name: 'Torment Touch Goldcast Cuffs', values: ['28.5', '13'], ask: '323 ex' }]
		]
	)
	// An explicit trade stat cannot see the life that a base gives, so the bound leaves that part out.
	const amulet = readItem(
		ringText.replace('+84 to maximum Life', '+20 to maximum Life (implicit)\n+84 to maximum Life')
	)
	assert.ok(amulet)
	const based = { ...worn, item: amulet }
	assert.equal(defaults(based)['# to maximum life'].min, 99)
	assert.deepEqual(sent(based).stats[0].filters[1], { id: 'explicit.stat_3299347043', value: { min: 79 } })

	// A real advanced copy from the game: modifier headers and roll ranges.
	const dagger = readItem(
		[
			'Item Class: Daggers',
			'Rarity: Rare',
			'Phoenix Gutter',
			'Glass Shank',
			'--------',
			'Physical Damage: 6-10 (augmented)',
			'Lightning Damage: 1-6 (lightning)',
			'Critical Hit Chance: 15.00%',
			'Attacks per Second: 1.85',
			'--------',
			'Item Level: 3',
			'--------',
			'{ Prefix Modifier "Heavy" (Tier: 8) — Damage, Physical, Attack }',
			'42(40-49)% increased Physical Damage',
			'{ Prefix Modifier "Humming" (Tier: 10) — Damage, Elemental, Lightning, Attack }',
			'Adds 1 to 6(4-6) Lightning Damage',
			'{ Suffix Modifier "of the Mongoose" (Tier: 8) — Attribute }',
			'+5(5-8) to Dexterity'
		].join('\r\n')
	)
	assert.deepEqual(
		[dagger?.pdps, dagger?.mods.map(mod => [mod.pattern, mod.value])],
		[
			14.8,
			[
				['#% increased Physical Damage', 42],
				['Adds # to # Lightning Damage', 3.5],
				['+# to Dexterity', 5]
			]
		]
	)
	// The damage rolls of a weapon are in its damage per second, so the search bounds that and the other rolls.
	assert.ok(dagger)
	assert.deepEqual(defaults({ item: dagger, listings: [] }), {
		pdps: { on: true, min: 14.8 },
		edps: { on: true, min: 6.5 },
		'# to dexterity': { on: true, min: 5 }
	})
})

test('a unique with version history counts only the rolls of the version that PoB selects', () => {
	const text =
		'Rarity: UNIQUE\nEzomyte Peak\nSoldier Greathelm\nVersion: Pre 0.1.1\nVersion: Current\n{version:1}+(30-50) to maximum Life\n{version:2}+(50-80) to maximum Life'
	assert.deepEqual(
		buildRolls(text, true).map(mod => mod.value),
		[65]
	)
	assert.deepEqual(
		buildRolls(`${text}\nSelected Version: 1`, true).map(mod => mod.value),
		[40]
	)
})
