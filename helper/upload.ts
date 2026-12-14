import { createHash } from 'node:crypto'
import type { Dirent } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Saved } from './files.ts'

/** The server refused the input as invalid. The same input fails again. */
export class Rejected extends Error {}

type Listed = { key: string; name: string; version: string }
type Upload = (input: { id?: string; name: string; content: string }) => Promise<{ id: string; version: string }>
/**
 * Files with `ext` go up under their filename, and `deep` also reads subfolders.
 * Otherwise `name` reads the library name from the text, or skips the file.
 */
export type Source =
	| { dir: string; ext: string; deep?: true }
	| { dir: string; name: (text: string) => string | undefined }

// Spreads a first run with hundreds of files over many passes. Every file still uploads.
const PER_PASS = 10
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
// Windows paths ignore case.
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
// Contents the server refused. A restart tries each one once more.
const rejected = new Set<string>()

/** The name the game shows for a filter it synced from pathofexile.com, or undefined for any other file. */
export const onlineFilterName = (text: string) =>
	/^\uFEFF?#Online Item Filter/.test(text) ? /^#name:(.+)$/m.exec(text)?.[1].trim() || undefined : undefined

/** The file paths in `dir`, and in its subfolders when `deep` is set. A missing folder has none. */
async function list(dir: string, deep: boolean): Promise<string[]> {
	let entries: Dirent[]
	try {
		entries = await readdir(dir, { withFileTypes: true })
	} catch (error) {
		// The game makes OnlineFilters and buildplanner only when the player first uses them.
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
		throw error
	}
	const paths: string[] = []
	for (const entry of entries) {
		const path = join(dir, entry.name)
		if (entry.isFile()) paths.push(path)
		else if (deep && entry.isDirectory()) paths.push(...(await list(path, true)))
	}
	return paths
}

/**
 * Uploads the files in `sources` that the player made or changed as `kind` keys, and records each one in `records`.
 * Run it after the download pass, with the same listing. It never deletes a server file.
 */
export async function uploadFiles(
	kind: 'build' | 'filter',
	sources: Source[],
	listing: Listed[],
	records: Record<string, Saved>,
	upload: Upload,
	persist: () => void,
	log: (line: string) => void
) {
	const prefix = `${kind}:`
	const live = new Map(listing.filter(file => file.key.startsWith(prefix)).map(file => [file.key, file]))
	let sent = 0
	// shortcut: reads only the top level and hashes every file on each pass, add subfolders or an mtime cache when players ask.
	for (const source of sources)
		for (const path of await list(source.dir, 'ext' in source && !!source.deep)) {
			if (sent >= PER_PASS) return
			const file = basename(path)
			if ('ext' in source && !file.toLowerCase().endsWith(source.ext)) continue
			// A file the game or PoB is writing or just deleted. The next pass tries again.
			const data = await readFile(path).catch(() => undefined)
			if (!data) continue
			const hash = sha256(data)
			// The server already holds this exact content, for example a file the helper wrote.
			if (rejected.has(hash) || Object.values(records).some(record => record.sha256 === hash)) continue
			const content = data.toString('utf8')
			const name = 'ext' in source ? file.slice(0, -source.ext.length) : source.name(content)
			if (!name) continue
			const [key, saved] = Object.entries(records).find(([, record]) => same(record.path, path)) ?? []
			const server = key === undefined ? undefined : live.get(key)
			// Replace the server file only when nobody changed it since the helper last saw it. Otherwise keep both.
			const current = saved && server?.version === saved.version ? server : undefined
			sent++
			try {
				const { id, version } = await upload(
					current ? { id: current.key.slice(prefix.length), name: current.name, content } : { name, content }
				)
				if (key !== undefined) delete records[key]
				records[`${prefix}${id}`] =
					current && saved ? { ...saved, version, sha256: hash } : { version, path, sha256: hash, own: true }
				persist()
				log(`Uploaded ${path}`)
			} catch (error) {
				if (!(error instanceof Rejected)) throw error
				rejected.add(hash)
				log(`Vaalglass rejected ${path}: ${error.message}`)
			}
		}
}
