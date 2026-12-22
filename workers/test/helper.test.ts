import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import pin from '../../engine/upstream.json'
import { pobCalculator } from '../../helper/calculator'
import { forget, type Saved, saveFile, sha256 } from '../../helper/files'
import { stashSage } from '../../helper/stashsage'
import { onlineFilterName, uploadFiles } from '../../helper/upload'
import { safeFilename } from '../../src/lib/filename'
import { readItem } from '../src/companion/price'
import { ringText } from './stashsage'

test('helper filenames follow Windows rules', () => {
	expect(safeFilename('con', '.filter')).toBe('_con.filter')
	expect(safeFilename('a/b:c?.filter. ', '.filter')).toBe('a-b-c-.filter')
	expect(safeFilename('../..', '.xml')).toBe('-.xml')
	expect(safeFilename(' . ', '.build')).toBe('vaalglass.build')
})

test('the helper never overwrites a file the player owns or changed', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'vaalglass-helper-'))
	try {
		const records: Record<string, Saved> = {}
		const live = new Set(['a', 'b'])
		const read = (name: string) => readFile(join(dir, name), 'utf8')
		await writeFile(join(dir, 'Starter.filter'), 'player')

		const save = (key: string, version: string) =>
			saveFile(dir, '.filter', { key, name: 'Starter', version }, `${key}${version}`, records, live)
		expect(await save('a', '1')).toBe(join(dir, 'Starter (Vaalglass).filter'))
		expect(await save('a', '2')).toBe(join(dir, 'Starter (Vaalglass).filter'))
		expect(await read('Starter (Vaalglass).filter')).toBe('a2')
		// Another live file with the same name gets its own path.
		expect(await save('b', '1')).toBe(join(dir, 'Starter (Vaalglass 2).filter'))

		await writeFile(join(dir, 'Starter (Vaalglass).filter'), 'edited')
		expect(await save('a', '3')).toBe(join(dir, 'Starter (Vaalglass 3).filter'))
		expect(await read('Starter.filter')).toBe('player')
		expect(await read('Starter (Vaalglass).filter')).toBe('edited')

		// A file the server no longer lists frees its unchanged path for a new key.
		live.delete('b')
		live.add('c')
		expect(await save('c', '1')).toBe(join(dir, 'Starter (Vaalglass 2).filter'))
		expect(Object.keys(records).sort()).toEqual(['a', 'c'])
	} finally {
		await rm(dir, { recursive: true, force: true })
	}
})

test('a renamed or removed key deletes only unchanged files the helper wrote', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'vaalglass-helper-'))
	try {
		const records: Record<string, Saved> = {}
		const live = new Set(['a', 'b', 'own'])
		const names = async () => (await readdir(dir)).sort()
		const save = (key: string, name: string, version: string) =>
			saveFile(dir, '.filter', { key, name, version }, `${key}${version}`, records, live)
		await save('a', 'Old', '1')
		await save('b', 'Edited', '1')
		await save('own', 'Mine', '1')
		records.own!.own = true
		await writeFile(join(dir, 'Edited.filter'), 'player')

		await save('a', 'New', '2')
		await save('b', 'Renamed', '2')
		expect(await names()).toEqual(['Edited.filter', 'Mine.filter', 'New.filter', 'Renamed.filter'])

		live.clear()
		await writeFile(join(dir, 'Renamed.filter'), 'player')
		for (const key of Object.keys(records)) await forget(records, key)
		expect(await names()).toEqual(['Edited.filter', 'Mine.filter', 'Renamed.filter'])
		// The player's own file keeps its record, so the upload pass does not send it up again.
		expect(Object.keys(records)).toEqual(['own'])

		// A new key with the same name never overwrites the player's own file.
		live.add('c')
		expect(await save('c', 'Mine', '1')).toBe(join(dir, 'Mine (Vaalglass).filter'))
		expect(await readFile(join(dir, 'Mine.filter'), 'utf8')).toBe('own1')
	} finally {
		await rm(dir, { recursive: true, force: true })
	}
})

