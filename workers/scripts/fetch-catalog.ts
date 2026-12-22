// Materialize a private candidate from the revisions found by workers/scripts/discover.ts.
// --pob <dir> takes gems, skills and uniques from workers/scripts/export-pob.ts output instead of RePoE's PoB export.
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'

const {
	positionals: [report, directory],
	values: { pob: exported }
} = parseArgs({ allowPositionals: true, options: { pob: { type: 'string' } } })
if (!(report && directory)) throw new Error('Expected <discovery.json> <new source directory> [--pob <export dir>]')
const pin = z
	.object({
		game: z.string().regex(/^[0-9.]+$/),
		tree: z.string().regex(/^[0-9.]+$/),
		pob: z.string().regex(/^v[0-9.]+$/),
		engine: z.string().regex(/^[a-f0-9]{40}$/),
		exporter: z.string(),
		checksum: z.string()
	})
	.parse(JSON.parse(await readFile(report, 'utf8')))
const exile = `https://data.exiledata.dev/poe2/${pin.game}/`
const repo = 'https://repoe-fork.github.io/pob-data/poe2/'
const official = `https://raw.githubusercontent.com/grindinggear/poe2-skilltree-export/${pin.tree}/data.json`
const radiusSource = `https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/${pin.engine}/src/`
const checksums: Record<string, string> = {}
const local = exported
	? z
			.object({ upstream: z.string(), sources: z.record(z.string(), z.string()) })
			.parse(JSON.parse(await readFile(join(exported, 'version.json'), 'utf8')))
	: undefined
if (local && local.upstream !== pin.engine)
	throw new Error(`The PoB export is from ${local.upstream}, not ${pin.engine}. Export from that engine.`)
// Each source hash matches the raw file on GitHub at the engine commit.
for (const [path, hash] of Object.entries(local?.sources ?? {})) checksums[radiusSource + path] = hash
const pobFile = async (file: string) =>
	JSON.parse(exported ? await readFile(join(exported, file), 'utf8') : await download(repo + file))
async function download(url: string, expected?: string) {
	let response: Response | undefined
	for (let attempt = 0; attempt < 3; attempt++) {
		response = await fetch(url, { signal: AbortSignal.timeout(60000) })
		if (response.ok || (response.status !== 429 && response.status < 500) || attempt === 2) break
		await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt))
	}
	if (!response?.ok) throw new Error(`${url} returned ${response?.status}`)
	const raw = await response.text()
	const hash = createHash('sha256').update(raw).digest('hex')
	if (expected && hash !== expected) throw new Error(`Checksum mismatch for ${url}`)
	checksums[url] = hash
	return raw
}
const manifest = JSON.parse(await download(`${exile}manifest.json`, pin.checksum))
if (
	manifest.gameVersion !== pin.game ||
	!manifest.trees.some((t: { version: string }) => t.version === pin.tree.split('.').slice(0, 2).join('_'))
)
	throw new Error('Tree and game export do not match.')
