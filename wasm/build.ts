// Builds the PoB2 Wasm runtime: Lua 5.2.4 with wasm/lua.patch (the LuaJIT syntax and library behaviour PoB2 uses),
// luautf8 at the reference engine's pin and the host glue in wasm/runtime.c. Needs zig 0.16.0, curl or fetch, git,
// tar and patch.
// Usage: node wasm/build.ts [out | --worker]
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const root = join(import.meta.dirname, '..')
const lua = {
	url: 'https://www.lua.org/ftp/lua-5.2.4.tar.gz',
	sha256: 'b9e2e4aad6789b3b63a056d442f7b39f0ecfca3ae0f1fc0ae4e9614401b69f4b'
}
const zigVersion = '0.16.0'
const upstream = JSON.parse(readFileSync(join(root, 'engine/upstream.json'), 'utf8'))
const worker = process.argv[2] === '--worker'
const out = worker
	? join(root, '.context/wasm/worker.wasm')
	: (process.argv[2] ?? join(root, '.context/wasm/runtime.wasm'))
const work = join(root, '.context/wasm/build', worker ? 'worker' : 'runtime')

const zig = execFileSync('zig', ['version'], { encoding: 'utf8' }).trim()
if (zig !== zigVersion) throw new Error(`zig ${zigVersion} is required for a reproducible build, found ${zig}.`)

rmSync(work, { recursive: true, force: true })
mkdirSync(join(work, 'lua'), { recursive: true })
const archive = Buffer.from(await (await fetch(lua.url)).arrayBuffer())
const hash = createHash('sha256').update(archive).digest('hex')
if (hash !== lua.sha256) throw new Error(`${lua.url} has SHA-256 ${hash}, expected ${lua.sha256}.`)
writeFileSync(join(work, 'lua.tar.gz'), archive)
execFileSync('tar', ['-xzf', join(work, 'lua.tar.gz'), '-C', join(work, 'lua'), '--strip-components=1'])
// patch, not git apply: git apply skips paths when it runs inside this repository.
execFileSync('patch', ['-s', '-p1', '-d', join(work, 'lua'), '-i', join(root, 'wasm/lua.patch')])
execFileSync('sh', [
	join(root, 'engine/scripts/fetch.sh'),
	join(work, 'luautf8'),
	upstream.luautf8.repository,
	upstream.luautf8.commit
])

const src = join(work, 'lua/src')
const sources = readdirSync(src)
	.filter(name => name.endsWith('.c') && name !== 'lua.c' && name !== 'luac.c')
	.map(name => join(src, name))
if (worker) {
	// dlmalloc reuses freed blocks during PoB startup. Zig provides the WASI errno constants.
	const commit = '2500d480c4b19716678b00a28d8f8894a74ef2fc'
	for (const [file, digest] of Object.entries({
		'dlmalloc.c': 'f1f2d23b9c4a5fc611573e4c23b62ce8f7deb76e800d3d846d865d443722e00f',
		'malloc.c': '9e7ce51d813331ae87ef235f6ca2d5ce2167692e30bb51a173513e3754a67f8f'
	})) {
		const url = `https://raw.githubusercontent.com/WebAssembly/wasi-libc/${commit}/dlmalloc/src/${file}`
		const contents = await (await fetch(url)).text()
		if (createHash('sha256').update(contents).digest('hex') !== digest)
			throw new Error(`Unexpected checksum for ${file}`)
		writeFileSync(
			join(work, file),
			file === 'malloc.c'
				? contents
				: contents
						.replace('#define MALLOC_ALIGNMENT 16', '#define MALLOC_ALIGNMENT 8')
						.replace(/#define ENOMEM __ENOMEM|#define EINVAL __EINVAL/g, '')
		)
	}
	sources.push(join(work, 'dlmalloc.c'))
}
mkdirSync(dirname(out), { recursive: true })
execFileSync(
	'zig',
	[
		'cc',
		'-target',
		'wasm32-wasi',
		'-mexec-model=reactor',
		worker ? '-O3' : '-O2',
		'-s',
		'-include',
		join(root, 'wasm/config.h'),
		'-DLUA_COMPAT_ALL',
		// 8-byte NaN-tagged values: wasm32 has 32-bit pointers and only makes quiet NaNs. Peak memory drops by 40%.
		'-DLUA_NANTRICK',
		'-DLUA_IEEEENDIAN=0',
		'-D_WASI_EMULATED_PROCESS_CLOCKS',
		`-I${src}`,
		'-Wl,--export=__stack_pointer',
		...(worker ? ['-Wl,-z,stack-size=1048576', '-Wl,--max-memory=109051904'] : ['-Wl,-z,stack-size=2097152']),
		'-lwasi-emulated-process-clocks',
		'-o',
		out,
		...sources,
		join(work, 'luautf8/lutf8lib.c'),
		join(root, 'wasm/runtime.c')
	],
	{ stdio: 'inherit' }
)
console.info(`Wrote ${out} (${(readFileSync(out).length / 2 ** 20).toFixed(1)} MiB)`)
