import assert from 'node:assert/strict'
import { test } from 'vitest'
import { mappingPlan } from '../src/companion/mapping'
import { readItem } from '../src/companion/price'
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