async function gameFile(file: string) {
	const metadata = manifest.files.find((entry: { path: string }) => entry.path === `${file}.json`)?.min
	if (!metadata?.sha256) throw new Error(`Missing checksum for ${file}`)
	return JSON.parse(await download(`${exile + file}.min.json`, metadata.sha256))
}
async function exportedPob() {
	const version = (await download(repo)).match(/PoE 2 (v[0-9.]+)</)?.[1]
	if (!version) throw new Error('PoB export version not found. Run discovery and review compatibility.')
	return version
}
const kinds = ['spell', 'support', 'base', 'mod', 'keystone', 'notable', 'node', 'unique', 'effect'] as const
type Kind = (typeof kinds)[number]
const missing: string[] = []
const partial = new Set<Kind>()
/** Records a gap and the kinds that lack a record or a value because of it. Missing art leaves a kind complete. */
function gap(text: string, ...affected: Kind[]) {
	missing.push(text)
	for (const kind of affected) partial.add(kind)
}
// The RePoE export can lag a PoB2 release by days. Record the gap and keep the rest.
const exporterVersion = local ? pin.pob : await exportedPob()
if (exporterVersion !== pin.pob) {
	gap(`PoB data export is from ${exporterVersion}, not ${pin.pob}.`, 'spell', 'support', 'effect', 'unique')
	console.warn(missing.at(-1))
}
const tree = JSON.parse(await download(official))
const ascendants = new Map<string, string>()
for (const cls of tree.classes) for (const asc of cls.ascendancies) ascendants.set(asc.id, asc.name)
delete tree.nodes.root
// Several stats can share one text. The game's own passive table says which of them a node has.
const { passives } = await gameFile('passive_skill_trees/Default')
const passiveStats = new Map(
	Object.values<any>(passives).map(({ hash, stats }) => [String(hash), Object.keys(stats ?? {})])
)
for (const [id, node] of Object.entries<any>(tree.nodes)) {
	node.gameId = node.id
	node.statIds = passiveStats.get(id)
	node.out = node.out.filter((id: string) => id !== 'root')
	node.in = node.in.filter((id: string) => id !== 'root')
	node.ascendancyName = ascendants.get(node.ascendancyId) ?? node.ascendancyId
	node.stats ??= []
}
const bases: Record<string, any> = Object.fromEntries(
	Object.entries(await gameFile('base_items')).map(([id, base]) => [`base/${id}`, base])
)
const mods = await gameFile('mods')
const translations = await gameFile('stat_translations/stat_descriptions')
// The tree text comes from these. They fall back to the general descriptions.
const passiveTranslations = await gameFile('stat_translations/passive_skill_stat_descriptions')
for (const [id, base] of Object.entries<any>(bases)) {
	if (!(base.name && ['released', 'unique_only'].includes(base.release_state))) {
		delete bases[id]
		continue
	}
	base.implicits = (base.implicits ?? []).filter((mod: string) => {
		if (!mods[mod]) gap(`Missing implicit ${mod} on ${id}`, 'base')
		return mods[mod]
	})
}
for (const [id, mod] of Object.entries<any>(mods)) {
	mod.stats ??= []
	mod.groups ??= []
	mod.spawn_weights ??= []
	mod.text =
		mod.stats.map((s: { id: string; min: number; max: number }) => `${s.id} (${s.min}–${s.max})`).join('\n') ||
		mod.name ||
		id
}
const gems = await pobFile('Gems.json')
const skills: Record<string, any> = {}
for (const group of exported
	? await readdir(join(exported, 'Skills'))
	: ['act_int', 'act_str', 'act_dex', 'sup_int', 'sup_str', 'sup_dex', 'other', 'glove', 'spectre'].map(
			group => `${group}.json`
		)) {
	Object.assign(skills, await pobFile(`Skills/${group}`))
}
const effects: Record<string, unknown> = {}
for (const [id, gem] of Object.entries<any>(gems)) {
	const skill = skills[gem.grantedEffectId]
	const type = skill?.support || gem.gemType === 'Support' ? 'support' : 'spell'
	if (!skill) {
		gap(`Missing skill ${gem.grantedEffectId}`, type, 'effect')
		delete gems[id]
		continue
	}
	const stats: string[] = [
		...new Set<string>(
			(skill.statSets ?? [])
				.flatMap((set: any) => [
					...(set.stats ?? []),
					...(set.constantStats ?? []).map((pair: [string, number]) => pair[0])
				])
				.filter((s: unknown) => typeof s === 'string')
		)
	]
	const effect = `effect/${gem.grantedEffectId}`
	const tags = Object.keys(gem.tags ?? {})
	effects[effect] = { name: skill.name ?? gem.name, tags, stats, text: skill.description ?? '', verified: true }
	gems[id] = {
		name: gem.name,
		type,
		gameId: gem.gameId,
		description: skill.description ?? '',
		tags,
		stats,
		effects: [effect],
		family: gem.gemFamily,
		families: skill.gemFamily,
		fromItem: !!skill.fromItem,
		supportGemsOnly: !!skill.supportGemsOnly,
		skillId: gem.grantedEffectId,
		levels: Object.entries<any>(skill.levels ?? {}).flatMap(([i, row]) =>
			row
				? {
						...row,
						level: Number(i) + Number(Array.isArray(skill.levels)),
						costs: row.cost,
						cost: row.cost?.Mana ?? (typeof row.cost === 'number' ? row.cost : undefined)
					}
				: []
		),
		castTime: skill.castTime,
		skillTypes: Object.keys(skill.skillTypes ?? {}).map(Number),
		additionalSkills: Object.entries(gem).flatMap(([key, ref]) => {
			if (!key.startsWith('additionalGrantedEffectId') || typeof ref !== 'string') return []
			const effect = skills[ref]
			if (!effect) {
				gap(`Missing additional skill ${ref}`, type)
				return []
			}
			return effect.support || effect.cannotBeSupported
				? []
				: [
						{
							name: effect.name,
							skillTypes: Object.keys(effect.skillTypes ?? {}).map(Number),
							minionTypes: Object.keys(effect.minionSkillTypes ?? {}).map(Number)
						}
					]
		}),
		minionTypes: Object.keys(skill.minionSkillTypes ?? {}).map(Number),
		requireSkillTypes: skill.requireSkillTypes ?? [],
		excludeSkillTypes: skill.excludeSkillTypes ?? [],
		ignoreMinionTypes: skill.ignoreMinionTypes ?? false,
		lineage: !!skill.isLineage,
		isTrigger: !!skill.isTrigger,
		cannotBeSupported: !!skill.cannotBeSupported,
		statSets: skill.statSets
	}
}
const gemIds = new Map(Object.entries<any>(gems).map(([id, gem]) => [gem.name, id]))
const uniques: Record<string, unknown> = {}
const pinned = JSON.parse(await readFile(new URL('../../engine/upstream.json', import.meta.url), 'utf8'))
const radii = await download(`${radiusSource}Modules/Data.lua`)
const constants = await download(`${radiusSource}Data/Misc.lua`)
const multiplier = Number(constants.match(/"PassiveTreeJewelDistanceMultiplier"\] = ([\d.]+)/)?.[1])
/** PoB2's jewel radius in tree units, such as "Medium" or "Very Large". NaN when PoB2 lacks it. */
const jewelRadius = (label: string) =>
	Number(radii.match(new RegExp(`inner = 0, outer = (\\d+)[^\\n]*label = "${label}"`))?.[1]) * multiplier