test('the helper uploads each PoB2 build the player made once and keeps both sides of a conflict', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'vaalglass-helper-'))
	try {
		const records: Record<string, Saved> = {}
		const server = new Map<string, { name: string; xml: string; version: string }>()
		let clock = 0
		// Stands in for savedBuilds.save.
		const upload = async ({ id = crypto.randomUUID(), name, xml }: { id?: string; name: string; xml: string }) => {
			const version = String(++clock)
			server.set(id, { name, xml, version })
			return { id, version }
		}
		// One helper loop pass: the download sync, then the upload.
		const pass = async () => {
			const listing = [...server].map(([id, { name, version }]) => ({ key: `build:${id}`, name, version }))
			const live = new Set(listing.map(file => file.key))
			for (const file of listing)
				if (records[file.key]?.version !== file.version)
					await saveFile(dir, '.xml', file, server.get(file.key.slice('build:'.length))!.xml, records, live)
			await uploadFiles(
				'build',
				[{ dir, ext: '.xml' }],
				listing,
				records,
				({ content, ...input }) => upload({ ...input, xml: content }),
				() => undefined,
				() => undefined
			)
		}
		const names = async () => (await readdir(dir)).sort()
		const builds = () => [...server.values()].map(({ name, xml }) => ({ name, xml }))

		const { id } = await upload({ name: 'Duelist', xml: 'web' })
		await pass()
		// A file the helper wrote never goes up as a new build.
		expect(await names()).toEqual(['Duelist.xml'])
		expect(builds()).toEqual([{ name: 'Duelist', xml: 'web' }])

		await writeFile(join(dir, 'Witch.xml'), 'pc')
		await pass()
		await pass()
		expect(await names()).toEqual(['Duelist.xml', 'Witch.xml'])
		expect(builds()).toEqual([
			{ name: 'Duelist', xml: 'web' },
			{ name: 'Witch', xml: 'pc' }
		])

		await writeFile(join(dir, 'Witch.xml'), 'pc 2')
		await pass()
		expect(builds()).toEqual([
			{ name: 'Duelist', xml: 'web' },
			{ name: 'Witch', xml: 'pc 2' }
		])

		// Both sides changed the build, so each side's version becomes its own build and file.
		await writeFile(join(dir, 'Duelist.xml'), 'pc edit')
		await upload({ id, name: 'Duelist', xml: 'web edit' })
		await pass()
		await pass()
		expect(await names()).toEqual(['Duelist (Vaalglass).xml', 'Duelist.xml', 'Witch.xml'])
		expect(await readFile(join(dir, 'Duelist.xml'), 'utf8')).toBe('pc edit')
		expect(await readFile(join(dir, 'Duelist (Vaalglass).xml'), 'utf8')).toBe('web edit')
		expect(builds()).toEqual([
			{ name: 'Duelist', xml: 'web edit' },
			{ name: 'Witch', xml: 'pc 2' },
			{ name: 'Duelist', xml: 'pc edit' }
		])
	} finally {
		await rm(dir, { recursive: true, force: true })
	}
})

test('the helper uploads local and online filters once, and keeps online filters out of the game folder', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'vaalglass-helper-'))
	const online = join(dir, 'OnlineFilters')
	try {
		const records: Record<string, Saved> = {}
		const server = new Map<string, { name: string; text: string; version: string }>()
		let clock = 0
		// Stands in for saved.save.
		const upload = async ({
			id = crypto.randomUUID(),
			name,
			content
		}: {
			id?: string
			name: string
			content: string
		}) => {
			const version = String(++clock)
			server.set(id, { name, text: content, version })
			return { id, version }
		}
		const pass = async () => {
			const listing = [...server].map(([id, { name, version }]) => ({ key: `filter:${id}`, name, version }))
			const live = new Set(listing.map(file => file.key))
			for (const file of listing)
				if (records[file.key]?.version !== file.version)
					await saveFile(
						dir,
						'.filter',
						file,
						server.get(file.key.slice('filter:'.length))!.text,
						records,
						live
					)
			await uploadFiles(
				'filter',
				[
					{ dir, ext: '.filter' },
					{ dir: online, name: onlineFilterName }
				],
				listing,
				records,
				upload,
				() => undefined,
				() => undefined
			)
		}
		const filters = () => [...server.values()].map(({ name, text }) => ({ name, text }))
		const followed = '﻿#Online Item Filter\r\n#name:Semi-Strict\r\n#version:3\r\nShow\r\n'

		// The game has not made OnlineFilters yet.
		await writeFile(join(dir, 'Mine.filter'), 'Hide')
		await pass()
		expect(filters()).toEqual([{ name: 'Mine', text: 'Hide' }])

		await mkdir(online)
		await writeFile(join(online, 'a1b2c3'), followed)
		await writeFile(join(online, 'notes'), 'not a filter')
		await pass()
		await pass()
		expect(filters()).toEqual([
			{ name: 'Mine', text: 'Hide' },
			{ name: 'Semi-Strict', text: followed }
		])
		// The game already lists the online filter, so no copy lands beside the player's own.
		expect((await readdir(dir)).sort()).toEqual(['Mine.filter', 'OnlineFilters'])

		// The game syncs a new version of the followed filter.
		const updated = followed.replace('#version:3', '#version:4')
		await writeFile(join(online, 'a1b2c3'), updated)
		await pass()
		expect(filters()).toEqual([
			{ name: 'Mine', text: 'Hide' },
			{ name: 'Semi-Strict', text: updated }
		])
	} finally {
		await rm(dir, { recursive: true, force: true })
	}
})

