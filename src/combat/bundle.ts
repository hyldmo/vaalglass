import pin from '../../engine/upstream.json'
import {
	activeRelease,
	type Calculation,
	type Calculator,
	calculation,
	type Job,
	treeId
} from '../../workers/src/engine'

type Run = (module: WebAssembly.Module, bundle: Uint8Array, job: Job) => Promise<Calculation>

async function asset(hash: string) {
	const response = await fetch(`/api/pob/${hash}`)
	if (!response.ok)
		throw new Error('A browser calculator file is missing. Please retry after the release is restored.')
	const bytes = await response.arrayBuffer()
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
	if (Array.from(digest, v => v.toString(16).padStart(2, '0')).join('') !== hash)
		throw new Error('Browser calculator integrity check failed. No calculation ran.')
	return bytes
}

export async function runBundle(jobs: Job[], revision: string | undefined, run: Run): ReturnType<Calculator> {
	const response = await fetch('/api/pob/active.json', { cache: 'no-store' })
	if (!response.ok)
		throw new Error(
			'No reviewed browser calculator is available here. You can still edit and export, compare saved stats or use formulas.'
		)
	const release = activeRelease.parse(await response.json())
	if (
		!release.wasm ||
		(revision && revision !== release.revision) ||
		release.engine !== pin.commit ||
		(release.engineGame ?? release.game) !== pin.game ||
		treeId(release.tree) !== treeId(pin.tree)
	)
		throw new Error('The calculator and selected release do not match. Your build is unchanged.')
	if (jobs.some(j => !j.treeVersion || treeId(j.treeVersion) !== treeId(release.tree)))
		throw new Error('The imported tree is missing or differs from the calculator. Your build is unchanged.')
	const [module, bytes] = await Promise.all([
		asset(release.wasm.runtime).then(b => WebAssembly.compile(b)),
		asset(release.wasm.bundle)
	])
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