// A passive that names a jewel radius, such as the Medium Radius of Entwined Realities, carries its size.
for (const node of Object.values<any>(tree.nodes)) {
	const label = node.stats.join('\n').match(/\b(Small|Medium|Large|Very Large) Radius\b/)?.[1]
	if (!label) continue
	if (pin.engine === pinned.commit && jewelRadius(label)) node.radius = jewelRadius(label)
	else
		gap(
			`Review the ${label} radius of passive ${node.name} against this engine version.`,
			node.isKeystone ? 'keystone' : node.isNotable ? 'notable' : 'node'
		)
}

const baseNames = new Set(Object.values<any>(bases).map(base => base.name))
const files = exported
	? await readdir(join(exported, 'Uniques'))
	: Array.from((await download(`${repo}Uniques/`)).matchAll(/href="[.]\/([\w-]+[.]json)"/g), m => m[1])
if (!files.length) throw new Error('No PoB unique files discovered')
/** Name, base and other lines of a unique in PoB's format. */
function pobUnique(raw: string) {
	const [name, ...all] = raw.trim().split(/\r?\n/)
	// PoB selects the last Version unless the item names one, and a {version:...} line, the base too, applies
	// only to the versions it lists. Keep the selected version.
	const selected =
		Number(all.find(x => x.startsWith('Selected Version: '))?.slice(18)) ||
		all.filter(x => x.startsWith('Version: ')).length
	const [base, ...lines] = all.flatMap(line => {
		const tag = line.match(/\{version:([^}]*)\}/)
		if (!tag) return /^(Selected )?Version: /.test(line) ? [] : [line]
		return tag[1].match(/\d+/g)?.map(Number).includes(selected) ? [line.replace(tag[0], '')] : []
	})
	return { name, base, lines }
}
for (const file of files) {
	const records = Object.values<string>(await pobFile(`Uniques/${file}`))
	if (!records.length) continue
	// PoB2 writes these texts from files that name each modifier by its game ID. Those give the stats of each unique.
	const source = await download(`${radiusSource}Export/Uniques/${file.replace('.json', '.lua')}`)
	const uniqueStats = new Map<string, string[]>()
	for (const [, raw] of source.matchAll(/\[\[(.*?)\]\]/gs)) {
		const { name, base, lines } = pobUnique(raw)
		const own = lines.map(line => mods[line.replace(/\{[^}]*\}/g, '').match(/^\w+/)?.[0] ?? ''])
		uniqueStats.set(
			`${name}/${base}`,
			own.flatMap(mod => mod?.stats.map((stat: { id: string }) => stat.id) ?? [])
		)
	}
	for (const raw of records) {
		const { name, base, lines } = pobUnique(raw)
		if (!baseNames.has(base)) {
			gap(`Unresolved unique base for ${name}`, 'unique')
			continue
		}
		const key = `unique/${name}/${base}`
		const variants = lines.filter(x => x.startsWith('Variant: ')).map(x => x.slice(9))
		const mods = lines.filter(x => x && !/^(Variant|Implicits|League|Source|Requires|LevelReq):/.test(x))
		const grants = mods.flatMap(line => {
			const skill = line.match(/Grants Skill: Level \S+ (.+)$/)?.[1]
			if (!skill) return []
			const gem = gemIds.get(skill)
			if (!gem) gap(`Unknown granted skill on ${name}: ${skill}`, 'unique')
			return gem ? [gem] : []
		})
		if (uniques[key]) throw new Error(`Duplicate unique ${key}`)
		const jewel: Record<string, unknown> = {}
		if (name === 'Undying Hate') {
			const tributes = mods.flatMap(line => line.match(/in tribute to (.+)$/)?.[1] ?? [])
			const bounds = mods.join(' ').match(/\((\d+)-(\d+)\) souls/)
			if (bounds) {
				jewel.seedMin = Number(bounds[1])
				jewel.seedMax = Number(bounds[2])
			}
			if (tributes.length) jewel.tributes = tributes
			if (pin.engine === pinned.commit && mods.includes('Radius: Very Large') && jewelRadius('Very Large')) {
				jewel.radius = jewelRadius('Very Large')
				jewel.radiusSource = radiusSource
			} else gap('Review the jewel radius against this engine version.', 'unique')
		}
		uniques[key] = { name, base, mods, statIds: uniqueStats.get(`${name}/${base}`), variants, grants, ...jewel }
	}
}
if (!local && (await exportedPob()) !== exporterVersion)
	throw new Error('PoB export changed during the fetch. Run discovery and review compatibility.')

