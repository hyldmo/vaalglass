export const WEAPON_SETS = [
	['Weapon 1', 'Weapon 2'],
	['Weapon 1 Swap', 'Weapon 2 Swap'],
	['Weapon 1 Set 3', 'Weapon 2 Set 3']
] as const

/** Path of Building 2 equipment slot names, including the second and third weapon sets. */
export const SLOTS = [
	...WEAPON_SETS.flat(),
	'Helmet',
	'Body Armour',
	'Gloves',
	'Boots',
	'Amulet',
	'Ring 1',
	'Ring 2',
	'Ring 3',
	'Belt',
	'Charm 1',
	'Charm 2',
	'Charm 3',
	'Flask 1',
	'Flask 2',
	'Arm 1',
	'Arm 2',
	'Leg 1',
	'Leg 2'
] as const
