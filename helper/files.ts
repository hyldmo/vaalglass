import { createHash } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const EXTENSIONS = { poe2: '.filter', buildplanner: '.build', pob2: '.xml' } as const
export type Folder = keyof typeof EXTENSIONS
/**
 * What the helper last wrote or uploaded for one server key.
 * `own` marks a file the player made that the helper uploaded. The helper never deletes it.
 */
export type Saved = { version: string; path: string; sha256: string; own?: true }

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

/** Deletes a recorded file only while it still holds exactly what the record says. True when it did. */
async function removeUnchanged(record: Saved) {
	if ((await hashAt(record.path)) !== record.sha256) return false
	await rm(record.path)
	return true
}

/**
 * Forgets a key the server no longer lists. Its file goes only when the player has not changed it.
 * A file the player made (`own`) stays, and so does its record, so the upload pass does not send the
 * deleted build up again. True when a file was deleted.
 */
export async function forget(records: Record<string, Saved>, key: string) {
	const record = records[key]
	if (!record || record.own) return false
	const deleted = await removeUnchanged(record)
	delete records[key]
	return deleted
}

/**
 * Writes one saved file into `dir` and records it in `records`, without destroying the player's files.
 * A path is reused only when it is missing, or when it still holds exactly what the helper wrote there
 * and no other key in `live` (the keys the server still lists) or file the player made owns it.
 * Otherwise the file goes to `<name> (Vaalglass)<ext>`, then `<name> (Vaalglass 2)<ext>` and so on.
 * When the key moves to a new path, its old file goes unless the player changed it. An old file in another
 * folder, such as a planner build or an online filter the helper uploaded, always stays.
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
	const previous = records[file.key]
	const elsewhere = previous && !same(dirname(previous.path), dir)
	if (previous && paths.some(path => same(path, previous.path))) paths.unshift(previous.path)
	for (const path of paths) {
		const owners = Object.entries(records).filter(([, record]) => same(record.path, path))
		if (owners.some(([key, record]) => key !== file.key && (live.has(key) || record.own))) continue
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
		records[file.key] = {
			version: file.version,
			path,
			sha256: sha256(content),
			own: elsewhere ? undefined : previous?.own
		}
		// shortcut: a web edit of a build from a PoB2 subfolder lands in the top folder beside it, write it in place when players ask.
		// Its own record keeps the file from going up again as a new build.
		if (elsewhere) records[`source:${previous.path}`] = { ...previous, own: true }
		// A locked old file stays behind, as every renamed file did before this cleanup.
		else if (previous && !same(previous.path, path)) await removeUnchanged(previous).catch(() => undefined)
		return path
	}
	throw new Error(`No free filename for ${base}${ext}`)
}
