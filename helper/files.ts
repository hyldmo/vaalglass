import { createHash } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const EXTENSIONS = { poe2: '.filter', buildplanner: '.build', pob2: '.xml' } as const
export type Folder = keyof typeof EXTENSIONS
/** What the helper last wrote for one server key. */
export type Saved = { version: string; path: string; sha256: string }

// Ported from src/lib/FolderFiles.tsx. Windows rules, since that is where the game and PoB2 run.
export function safeFilename(name: string, ext: string) {
	let base = name.replace(/[\\/:*?"<>|\p{Cc}]/gu, '-').replace(/[\s.]+$/, '')
	if (base.toLowerCase().endsWith(ext)) base = base.slice(0, -ext.length)
	base = base.replace(/^[\s.]+|[\s.]+$/g, '') || 'vaalglass'
	return `${/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(base) ? '_' : ''}${base}${ext}`
}

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
// Windows paths ignore case.
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

async function hashAt(path: string) {
	try {
		return sha256(await readFile(path))
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
		throw error
	}
}

/**
 * Writes one saved file into `dir` and records it in `records`, without destroying the player's files.
 * A path is reused only when it is missing, or when it still holds exactly what the helper wrote there
 * and no other key in `live` (the keys the server still lists) owns it. Otherwise the file goes to
 * `<name> (Vaalglass)<ext>`, then `<name> (Vaalglass 2)<ext>` and so on.
 */
export async function saveFile(
	dir: string,
	ext: string,
	file: { key: string; name: string; version: string },
	content: string,
	records: Record<string, Saved>,
	live: Set<string>
) {
	const base = safeFilename(file.name, ext).slice(0, -ext.length)
	const paths = Array.from({ length: 100 }, (_, i) =>
		join(dir, `${base}${i ? ` (Vaalglass${i > 1 ? ` ${i}` : ''})` : ''}${ext}`)
	)
	const previous = records[file.key]?.path
	if (previous && paths.some(path => same(path, previous))) paths.unshift(previous)
	for (const path of paths) {
		const owners = Object.entries(records).filter(([, record]) => same(record.path, path))
		if (owners.some(([key]) => key !== file.key && live.has(key))) continue
		const current = await hashAt(path)
		if (current !== undefined && !owners.some(([, record]) => record.sha256 === current)) continue
		// The game never reads half a file: write beside it, then swap it in.
		const temporary = `${path}.vaalglass.tmp`
		await writeFile(temporary, content)
		try {
			await rename(temporary, path)
		} catch (error) {
			await rm(temporary, { force: true })
			throw error
		}
		for (const [key] of owners) delete records[key]
		records[file.key] = { version: file.version, path, sha256: sha256(content) }
		return path
	}
	throw new Error(`No free filename for ${base}${ext}`)
}