// Inventory art by entry ID. RePoE keys items by game ID, and uniques by name.
// Art is optional. When RePoE lags the game or fails to load, the import records a gap and keeps the rest.
const repoe = 'https://repoe-fork.github.io/poe2/'
const repoeVersion = await download(`${repoe}version.txt`).then(
	text => text.trim(),
	() => 'unavailable'
)
if (repoeVersion !== pin.game) {
	gap(`Item art is from RePoE ${repoeVersion}, not game ${pin.game}.`)
	console.warn(missing.at(-1))
}
const art: Record<string, { path: string; width: number; height: number }> = {}
try {
	const itemArt = JSON.parse(await download(`${repoe}base_items.json`))
	const uniqueArt = new Map(
		Object.values<any>(JSON.parse(await download(`${repoe}uniques.json`)))
			.filter(unique => !unique.is_alternate_art)
			.map(unique => [unique.name, unique])
	)
	for (const [id, record, label] of [
		...Object.keys(bases).map(id => [id, itemArt[id.slice('base/'.length)], id]),
		...Object.entries<any>(gems).map(([id, gem]) => [id, itemArt[gem.gameId] ?? itemArt[id], gem.name]),
		...Object.entries<any>(uniques).map(([id, unique]) => [id, uniqueArt.get(unique.name), unique.name])
	]) {
		const file = record?.visual_identity?.dds_file
		if (file)
			art[id] = {
				path: file.replace(/\.dds$/, ''),
				width: record.inventory_width,
				height: record.inventory_height
			}
		else gap(`No art for ${label}`)
	}
} catch (error) {
	gap(`No item art: ${error instanceof Error ? error.message : error}`)
	console.warn(missing.at(-1))
}

const retrievedAt = new Date().toISOString()
// Rights reviewed 2026-12-14: GGG publishes the tree export for tool developers. The other sources extract
// GGG-owned game data with no licence of their own, the common basis for fan tools. Hosting and display
// require the non-affiliation notice and no commercial use. Bulk redistribution stays off.
function source(id: string, name: string, url: string, revision: string, files: string[]) {
	return {
		id,
		name,
		url,
		revision,
		retrievedAt,
		files,
		rights: id === 'ggg' ? 'ggg-official-export' : 'ggg-owned-fan-tool-use',
		permittedUses: ['hosted-processing', 'public-display'],
		attribution: `Grinding Gear Games and ${name}`,
		upstreamChecksums: Object.fromEntries(Object.entries(checksums).filter(([key]) => key.startsWith(url)))
	}
}
const pobFiles = ['gems.json', 'effects.json', 'uniques.json']
const sources = [
	source('exiledata', 'ExileData', exile, pin.game, [
		'base_items.json',
		'mods.json',
		'stat_translations.json',
		'passive_stat_translations.json'
	]),
	local
		? source('pob', 'Path of Building 2', `${radiusSource}Data/`, pin.engine, pobFiles)
		: source('pob', 'RePoE PoB2 export', repo, `${exporterVersion}@${pin.exporter}`, pobFiles),
	source('pob-radius', 'PoB2 jewel radii and unique modifiers', radiusSource, pin.engine, []),
	source('repoe', 'RePoE PoE2 export', repoe, repoeVersion, ['art.json']),
	source('ggg', 'PoE 2 skill tree', official, pin.tree, ['tree.json'])
]
const revision = `${pin.game}-${pin.engine.slice(0, 10)}-${createHash('sha256').update(JSON.stringify(checksums)).digest('hex').slice(0, 10)}`
await mkdir(directory)
for (const [file, record] of Object.entries({
	tree,
	gems,
	base_items: bases,
	mods,
	uniques,
	effects,
	art,
	stat_translations: translations,
	passive_stat_translations: passiveTranslations,
	manifest: {
		engine: pin.engine,
		game: pin.game,
		revision,
		tree: pin.tree,
		sources,
		// The importer marks a kind partial too when a line of it has no stat ID.
		coverage: Object.fromEntries(kinds.map(kind => [kind, partial.has(kind) ? 'partial' : 'complete'])),
		gaps: missing
	}
})) {
	await writeFile(join(directory, `${file}.json`), JSON.stringify(record))
}
console.info({ revision, gaps: missing.length })
