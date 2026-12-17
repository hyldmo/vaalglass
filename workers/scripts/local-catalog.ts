import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { activeRelease } from '../src/engine.ts'

// Node runs wrangler itself, because Windows cannot spawn the yarn.cmd shim without a shell.
const wrangler = join(dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin/wrangler.js')

// Load an imported catalog into the local R2 bucket. `CLOUDFLARE_ENV=production yarn dev` then serves it.
const source = process.argv[2]
if (!source) throw new Error('Expected <catalog.json>')
const file = resolve(source)
const { snapshot } = JSON.parse(readFileSync(file, 'utf8'))
const release = activeRelease.parse({
	revision: snapshot.revision,
	engine: snapshot.engine,
	game: snapshot.game,
	tree: snapshot.tree,
	patchRevision: 'local',
	fixes: [],
	published: snapshot.retrievedAt
})
const pointer = join(mkdtempSync(join(tmpdir(), 'vaalglass-catalog-')), 'active.json')
writeFileSync(pointer, JSON.stringify(release))

// The pointer goes last, so the Worker never sees an active revision without its catalog.
for (const [key, path] of [
	[`releases/${release.revision}/catalog.json`, file],
	['active.json', pointer]
]) {
	const put = spawnSync(
		process.execPath,
		[wrangler, 'r2', 'object', 'put', `vaalglass-catalog/${key}`, '--file', path, '--local', '--env', 'production'],
		{ cwd: join(import.meta.dirname, '..'), stdio: 'inherit' }
	)
	if (put.error) throw put.error
	if (put.status !== 0) process.exit(put.status ?? 1)
}
console.info(`Loaded ${release.revision}. Start the studio with CLOUDFLARE_ENV=production.`)
