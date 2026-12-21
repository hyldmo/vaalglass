import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import fixture from '../src/catalog/fixture.json'

test('a corrupt or conflicting release keeps the active pair intact and rollback restores the previous pair', () => {
	const dir = mkdtempSync(join(tmpdir(), 'vaalglass-release-'))
	const run = (action: string, ...args: string[]) =>
		execFileSync(process.execPath, ['--experimental-transform-types', 'scripts/release.ts', action, dir, ...args], {
			stdio: 'pipe'
		})
	const active = () => JSON.parse(readFileSync(join(dir, 'active.json'), 'utf8'))
	const stage = (revision: string, conflicts = 0, redistribution = 'test') => {
		const snapshot = { revision, tree: '1', game: '1' }
		const data = JSON.stringify({ ...fixture, snapshot: { ...fixture.snapshot, ...snapshot } })
		const path = join(dir, 'input.json')
		const hash = (name: string) => {
			writeFileSync(join(dir, name), revision + name)
			return createHash('sha256')
				.update(revision + name)
				.digest('hex')
		}
		const review = join(dir, 'review.json')
		writeFileSync(path, data)
		writeFileSync(
			review,
			JSON.stringify({
				release: {
					...snapshot,
					wasm: { runtime: hash('runtime.wasm'), bundle: hash('bundle.bin') },
					engine: revision.repeat(40),
					fixes: [],
					patchRevision: '1',
					published: '2026-12-13'
				},
				sha256: createHash('sha256').update(data).digest('hex'),
				reviewer: 'test',
				evidence: {
					rights: 'original',
					redistribution,
					coverage: 'fixture',
					desktop: 'test',
					patches: 'test',
					regression: 'test'
				},
				conflicts,
				unexplainedChanges: 0,
				passed: true
			})
		)
		run('stage', path, review)
	}
	try {
		stage('a')
		run('activate', 'a')
		const first = active()
		expect(() => stage('b', 1)).toThrow()
		expect(() => stage('b', 0, '')).toThrow()
		expect(active()).toEqual(first)
		stage('b')
		run('activate', 'b')
		expect(active().wasm).not.toEqual(first.wasm)
		run('activate', 'a')
		writeFileSync(join(dir, 'releases/b/bundle.bin'), 'wrong')
		expect(() => run('activate', 'b')).toThrow(/checksum/)
		writeFileSync(join(dir, 'releases/b/catalog.json'), '{}')
		expect(() => run('activate', 'b')).toThrow()
		expect(active()).toEqual(first)
	} finally {
		rmSync(dir, { force: true, recursive: true })
	}
}, 30_000)
