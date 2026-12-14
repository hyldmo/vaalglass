import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { uploadBuilds } from '../../helper/builds'
import { forget, type Saved, safeFilename, saveFile } from '../../helper/files'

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
			await uploadBuilds(
				dir,
				listing,
				records,
				upload,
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
