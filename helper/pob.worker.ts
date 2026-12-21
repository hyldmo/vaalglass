// Runs one MCP calculation in its own thread, so the tray and F7 keep working, and its memory goes with the thread.
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'
import { inflateRawSync } from 'node:zlib'
import { type Result, type Job as RuntimeJob, run } from '../wasm/runtime.ts'
import { sha256 } from './files.ts'

export type Job = RuntimeJob & { treeVersion?: string }
export type Request = { server: string; dir: string; userAgent: string; jobs: Job[] }
export type Reply = { results: Result[] } | { error: string }
type Release = {
	game: string
	engine: string
	engineGame?: string
	tree: string
	patchRevision: string
	fixes: string[]
	wasm?: { runtime: string; bundle: string }
}

const hex = /^[a-f0-9]{64}$/

// The same rule as treeId in workers/src/engine.ts: 1_0, 1.0 and 1.0.0 name one tree.
function treeId(version: string) {
	const parts = version.split(/[._]/)
	while (parts.length > 1 && parts.at(-1) === '0') parts.pop()
	return parts.join('.')
}

/**
 * Runs `jobs` with the reviewed calculator that the server names in /api/pob/active.json, with the checks the browser
 * makes in src/combat/bundle.ts. Both files must match their SHA-256 before use, and stay in `dir` for the next run.
 */
async function calculate({ server, dir, userAgent, jobs }: Request) {
	const get = (path: string) =>
		fetch(new URL(path, server), {
			headers: { 'User-Agent': userAgent },
			redirect: 'error',
			signal: AbortSignal.timeout(5 * 60_000)
		})
	async function file(hash: string) {
		const path = join(dir, hash)
		const kept = await readFile(path).catch(() => undefined)
		if (kept && sha256(kept) === hash) return kept
		const response = await get(`/api/pob/${hash}`)
		if (!response.ok) throw new Error('A calculator file is missing. Retry after the release is restored.')
		const bytes = new Uint8Array(await response.arrayBuffer())
		if (sha256(bytes) !== hash) throw new Error('Calculator integrity check failed. No calculation ran.')
		// A full disk only costs the next run a download.
		await mkdir(dir, { recursive: true })
			.then(() => writeFile(`${path}.tmp`, bytes))
			.then(() => rename(`${path}.tmp`, path))
			.catch(() => undefined)
		return bytes
	}

	const response = await get('/api/pob/active.json')
	if (!response.ok) throw new Error('No reviewed calculator is available on this server.')
	const release = (await response.json()) as Release
	const { runtime, bundle } = release.wasm ?? {}
	// The hashes also name the cached files, so nothing else may reach the path.
	if (!(runtime && bundle && hex.test(runtime) && hex.test(bundle)))
		throw new Error('No reviewed calculator is available on this server.')
	if (jobs.some(job => !job.treeVersion || treeId(job.treeVersion) !== treeId(release.tree)))
		throw new Error('The imported tree is missing or differs from the calculator.')
	const module = await WebAssembly.compile(await file(runtime))
	const data = new Uint8Array(await file(bundle))
	for (const name of await readdir(dir).catch(() => []))
		if (name !== runtime && name !== bundle) await rm(join(dir, name), { force: true }).catch(() => undefined)
	const results: Result[] = []
	for (const { treeVersion: _, ...job } of jobs) {
		const result = await run(module, data, job, inflateRawSync)
		const { version } = result
		if (
			version.upstream !== release.engine ||
			version.game !== (release.engineGame ?? release.game) ||
			version.revision !== (job.clean ? 'clean' : release.patchRevision) ||
			JSON.stringify(version.fixes) !== JSON.stringify(job.clean ? [] : release.fixes)
		)
			throw new Error('Calculator revision does not match the selected release.')
		results.push({ ...result, version: { ...version, game: release.game } })
	}
	return results
}

calculate(workerData as Request).then(
	results => parentPort?.postMessage({ results } satisfies Reply),
	(error: unknown) =>
		parentPort?.postMessage({
			error: error instanceof Error ? error.message : 'The calculation failed.'
		} satisfies Reply)
)
