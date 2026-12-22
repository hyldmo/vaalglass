// Prices a copied rare item on this PC with StashSage's models, by permission of its author. StashSage publishes them
// as a "mobile pack" of plain numbers and JSON. The item rules below follow prepare_item_features in StashSage's
// poe2trade/utils/gui_utils.py, because the models only fit items that are read the same way.
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import type { Item, Listing } from '../workers/src/companion/price.ts'
import { sha256 } from './files.ts'

export type Estimate = { league: string; asOf: string; estimate: number; listings: Listing[] }
type Rules = {
	percent_defence: string[]
	dps_omitted: string[]
	flat_defence: string[]
	dps_categories: string[]
	extra_sockets: Record<string, number>
}
type Scaled = { features: string[]; mean: number[]; scale: number[] }
type Model = {
	xgb: Scaled & { clip_low: number; clip_high: number; log_target: boolean }
	knn: Scaled & {
		rows: number
		sqrt_weights: number[]
		min_price: number
		max_price: number
		training_conversion_snapshot: { captured_at: string }
	}
}
type Slot = 'implicit' | 'enchant' | 'rune' | 'explicit'
type Roll = { pattern: string; value: number; average: number }

const MANIFEST = 'https://rheinze08.github.io/StashSage/update-manifest.json'
const RELEASES = 'https://github.com/rheinze08/StashSage/releases/download/'
const MAX_BYTES = 200_000_000
// The nearest listings that a check keeps. The Price check page filters them.
const NEAREST = 50

/** Reads one file of a ZIP archive, or undefined when the archive does not list it. */
function unzip(zip: Buffer, name: string) {
	const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'))
	let at = zip.readUInt32LE(end + 16)
	for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
		const [size, extra, comment] = [28, 30, 32].map(offset => zip.readUInt16LE(at + offset))
		if (zip.toString('utf8', at + 46, at + 46 + size) === name) {
			const local = zip.readUInt32LE(at + 42)
			const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
			const data = zip.subarray(start, start + zip.readUInt32LE(at + 20))
			return zip.readUInt16LE(at + 10) ? inflateRawSync(data, { maxOutputLength: MAX_BYTES }) : data
		}
		at += 46 + size + extra + comment
	}
}

const round = (value: number) => Math.round(value * 1e4) / 1e4
const NUMBER = /\d+(?:\.\d+)?/g
// Advanced copies add each roll's range or tier, as in 88(85-109)% and +6(4).
const plain = (line: string) =>
	line
		.replace(/(?<=\d)\s*\(\s*[+-]?\d+(?:\.\d+)?(?:\s*-\s*[+-]?\d+(?:\.\d+)?)?\s*\)/g, '')
		.replace(/\((implicit|rune|enchant|augmented|crafted|fractured|desecrated)\)/gi, '')
		.replace(/[()]/g, '')
		.replace(/\s+/g, ' ')
		.trim()

/** The pattern and the average roll. A line without a number has no value, and a distance such as 6m does not count. */
function roll(line: string) {
	const text = plain(line)
		.toLowerCase()
		.replace(/^\+\s*/, '')
	const values = text
		.replace(/\b\d+(?:\.\d+)?\s*(?:-\s*\d+(?:\.\d+)?)?\s*m\b/g, '')
		.match(NUMBER)
		?.map(Number)
	return {
		pattern: text.replace(NUMBER, '#').replace(/^grants skills?\s*:\s*/, ''),
		value: values && (values[0] + values[values.length - 1]) / 2
	}
}

/** Splits one roll of two attributes or two resistances into both. */
function split(line: string) {
	const pair =
		/\bto (strength|dexterity|intelligence) and (strength|dexterity|intelligence)\b/i.exec(line) ??
		/\bto (cold|fire|lightning|chaos) and (cold|fire|lightning|chaos)( resistance)s?\b/i.exec(line)
	return pair ? [pair[1], pair[2]].map(name => line.replace(pair[0], `to ${name}${pair[3] ?? ''}`)) : [line]
}