test('the helper uploads PoB2 subfolder and planner builds once, and a web edit never deletes them', async () => {
	const root = await mkdtemp(join(tmpdir(), 'vaalglass-helper-'))
	const pob2 = join(root, 'Builds')
	const planner = join(root, 'buildplanner')
	try {
		await mkdir(join(pob2, 'Leveling'), { recursive: true })
		await mkdir(planner)
		const records: Record<string, Saved> = {}
		const server = new Map<string, { name: string; xml: string; version: string }>()
		let clock = 0
		// Stands in for savedBuilds.save, which turns a planner file into PoB XML.
		const upload =
			(convert = (content: string) => content) =>
			async ({ id = crypto.randomUUID(), name, content }: { id?: string; name: string; content: string }) => {
				const version = String(++clock)
				server.set(id, { name, xml: convert(content), version })
				return { id, version }
			}
		const pass = async () => {
			const listing = [...server].map(([id, { name, version }]) => ({ key: `build:${id}`, name, version }))
			const live = new Set(listing.map(file => file.key))
			for (const file of listing)
				if (records[file.key]?.version !== file.version)
					await saveFile(pob2, '.xml', file, server.get(file.key.slice('build:'.length))!.xml, records, live)
			const none = () => undefined
			await uploadFiles('build', [{ dir: pob2, ext: '.xml', deep: true }], listing, records, upload(), none, none)
			const convert = upload(json => `xml of ${json}`)
			await uploadFiles('build', [{ dir: planner, ext: '.build' }], listing, records, convert, none, none)
		}
		const builds = () => [...server.values()].map(({ name, xml }) => ({ name, xml }))

		await writeFile(join(pob2, 'Leveling', 'Witch.xml'), 'pc')
		await writeFile(join(planner, 'Monk.build'), '{"planner"}')
		await pass()
		await pass()
		expect(builds()).toEqual([
			{ name: 'Witch', xml: 'pc' },
			{ name: 'Monk', xml: 'xml of {"planner"}' }
		])
		expect(await readdir(pob2)).toEqual(['Leveling'])

		// Edits on the web land in the PoB2 folder. The player's subfolder and planner files stay as they were.
		for (const [id, build] of server)
			server.set(id, { ...build, xml: `${build.xml} edited`, version: String(++clock) })
		await pass()
		await pass()
		expect((await readdir(pob2)).sort()).toEqual(['Leveling', 'Monk.xml', 'Witch.xml'])
		expect(await readFile(join(pob2, 'Monk.xml'), 'utf8')).toBe('xml of {"planner"} edited')
		expect(await readFile(join(pob2, 'Leveling', 'Witch.xml'), 'utf8')).toBe('pc')
		expect(await readFile(join(planner, 'Monk.build'), 'utf8')).toBe('{"planner"}')
		expect(server.size).toBe(2)
	} finally {
		await rm(root, { recursive: true, force: true })
	}
})

/** Serves `files` by path like the Worker's /api/pob routes. Change the map to change the answers. */
async function serve(files: Record<string, Uint8Array | object>) {
	const server = createServer((request, response) => {
		const body = files[request.url ?? '']
		if (!body) return response.writeHead(404).end()
		response.end(body instanceof Uint8Array ? body : JSON.stringify(body))
	})
	await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
	return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() }
}

