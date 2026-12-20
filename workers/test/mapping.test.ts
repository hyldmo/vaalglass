import assert from 'node:assert/strict'
import { test } from 'vitest'
import { mappingPlan } from '../src/companion/mapping'
import { equipmentSearch, readItem } from '../src/companion/price'
import { readWaystone, waystoneTag } from '../src/companion/waystones'

test('F7 handles Waystones locally, including incomplete copies, and leaves rare pricing to gear', () => {
	const text = `Item Class: Waystones
Rarity: Rare
Quiet Hollow
Waystone (Tier 6)
--------
Waystone Tier: 6
Revives Available: 0
--------
Item Level: 71
--------
20% increased Monster Damage
Monsters deal 22% of Damage as Extra Cold
Corrupted`.replaceAll('\n', '\r\n')
	assert.match(waystoneTag(text) ?? '', /T6 .*No revives.*Stacked threats/)
	assert.equal(readItem(text), null)
	assert.equal(waystoneTag(text.split('Item Level')[0]), 'Incomplete Waystone')
	assert.equal(waystoneTag('Item Class: Rings\nRarity: Rare'), null)
	const plan = mappingPlan({ ColdResist: 75, MissingColdResist: 4, ReqDex: 70, Dex: 53, SpiritUnreserved: -8 })
	const stone = readWaystone(text, plan)
	assert.equal(stone?.warnings[0].tag, 'Extra cold')
	assert.match(stone?.warnings[0].note ?? '', /4 points below/)
	assert.deepEqual(plan.requirements, [
		{ type: 'Dexterity', gap: 17 },
		{ type: 'Spirit', gap: 8 }
	])
})

test('a resistance search opens the chosen league with only the requested explicit rolls', () => {
	const fields = [
		{ key: '#% to fire resistance', label: 'Fire' },
		{ key: '#% to chaos resistance', label: 'Chaos' }
	]
	const { url, manual } = equipmentSearch('Test League', undefined, fields, {
		'#% to fire resistance': { on: true, min: 23 },
		'#% to chaos resistance': { on: false, min: 12 }
	})
	assert.deepEqual(manual, [])
	const link = new URL(url!)
	assert.equal(link.pathname, '/trade2/search/poe2/Test%20League')
	const { query } = JSON.parse(link.searchParams.get('q')!)
	assert.equal(query.type, undefined)
	assert.deepEqual(query.stats[0].filters, [{ id: 'explicit.stat_3372524247', value: { min: 23 } }])
})