/** The slot that an advanced copy's { Prefix Modifier ... } line gives the lines below it. */
function headed(line: string): Slot | 'ignore' | undefined {
	const kind = /^\{\s*(.*?)\s*\}$/.exec(line)?.[1].toLowerCase()
	if (kind === undefined) return
	if (kind.includes('corruption enhancement')) return 'explicit'
	if (kind.startsWith('enhancement')) return 'ignore'
	const slot = /(implicit|enchant|rune) modifier/.exec(kind)?.[1] as Slot | undefined
	return slot ?? (/(explicit|prefix|suffix|fractured|desecrated|crafted) modifier/.test(kind) ? 'explicit' : 'ignore')
}

const LIMITS: Record<Slot, number> = { implicit: 3, enchant: 3, rune: 6, explicit: 10 }
const STATE = /^(corrupted|mirrored|unidentified|split|unmodifiable|fractured item|sanctified)$/i
const NOISE =
	/^note:|^can be used in a (personal )?map device|allocates |can only be equipped if you are wielding a bow|place into an allocated jewel socket/i

/** The modifier lines of a copied item by slot, each with its pattern and value. */
function readMods(lines: string[], category: string) {
	const mods: Record<Slot, Roll[]> = { implicit: [], enchant: [], rune: [], explicit: [] }
	const count = { implicit: 0, enchant: 0, rune: 0, explicit: 0 }
	const basic = !lines.some(headed)
	let current: Slot | 'ignore' | undefined
	for (const line of lines) {
		const header = headed(line)
		if (header || line.startsWith('--------')) {
			current = header
			continue
		}
		if (STATE.test(line) || NOISE.test(line)) continue
		const tag = /\((implicit|enchant|rune|fractured|desecrated|crafted)\)/i.exec(line)?.[1].toLowerCase()
		let slot = tag ? (tag in mods ? (tag as Slot) : 'explicit') : current
		if (/^grants skill/i.test(line)) slot = 'implicit'
		// Quoted lines are flavour text.
		else if (!slot && basic && !line.startsWith('"')) slot = 'explicit'
		if (!slot || slot === 'ignore') continue
		for (const part of split(line)) {
			if (count[slot]++ >= LIMITS[slot]) continue
			if (/^(shield|buckler)$/.test(category) && /^grants skill:.*(raise shield|parry)/i.test(part)) continue
			const { pattern, value } = roll(part)
			// The models count a modifier without a number as 1.
			const known = value ?? (slot === 'implicit' || slot === 'explicit' || category === 'tablet' ? 1 : undefined)
			if (known !== undefined) mods[slot].push({ pattern, value: round(known), average: known })
		}
	}
	return mods
}

const SINGULAR: Record<string, string> = {
	boots: 'boots',
	gloves: 'gloves',
	staves: 'staff',
	quarterstaves: 'quarterstaff',
	foci: 'focus'
}
const TYPES = ['physical', 'fire', 'cold', 'lightning', 'chaos']
const DEFENCES = { ar: 'Armour', ev: 'Evasion Rating', es: 'Energy Shield' }

