// biome-ignore-all lint/suspicious/noMisplacedAssertion: Helpers assert the results they receive.
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test, vi } from 'vitest'
import { compareUpgrade, marketPrices, priceHistory, upgradePrices, valueBuild } from '../src/companion/economy'
import { gameState, readClientLog, readGameConfig, readLogFile } from '../src/companion/game'
import { readRewards } from '../src/companion/runeshape'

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

test('prices exchange goods by league and currency, with dated history and no listings', async () => {
	const runes = await marketPrices(undefined, 'Runes', 'exalted')
	assert.equal(runes.league, league)
	assert.equal(runes.currency, 'exalted')
	assert.equal(runes.listings.available, false)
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
	assert.equal(value.listings.available, false)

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
		events_recognized: 10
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