test('the helper calculator runs no file that fails its SHA-256 or names a path, and keeps none', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'vaalglass-calculator-'))
	const [runtime, bundle] = [sha256('runtime'), sha256('bundle')]
	const release = { game: '1.0', engine: pin.commit, tree: '1_0', patchRevision: 'p', fixes: [] }
	const files: Record<string, Uint8Array | object> = {
		'/api/pob/active.json': { ...release, wasm: { runtime, bundle } },
		[`/api/pob/${runtime}`]: Buffer.from('changed in transit'),
		[`/api/pob/${bundle}`]: Buffer.from('bundle')
	}
	const server = await serve(files)
	try {
		const calculate = pobCalculator(server.origin, dir, 'VaalglassHelper/1.0.0')
		const jobs = [{ xml: '<PathOfBuilding2/>', treeVersion: '1_0' }]
		const signal = new AbortController().signal
		await expect(calculate(jobs, signal)).rejects.toThrow('Calculator integrity check failed. No calculation ran.')
		files['/api/pob/active.json'] = { ...release, wasm: { runtime: '../../escape', bundle } }
		await expect(calculate(jobs, signal)).rejects.toThrow('No reviewed calculator is available on this server.')
		expect(await readdir(dir)).toEqual([])
	} finally {
		server.close()
		await rm(dir, { recursive: true, force: true })
	}
})

/** A ZIP archive with uncompressed files. */
function archive(files: Record<string, Uint8Array | object>) {
	const parts: Buffer[] = []
	const index: Buffer[] = []
	let offset = 0
	for (const [path, content] of Object.entries(files)) {
		const data = content instanceof Uint8Array ? Buffer.from(content) : Buffer.from(JSON.stringify(content))
		const name = Buffer.from(path)
		const local = Buffer.alloc(30)
		local.writeUInt32LE(0x04034b50, 0)
		local.writeUInt16LE(name.length, 26)
		const entry = Buffer.alloc(46)
		entry.writeUInt32LE(0x02014b50, 0)
		entry.writeUInt32LE(data.length, 20)
		entry.writeUInt32LE(data.length, 24)
		entry.writeUInt16LE(name.length, 28)
		entry.writeUInt32LE(offset, 42)
		parts.push(local, name, data)
		index.push(entry, name)
		offset += local.length + name.length + data.length
	}
	const end = Buffer.alloc(22)
	end.writeUInt32LE(0x06054b50, 0)
	end.writeUInt16LE(Object.keys(files).length, 10)
	end.writeUInt32LE(offset, 16)
	return Buffer.concat([...parts, ...index, end])
}