/** The name of the model for a copied rare item, and the item's value for each feature that is not zero. */
export function readFeatures(text: string, item: Item, rules: Rules, quality: Record<string, string[]>) {
	const name = item.itemClass.toLowerCase().replace(/ /g, '_')
	const category =
		SINGULAR[name] ??
		name.replace(/s$/, '').replace(/^(one|two)_hand_(mace|sword)$/, (hand, _, kind) => `${kind}_${hand}`)
	const all = text.split(/\r?\n/).map(line => line.trim())
	const uses = all.find(line => /^\d+ uses? remaining$/i.test(line))
	const lines = all.filter(line => line && line !== uses)
	const level = lines.findIndex(line => /^Item Level: \d/i.test(line))
	const head = lines.slice(0, level + 1)
	const mods = readMods(lines.slice(level + 1), category)
	const property = (label: string) => head.find(line => line.startsWith(`${label}: `))?.slice(label.length + 2) ?? ''
	const figure = (label: string) => Number(/\d+(?:\.\d+)?/.exec(property(label))?.[0] ?? 0)
	const row = new Map<string, number>()
	const add = (key: string, value: number) => row.set(key, (row.get(key) ?? 0) + value)
	if (uses) row.set('remaining_uses', Number.parseInt(uses, 10))
	if (category in rules.extra_sockets) {
		const sockets = property('Sockets').match(/S/g)?.length ?? 0
		row.set('extra_sockets', Math.max(0, sockets - rules.extra_sockets[category]))
	}

	// Catalysts raise the explicit rolls of one kind on jewellery. The models hold the rolls without them.
	const catalyst = /^Quality \((.+) Modifiers\): \+?(\d+)%/im.exec(head.join('\n'))
	if (catalyst && /^(ring|amulet|belt)$/.test(category))
		for (const mod of mods.explicit)
			if (quality[catalyst[1]]?.includes(mod.pattern))
				mod.value = round(mod.value / (1 + Number(catalyst[2]) / 100))

	const own = [...mods.implicit, ...mods.enchant, ...mods.explicit]
	const skip = new Set<string>()
	let model = category
	const worn = /^(boots|gloves|helmet|body_armour|shield|buckler|focus)$/.test(category)
	if (rules.dps_categories.includes(category)) {
		for (const pattern of rules.dps_omitted) skip.add(pattern)
		// The models hold the damage per second without quality and runes.
		const runes = (pattern: string) =>
			mods.rune.reduce((sum, mod) => sum + (mod.pattern === pattern ? mod.average : 0), 0)
		const speed = figure('Attacks per Second')
		const more = (1 + figure('Quality') / 100) * (1 + runes('#% increased physical damage') / 100)
		let total = 0
		for (const type of TYPES) {
			const range = property(`${type[0].toUpperCase()}${type.slice(1)} Damage`)
				.match(NUMBER)
				?.map(Number) ?? [0]
			const hit = (range[0] + (range[1] ?? range[0])) / 2 / (type === 'physical' ? more : 1)
			const dps = Math.max(0, hit - runes(`adds # to # ${type} damage`)) * speed
			row.set(`dps_${type}`, dps)
			total += dps
		}
		row.set('dps_total', total)
		row.set('crit_chance', figure('Critical Hit Chance'))
	} else if (worn) {
		for (const pattern of [...rules.percent_defence, ...rules.flat_defence]) skip.add(pattern)
		// The models hold the defences without quality and runes.
		const increased = Math.max(
			0,
			...own.filter(mod => rules.percent_defence.includes(mod.pattern)).map(mod => mod.value)
		)
		const runes =
			mods.rune.find(mod => mod.pattern === '#% increased armour, evasion and energy shield')?.value ?? 0
		const base = (1 + figure('Quality') / 100) * (1 + (increased + runes) / 100)
		const kinds = Object.entries(DEFENCES).flatMap(([key, label]) => {
			const value = (figure(label) / base) * (1 + increased / 100)
			row.set(`${key}_norm`, value)
			return value ? [key] : []
		})
		if (category === 'shield' || category === 'buckler') {
			skip.add('#% increased block chance')
			row.set('block_norm', figure('Block chance'))
		}
		model = `${category}_${kinds.length === 3 ? 'all_three' : `${kinds.join('_')}_only`}`
	} else if (category === 'jewel') model = item.base.toLowerCase().replace(/ /g, '_')
	else if (category === 'tablet') model = item.base.toLowerCase().replace(/^(\w+) tablet$/, 'tablet_$1')

	if (category === 'belt') {
		const slots = [...mods.rune, ...own].filter(mod => mod.pattern.includes('charm slot'))
		row.set('has # charm slots', Math.max(1, ...slots.map(mod => Math.trunc(mod.value))))
	}
	for (const { pattern, value } of own)
		if (!(pattern.includes('charm slot') || skip.has(pattern))) add(pattern, value)
	return { model, row: new Map([...row].map(([key, value]) => [key, round(value)])) }
}

