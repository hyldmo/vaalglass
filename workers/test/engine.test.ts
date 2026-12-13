import { expect, test, vi } from 'vitest'
import { runBundle } from '../../src/combat/bundle'
import type { Bindings } from '../src/auth'
import { upstream } from '../src/engine'
import app from '../src/index'

test('browser adapter verifies assets and tree before running a pinned comparison', async () => {
	const runtime = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0)
	const bundle = Uint8Array.of(1)
	const hash = async (bytes: Uint8Array<ArrayBuffer>) =>
		Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex')
	const wasm = { runtime: await hash(runtime), bundle: await hash(bundle) }
	const release = {
		revision: 'test',
		game: '1.0',
		tree: '1.0',
		patchRevision: 'local',
		engine: upstream,
		fixes: ['test'],
		published: '2026-12-13',
		wasm
	}
	const run = async (_module: WebAssembly.Module, _bytes: Uint8Array, job: { clean?: boolean }) => ({
		version: { upstream, game: '1.0', revision: job.clean ? 'clean' : 'local', fixes: job.clean ? [] : ['test'] },
		stats: { Life: 103 },
		skill: 'Example',
		weaponSet: 3,
		assumptions: [],
		unsupported: []
	})
	const env = {
		CATALOG: {
			get: async (key: string) => {
				if (key === 'active.json') return { json: async () => release }
				if (key === `browser/${wasm.runtime}`) return { body: runtime }
				if (key === `browser/${wasm.bundle}`) return { body: bundle }
				return null
			}
		}
	} as unknown as Bindings
	vi.stubGlobal('fetch', (url: string) => app.request(url, {}, env))

	try {
		const job = { xml: '<PathOfBuilding/>', treeVersion: '1_0' }
		await expect(runBundle([job, { ...job, clean: true }], 'test', run)).resolves.toMatchObject([
			{ stats: { Life: 103 }, version: { fixes: ['test'] } },
			{ version: { revision: 'clean', fixes: [] } }
		])
		await expect(runBundle([job], 'other', run)).rejects.toThrow(/release/)
		await expect(runBundle([{ ...job, treeVersion: '0_5' }], undefined, run)).rejects.toThrow(/tree/)
		release.patchRevision = 'different'
		await expect(runBundle([job], undefined, run)).rejects.toThrow(/revision/)
		bundle[0] = 0
		await expect(runBundle([job], undefined, run)).rejects.toThrow(/integrity/)
	} finally {
		vi.unstubAllGlobals()
	}
})
