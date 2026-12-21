import {
	activeRelease,
	type Calculation,
	type Calculator,
	calculation,
	type Job,
	matchesEngine,
	treeId
} from '../../workers/src/engine'

type Run = (module: WebAssembly.Module, bundle: Uint8Array, job: Job) => Promise<Calculation>

const store = 'calculator'

async function verified(response: Response, hash: string) {
	const bytes = await response.arrayBuffer()
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
	return Array.from(digest, v => v.toString(16).padStart(2, '0')).join('') === hash ? bytes : undefined
}

// Every calculation runs in a fresh worker. The HTTP cache can refuse a file this big, so keep it in Cache Storage.
async function asset(hash: string) {
	const url = `/api/pob/${hash}`
	const load = async () => {
		const cache = await globalThis.caches?.open(store).catch(() => undefined)
		const cached = await cache?.match(url)
		const kept = cached && (await verified(cached, hash))
		if (kept) return kept
		const response = await fetch(url)
		if (!response.ok)
			throw new Error('A browser calculator file is missing. Please retry after the release is restored.')
		const bytes = await verified(response, hash)
		if (!bytes) throw new Error('Browser calculator integrity check failed. No calculation ran.')
		// A full disk only costs the next calculation a download.
		await cache?.put(url, new Response(bytes)).catch(() => undefined)
		return bytes
	}
	// Workers that start together wait for one download.
	return globalThis.navigator?.locks ? navigator.locks.request(url, load) : load()
}

/** Delete calculator files of earlier releases. */
async function prune(keep: string[]) {
	const cache = await globalThis.caches?.open(store)
	if (!cache) return
	for (const request of await cache.keys())
		if (!keep.some(hash => request.url.endsWith(hash))) await cache.delete(request)
}

export async function browserRelease(revision?: string) {
	const response = await fetch('/api/pob/active.json', { cache: 'no-store' })
	if (!response.ok)
		throw new Error(
			'No reviewed browser calculator is available here. You can still edit and export, compare saved stats or use formulas.'
		)
	const release = activeRelease.parse(await response.json())
	if (!release.wasm || (revision && revision !== release.revision) || !matchesEngine(release))
		throw new Error('The calculator and selected release do not match. Your build is unchanged.')
	return { ...release, wasm: release.wasm }
}

export async function runBundle(jobs: Job[], revision: string | undefined, run: Run): ReturnType<Calculator> {
	const release = await browserRelease(revision)
	if (jobs.some(j => !j.treeVersion || treeId(j.treeVersion) !== treeId(release.tree)))
		throw new Error('The imported tree is missing or differs from the calculator. Your build is unchanged.')
	const [module, bytes] = await Promise.all([
		asset(release.wasm.runtime).then(b => WebAssembly.compile(b)),
		asset(release.wasm.bundle)
	])
	await prune([release.wasm.runtime, release.wasm.bundle]).catch(() => undefined)
	const bundle = new Uint8Array(bytes)
	const results = []
	for (const { treeVersion: _, ...job } of jobs) {
		const result = calculation.parse(await run(module, bundle, job))
		const version = result.version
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