const floats = (data: Buffer) =>
	new Float32Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length) as ArrayBuffer)

/** The price in exalted orbs that StashSage's gradient-boosted trees give an item. */
function predict(model: Model['xgb'], trees: Buffer, row: Map<string, number>) {
	if (trees.toString('latin1', 0, 8) !== 'SSXGB001') throw new Error('Unknown StashSage model format')
	const values = Float32Array.from(model.features, (key, i) => ((row.get(key) ?? 0) - model.mean[i]) / model.scale[i])
	const count = trees.readUInt32LE(8)
	const nodes = 24 + 4 * (count + 1)
	let sum = trees.readFloatLE(16)
	for (let tree = 0; tree < count; tree++) {
		const first = trees.readUInt32LE(24 + 4 * tree)
		let node = nodes + 20 * first
		// A node holds its left and right child, its feature and its threshold. A leaf has no child and holds a value.
		for (let left = trees.readInt32LE(node); left >= 0; left = trees.readInt32LE(node)) {
			const lower = values[trees.readInt32LE(node + 8)] < trees.readFloatLE(node + 12)
			node = nodes + 20 * (first + (lower ? left : trees.readInt32LE(node + 4)))
		}
		sum += trees.readFloatLE(node + 12)
	}
	const clipped = Math.min(model.clip_high, Math.max(model.clip_low, sum))
	return Math.max(0, model.log_target ? Math.expm1(clipped) : clipped)
}

/** The listings nearest to an item, nearest first, with their rolls and asks in exalted orbs. */
function nearest(model: Model['knn'], rows: Float32Array, prices: Float32Array, row: Map<string, number>, item: Item) {
	const { features, mean, sqrt_weights: weights } = model
	const width = features.length
	const scale = model.scale.map(value => value || 1)
	const query = Float32Array.from(features, (key, i) => (((row.get(key) ?? 0) - mean[i]) / scale[i]) * weights[i])
	const distances = new Float64Array(model.rows)
	for (let i = 0, at = 0; i < model.rows; i++)
		for (let j = 0; j < width; j++, at++) distances[i] += (rows[at] - query[j]) ** 2
	// The pack rounds prices to 32 bits, so a listing at exactly the limit would else fall outside it.
	const highest = Math.fround(model.max_price)
	const order = [...distances.keys()]
		.filter(i => prices[i] >= model.min_price && prices[i] <= highest)
		.sort((a, b) => distances[a] - distances[b] || a - b)

	const elemental = (value: (key: string) => number) => value('dps_fire') + value('dps_cold') + value('dps_lightning')
	const figures = {
		pdps: (value: (key: string) => number) => value('dps_physical'),
		edps: elemental,
		ar: (value: (key: string) => number) => value('ar_norm'),
		ev: (value: (key: string) => number) => value('ev_norm'),
		es: (value: (key: string) => number) => value('es_norm')
	}
	const seen = new Set<string>()
	const listings: Listing[] = []
	for (const i of order) {
		if (listings.length === NEAREST) break
		const values = new Map(
			features.map((key, j) => [
				key,
				weights[j] ? Math.round(((rows[i * width + j] / weights[j]) * scale[j] + mean[j]) * 100) / 100 : 0
			])
		)
		const listing: Listing = {
			// The pack holds no item names and no bases.
			name: 'Similar item',
			category: item.itemClass,
			price: Number(prices[i].toPrecision(6)),
			// The models leave out quality and runes, so each figure is what the listing has with this item's own.
			...Object.fromEntries(
				Object.entries(figures).flatMap(([key, read]) => {
					const shown = item[key as keyof typeof figures]
					const base = read(name => row.get(name) ?? 0)
					const value = read(name => values.get(name) ?? 0) * (shown && base ? shown / base : 1)
					return shown ? [[key, Math.round(value * 10) / 10]] : []
				})
			),
			mods: [...values].flatMap(([pattern, value]) =>
				value && (pattern.includes('#') || pattern.includes(' '))
					? [
							{
								pattern,
								value,
								// The pack holds the average of a range such as Adds 8 to 13 Fire damage.
								display: pattern.replace('# to #', '#').replace('#', String(value))
							}
						]
					: []
			)
		}
		// The same listing twice counts once.
		const key = JSON.stringify(listing)
		if (seen.has(key)) continue
		seen.add(key)
		listings.push(listing)
	}
	return listings
}

