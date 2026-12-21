// Exports gems, skills and uniques from the clean tree of a prepared engine directory (engine/scripts/prepare.ts) in
// the shape of RePoE's PoB export. PoB's own Lua runs in the WebAssembly runtime, so the data follows the pinned engine.
// Usage: node --experimental-transform-types workers/scripts/export-pob.ts <engine dir> <runtime.wasm> <new out dir>
// Then pass the out dir to workers/scripts/fetch-catalog.ts with --pob.
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { run } from '../../wasm/runtime.ts'

const [engine, runtime, out] = process.argv.slice(2)
if (!(engine && runtime && out)) throw new Error('Expected <engine dir> <runtime.wasm> <new out dir>')
const { clean } = JSON.parse(await readFile(join(engine, 'version.json'), 'utf8'))
const tree = join(engine, 'clean')
const lua = async (group: string) =>
	(await readdir(join(tree, 'src/Data', group)))
		.filter(file => file.endsWith('.lua') && file !== 'SkillAssets.lua')
		.map(file => `${group}/${file.slice(0, -'.lua'.length)}`)
const modules = ['Gems', ...(await lua('Skills')), ...(await lua('Uniques'))]

// A private bundle in the format of wasm/bundle.ts, with the export script as bridge/calc.lua.
const files = new Map([
	['bridge/calc.lua', await readFile(new URL('../../engine/scripts/export-catalog.lua', import.meta.url))]
])
for (const path of ['src/Data/Global.lua', 'runtime/lua/dkjson.lua', ...modules.map(name => `src/Data/${name}.lua`)])
	files.set(`clean/${path}`, await readFile(join(tree, path)))
const entries: Record<string, [number, number]> = {}
let offset = 0
for (const [key, data] of files) {
	entries[key] = [offset, data.length]
	offset += data.length
}
const index = Buffer.from(
	JSON.stringify({ format: 1, version: { clean, patched: clean, limitations: [] }, files: entries })
)
const header = Buffer.alloc(8)
header.write('VGB1', 0, 'latin1')
header.writeUInt32LE(index.length, 4)
const bundle = new Uint8Array(Buffer.concat([header, index, ...files.values()]))

const wasm = new WebAssembly.Module(await readFile(runtime))
await mkdir(out)
await Promise.all(['Skills', 'Uniques'].map(group => mkdir(join(out, group))))
const counts: Record<string, number> = {}
for (const name of modules) {
	// The export script returns the JSON text in `skill`. See engine/scripts/export-catalog.lua.
	const { skill } = await run(wasm, bundle, { xml: '', clean: true, configuration: { module: name } })
	counts[name] = Object.keys(JSON.parse(skill)).length
	await writeFile(join(out, `${name}.json`), skill)
}
// The SHA-256 of each source file matches its raw file on GitHub at the upstream commit.
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex')
const sources = Object.fromEntries(
	modules.map(name => [`Data/${name}.lua`, sha256(files.get(`clean/src/Data/${name}.lua`)!)])
)
await writeFile(
	join(out, 'version.json'),
	`${JSON.stringify({ upstream: clean.upstream, game: clean.game, sources }, null, '\t')}\n`
)
console.info({ upstream: clean.upstream, counts })
