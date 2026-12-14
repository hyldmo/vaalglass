import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { type Saved, safeFilename, saveFile } from '../../helper/files'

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