/** Keeps StashSage's newest pack in `dir` and prices rare items with it. */
export function stashSage(dir: string, userAgent: string, manifest = MANIFEST, releases = RELEASES) {
	const get = async (url: string) => {
		const response = await fetch(url, {
			headers: { 'User-Agent': userAgent },
			signal: AbortSignal.timeout(10 * 60_000)
		})
		if (!response.ok) throw new Error(`StashSage's download answered ${response.status}`)
		return response
	}
	const packs = async () => (await readdir(dir).catch(() => [])).filter(name => /^[a-f0-9]{64}$/.test(name))

	/** Downloads the newest pack, about 45 MB, unless this PC has it. True when it did. */
	async function refresh() {
		const { mobile_pack: pack } = (await (await get(manifest)).json()) as {
			mobile_pack?: { url?: unknown; sha256?: unknown; size?: unknown }
		}
		const hash = String(pack?.sha256)
		// The hash also names the file, so nothing else may reach the path.
		if (!(/^[a-f0-9]{64}$/.test(hash) && URL.parse(String(pack?.url))?.href.startsWith(releases)))
			throw new Error('StashSage names no usable model pack')
		if (!(Number(pack?.size) <= MAX_BYTES)) throw new Error('The StashSage model pack is too large')
		const kept = await packs()
		if (kept.includes(hash)) return false
		const bytes = new Uint8Array(await (await get(String(pack?.url))).arrayBuffer())
		if (sha256(bytes) !== hash) throw new Error('The StashSage model pack failed its integrity check')
		await mkdir(dir, { recursive: true })
		await writeFile(join(dir, 'pack.tmp'), bytes)
		await rename(join(dir, 'pack.tmp'), join(dir, hash))
		for (const name of kept) await rm(join(dir, name), { force: true })
		return true
	}

	/** Prices a rare item in `league`. Undefined without a pack or a model for this league and item. */
	async function price(text: string, item: Item, league: string): Promise<Estimate | undefined> {
		const [hash] = await packs()
		if (!hash) return
		const zip = await readFile(join(dir, hash))
		if (sha256(zip) !== hash) {
			// The next refresh downloads it again.
			await rm(join(dir, hash), { force: true })
			return
		}
		const file = (name: string) => {
			const data = unzip(zip, `assets/${name}`)
			if (!data) throw new Error(`The StashSage model pack has no ${name}`)
			return data
		}
		const json = <T>(name: string) => JSON.parse(file(name).toString('utf8')) as T
		const root = `models/${json<{ id: string }>('bundled_league.json').id}`
		const about = json<{ league: { label: string }; models: string[] }>(`${root}/manifest.json`)
		if (about.league.label.toLowerCase() !== league.toLowerCase()) return
		const { model, row } = readFeatures(text, item, json(`${root}/features.json`), json(`${root}/quality.json`))
		if (!about.models.includes(model)) return
		const { xgb, knn } = json<Model>(`${root}/${model}/model.json`)
		return {
			league,
			asOf: new Date(knn.training_conversion_snapshot.captured_at).toISOString(),
			estimate: predict(xgb, file(`${root}/${model}/trees.bin`), row),
			listings: nearest(
				knn,
				floats(file(`${root}/${model}/knn.f32`)),
				floats(file(`${root}/${model}/prices.f32`)),
				row,
				item
			)
		}
	}
	return { refresh, price }
}
