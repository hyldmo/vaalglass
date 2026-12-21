// Packs the reference engine's clean and patched trees and engine/bridge/calc.lua into the private bundle read by
// wasm/runtime.ts. The trees come from a prepared engine directory or from the engine image.
// Usage: node wasm/bundle.ts <engine dir | docker image> [out] [--worker]
//   node wasm/bundle.ts vaalglass-engine:amd64
// Format: "VGB1", uint32 LE index length, JSON index { format, version, files: { key: [offset, length] } }, file data.
// Format 2 adds the uncompressed length to each entry and raw-deflates each file independently.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'

import { deflateRawSync } from 'node:zlib'
import { workerSource } from './worker-profile.ts'

const root = join(import.meta.dirname, '..')
// PoB2 reads these, and its license travels with its code. TreeData/*/tree.json is the unused source of tree.lua.
const { tree } = JSON.parse(readFileSync(join(root, 'engine/upstream.json'), 'utf8'))
const included = (path: string) => {
	const revision = path.match(/^src\/TreeData\/(\d+_\d+)\//)?.[1]
	if (revision && revision !== tree) return false
	return (
		(/^(src|runtime)\//.test(path) && !/^src\/TreeData\/[^/]+\/tree\.json$/.test(path)) ||
		['manifest.xml', 'changelog.txt', 'help.txt', 'LICENSE.md'].includes(path)
	)
}

function walk(dir: string, base = dir): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
		entry.isDirectory()
			? walk(join(dir, entry.name), base)
			: [relative(base, join(dir, entry.name)).split(sep).join('/')]
	)
}

function fromImage(image: string) {
	const dir = mkdtempSync(join(tmpdir(), 'vaalglass-engine-'))
	const container = execFileSync('docker', ['create', image], { encoding: 'utf8' }).trim()
	try {
		execFileSync('docker', ['cp', `${container}:/opt/vaalglass/engine`, join(dir, 'engine')])
	} finally {
		execFileSync('docker', ['rm', container], { stdio: 'ignore' })
	}
	return { engine: join(dir, 'engine'), cleanup: () => rmSync(dir, { recursive: true }) }
}

function bundle(engine: string, worker: boolean) {
	const files = new Map<string, Buffer>([['bridge/calc.lua', readFileSync(join(root, 'engine/bridge/calc.lua'))]])
	files.set('bridge/upgrades.lua', readFileSync(join(root, 'wasm/upgrades.lua')))
	files.set('bridge/trade.lua', readFileSync(join(root, 'wasm/trade.lua')))
	for (const name of ['calculate', 'trials', 'sources'])
		files.set(`bridge/${name}.lua`, readFileSync(join(root, `wasm/${name}.lua`)))
	const clean = walk(join(engine, 'clean')).filter(included).sort()
	for (const path of clean) files.set(`clean/${path}`, readFileSync(join(engine, 'clean', path)))
	// The patched tree only stores files that differ from clean.
	for (const path of walk(join(engine, 'patched')).filter(included).sort()) {
		const data = readFileSync(join(engine, 'patched', path))
		if (!files.get(`clean/${path}`)?.equals(data)) files.set(`patched/${path}`, data)
	}
	let offset = 0
	const index = {
		format: worker ? 2 : 1,
		version: JSON.parse(readFileSync(join(engine, 'version.json'), 'utf8')),
		files: Object.fromEntries(
			[...files].map(([key, data]) => {
				const source = worker ? workerSource(key, data) : data
				const packed = worker ? deflateRawSync(source, { level: 9 }) : data
				if (worker) files.set(key, packed)
				const entry = worker ? [offset, packed.length, source.length] : [offset, packed.length]
				offset += packed.length
				return [key, entry]
			})
		)
	}
	const json = Buffer.from(JSON.stringify(index))
	const header = Buffer.alloc(8)
	header.write('VGB1', 0, 'latin1')
	header.writeUInt32LE(json.length, 4)
	return Buffer.concat([header, json, ...files.values()])
}

if (import.meta.main) {
	const worker = process.argv.includes('--worker')
	const [source, out = join(root, worker ? '.context/wasm/worker.bin' : '.context/wasm/bundle.bin')] = process.argv
		.slice(2)
		.filter(arg => arg !== '--worker')
	if (!source) throw new Error('Usage: node wasm/bundle.ts <engine dir | docker image> [out] [--worker]')
	const { engine, cleanup } = existsSync(join(source, 'version.json'))
		? { engine: source, cleanup: () => undefined }
		: fromImage(source)
	try {
		const data = bundle(engine, worker)
		mkdirSync(dirname(out), { recursive: true })
		writeFileSync(out, data)
		console.info(`Wrote ${out} (${(data.length / 2 ** 20).toFixed(1)} MiB)`)
	} finally {
		cleanup()
	}
}
