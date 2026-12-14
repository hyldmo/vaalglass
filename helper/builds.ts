import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Saved } from './files.ts'

/** The server refused the input as invalid. The same input fails again. */
export class Rejected extends Error {}

type Listed = { key: string; name: string; version: string }
type Upload = (input: { id?: string; name: string; xml: string }) => Promise<{ id: string; version: string }>

// Spreads a first run with hundreds of builds over many passes. Every build still uploads.
const PER_PASS = 10
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
// Windows paths ignore case.
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
// Contents the server refused. A restart tries each one once more.
const rejected = new Set<string>()

/**
 * Uploads the PoB2 builds in `dir` that the player made or changed, and records each one in `records`.
 * Run it after the download pass, with the same listing. It never deletes a server build.
 */
export async function uploadBuilds(
	dir: string,
	listing: Listed[],
	records: Record<string, Saved>,
	upload: Upload,
	persist: () => void,
	log: (line: string) => void
) {
	const live = new Map(listing.filter(file => file.key.startsWith('build:')).map(file => [file.key, file]))
	let sent = 0
	// shortcut: reads only the top level and hashes every build on each pass, add subfolders or an mtime cache when players ask.
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		if (sent >= PER_PASS) return
		if (!(entry.isFile() && entry.name.toLowerCase().endsWith('.xml'))) continue
		const path = join(dir, entry.name)
		// A file PoB is writing or just deleted. The next pass tries again.
		const data = await readFile(path).catch(() => undefined)
		if (!data) continue
		const hash = sha256(data)
		// The server already holds this exact content, for example a file the helper wrote.
		if (rejected.has(hash) || Object.values(records).some(record => record.sha256 === hash)) continue
		const [key, saved] = Object.entries(records).find(([, record]) => same(record.path, path)) ?? []
		const server = key === undefined ? undefined : live.get(key)
		// Replace the server build only when nobody changed it since the helper last saw it. Otherwise keep both.
		const current = saved && server?.version === saved.version ? server : undefined
		const xml = data.toString('utf8')
		sent++
		try {
			const { id, version } = await upload(
				current
					? { id: current.key.slice('build:'.length), name: current.name, xml }
					: { name: entry.name.slice(0, -'.xml'.length), xml }
			)
			if (key !== undefined) delete records[key]
			records[`build:${id}`] =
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
