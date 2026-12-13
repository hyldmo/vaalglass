import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import baseline from '../../engine/fixtures/baseline.json' with { type: 'json' }
import { loadPatches, revision, selectPatches } from '../../engine/scripts/patches.ts'
import pin from '../../engine/upstream.json' with { type: 'json' }
import { activeRelease, treeId } from '../src/engine.ts'

const { patches, overrides } = loadPatches()
const selected = selectPatches(patches, 'all')
if (revision(selected, overrides) !== baseline.revision)
	throw new Error('Rebuild the Linux reference baseline for these corrections.')
const [dir, catalog] = process.argv.slice(2)
const { snapshot } = JSON.parse(readFileSync(catalog, 'utf8'))
if (snapshot.engine !== pin.commit || baseline.upstream !== pin.commit || treeId(snapshot.tree) !== treeId(pin.tree))
	throw new Error('Use the matching catalog and engine.')
const hash = (name: string) =>
	createHash('sha256')
		.update(readFileSync(join(dir, name)))
		.digest('hex')
const release = activeRelease.parse({
	revision: snapshot.revision,
	game: snapshot.game,
	tree: snapshot.tree,
	engine: pin.commit,
	engineGame: pin.game,
	patchRevision: baseline.revision,
	fixes: selected.map(p => p.id),
	published: new Date().toISOString(),
	wasm: { runtime: hash('runtime.wasm'), bundle: hash('bundle.bin') }
})
writeFileSync(join(dir, 'active.json'), JSON.stringify(release, null, 2))