test('the helper prices a rare item from the StashSage pack on this PC, and never uses a changed or foreign pack', async () => {
	// One tree with one split: 100 ex from 80 Life, else 10 ex. A node is left, right, feature, value and default.
	const nodes = [
		[1, 2, 0, 80, 0],
		[-1, -1, 0, 10, 0],
		[-1, -1, 0, 100, 0]
	]
	const trees = Buffer.alloc(24 + 8 + 60)
	trees.write('SSXGB001', 'latin1')
	trees.writeUInt32LE(1, 8)
	trees.writeUInt32LE(3, 28)
	for (const [i, node] of nodes.entries())
		for (const [j, value] of node.entries())
			if (j === 3) trees.writeFloatLE(value, 32 + i * 20 + 12)
			else trees.writeInt32LE(value, 32 + i * 20 + j * 4)
	const scaled = {
		features: ['# to maximum life', '#% to fire resistance', '#% to cold resistance'],
		mean: [0, 0, 0],
		scale: [1, 1, 1]
	}
	const root = 'assets/models/test-league'
	const pack = archive({
		'assets/bundled_league.json': { id: 'test-league' },
		[`${root}/manifest.json`]: { league: { label: 'Test League' }, models: ['ring'] },
		[`${root}/features.json`]: {
			percent_defence: [],
			flat_defence: [],
			dps_omitted: [],
			dps_categories: [],
			extra_sockets: {}
		},
		[`${root}/quality.json`]: {},
		[`${root}/ring/model.json`]: {
			xgb: { ...scaled, clip_low: 0, clip_high: 1000, log_target: false },
			knn: {
				...scaled,
				rows: 3,
				sqrt_weights: [1, 1, 1],
				min_price: 1,
				max_price: 1000,
				training_conversion_snapshot: { captured_at: '2026-12-17T17:52:51.494448+00:00' }
			}
		},
		[`${root}/ring/trees.bin`]: trees,
		// The last ring costs more than the model's highest price, so it is no comparison.
		[`${root}/ring/knn.f32`]: new Uint8Array(new Float32Array([10, 0, 0, 85, 40, 30, 84, 43, 28]).buffer),
		[`${root}/ring/prices.f32`]: new Uint8Array(new Float32Array([2, 14, 5000]).buffer)
	})
	const files: Record<string, Uint8Array | object> = { '/pack.zip': pack }
	const server = await serve(files)
	const dir = await mkdtemp(join(tmpdir(), 'vaalglass-stashsage-'))
	const name = (sha: string, url = `${server.origin}/pack.zip`) => {
		files['/manifest.json'] = { mobile_pack: { url, sha256: sha, size: pack.length } }
	}
	try {
		const sage = stashSage(dir, 'VaalglassHelper/1.0.0', `${server.origin}/manifest.json`, server.origin)
		const item = readItem(ringText)
		if (!item) throw new Error('The ring did not parse')
		name(sha256('another pack'))
		await expect(sage.refresh()).rejects.toThrow('failed its integrity check')
		name('../../escape')
		await expect(sage.refresh()).rejects.toThrow('names no usable model pack')
		name(sha256(pack), 'https://example.com/pack.zip')
		await expect(sage.refresh()).rejects.toThrow('names no usable model pack')
		expect(await readdir(dir)).toEqual([])
		expect(await sage.price(ringText, item, 'Test League')).toBeUndefined()

		name(sha256(pack))
		expect([await sage.refresh(), await sage.refresh()]).toEqual([true, false])
		const priced = await sage.price(ringText, item, 'Test League')
		expect(priced).toMatchObject({ league: 'Test League', asOf: '2026-12-17T17:52:51.494Z', estimate: 100 })
		expect(priced?.listings.map(({ price, mods }) => [price, mods?.map(mod => mod.display)])).toEqual([
			[14, ['85 to maximum life', '40% to fire resistance', '30% to cold resistance']],
			[2, ['10 to maximum life']]
		])
		expect(await sage.price(ringText, item, 'Another League')).toBeUndefined()
		await writeFile(join(dir, sha256(pack)), 'changed on disk')
		expect(await sage.price(ringText, item, 'Test League')).toBeUndefined()
		expect(await readdir(dir)).toEqual([])
	} finally {
		server.close()
		await rm(dir, { recursive: true, force: true })
	}
})

// Agent-built local calculator files, absent in CI. One job takes about 40 s.
const tooling = new URL('../../.context/pob-tooling/', import.meta.url)
test('the helper calculator runs a real PoB2 job with the reviewed files and keeps them for the next run', {
	skip: !existsSync(new URL('READY.md', tooling)),
	timeout: 300_000
}, async () => {
	const dir = await mkdtemp(join(tmpdir(), 'vaalglass-calculator-'))
	const [code, data, xml] = await Promise.all([
		readFile(new URL('runtime.wasm', tooling)),
		readFile(new URL('bundle.bin', tooling)),
		readFile(new URL('../../engine/fixtures/three-sets.xml', import.meta.url), 'utf8')
	])
	const [runtime, bundle] = [sha256(code), sha256(data)]
	const server = await serve({
		'/api/pob/active.json': {
			game: pin.game,
			engine: pin.commit,
			tree: pin.tree,
			patchRevision: 'unused by clean jobs',
			fixes: [],
			wasm: { runtime, bundle }
		},
		[`/api/pob/${runtime}`]: code,
		[`/api/pob/${bundle}`]: data
	})
	try {
		const calculate = pobCalculator(server.origin, dir, 'VaalglassHelper/1.0.0')
		const [result] = await calculate(
			[{ xml, treeVersion: '1_0', clean: true, weaponSet: 1 }],
			new AbortController().signal
		)
		expect(result.version).toEqual({ upstream: pin.commit, game: pin.game, revision: 'clean', fixes: [] })
		expect(result.stats.Life).toBeGreaterThan(0)
		expect((await readdir(dir)).sort()).toEqual([bundle, runtime].sort())
	} finally {
		server.close()
		await rm(dir, { recursive: true, force: true })
	}
})
