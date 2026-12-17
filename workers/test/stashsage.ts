// The approved F7 sketch's ring: what Ctrl+C copies in game, and a StashSage answer with eight saved listings.
export const ringText = [
	'Item Class: Rings',
	'Rarity: Rare',
	'Gale Coil',
	'Gold Ring',
	'--------',
	'Requires: Level 40',
	'--------',
	'Item Level: 75',
	'--------',
	'+12% to Rarity of Items found (implicit)',
	'--------',
	'+84 to maximum Life',
	'+43% to Fire Resistance',
	'+28% to Cold Resistance',
	'+3 Life Regeneration per second'
].join('\r\n')

const mod = (pattern: string, value: number) => ({ pattern, value, display: pattern.replace('#', String(value)) })
const ring = (
	item_name: string,
	price_exalts: number,
	life: number,
	fire: number,
	cold: number,
	extra: ReturnType<typeof mod>[] = []
) => ({
	item_name,
	base_type: 'Gold Ring',
	price_exalts,
	price_display: `${price_exalts}e/0c/0d`,
	price_simple: `${price_exalts}e`,
	mods: [
		mod('+# to maximum Life', life),
		mod('+#% to Fire Resistance', fire),
		mod('+#% to Cold Resistance', cold),
		...extra
	]
})
const regen = (value: number) => mod('+# Life Regeneration per second', value)
const strength = (value: number) => mod('+# to Strength', value)

export const ringPrediction = {
	request_id: 'test-request',
	release: { training_data_as_of: '2026-12-14T06:00:00Z', model_trained_at: '2026-12-14T06:20:00Z' },
	league: { id: 'test-league', label: 'Test League', defaulted: false },
	currency_conversions: { divine_to_exalt: 400, chaos_to_exalt: 20 },
	xgb: { predictions: { xgb: 13 } },
	target_item: {
		item_name: 'Gale Coil',
		mods: [
			mod('+#% to Rarity of Items found', 12),
			mod('+# to maximum Life', 84),
			mod('+#% to Fire Resistance', 43),
			mod('+#% to Cold Resistance', 28),
			regen(3)
		]
	},
	knn: {
		summary: { count: 8, median: 10.5 },
		neighbors: [
			ring('Dusk Coil', 14, 84, 35, 36),
			ring('Rift Loop', 16, 85, 44, 28),
			ring('Bramble Eye', 12, 82, 40, 30, [regen(2)]),
			ring('Gloom Band', 21, 88, 22, 51, [strength(22)]),
			ring('Foe Knuckle', 9, 80, 29, 39),
			ring('Dawn Coil', 7, 54, 35, 37),
			ring('Storm Grip', 6, 39, 41, 35, [regen(3)]),
			ring('Rift Nail', 8, 90, 32, 19, [strength(15)])
		]
	}
}
