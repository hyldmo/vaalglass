// Builds the clean and patched engine trees from a pinned PoB2 checkout.
// Usage: node scripts/prepare.ts <pob checkout> <output dir> [--patches=all|none|vg-0001,...] [--commit=<sha>]
// Needs git, and luajit with lua-utf8 on LUA_CPATH when a Lua patch regenerates ModCache.
import { execFileSync } from 'node:child_process'
import {
	copyFileSync,
	cpSync,
	existsSync,
	linkSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync
} from 'node:fs'
import { join, relative } from 'node:path'
import { engineDir, loadPatches, overridesFor, revision, selectPatches, upstream } from './patches.ts'

export class PatchError extends Error {
	patch: string
	reason: 'conflict' | 'upstream'
	constructor(patch: string, reason: 'conflict' | 'upstream', message: string) {
		super(message)
		this.patch = patch
		this.reason = reason
	}
}

// The headless engine cannot use images, fonts or Windows binaries. All Lua and data files stay byte-identical.
const skipped = /\.(png|jpe?g|webp|dds|zst|dll|exe|tga|tgf|ico)$/i
const skippedDirs = new Set([
	'.git',
	'.github',
	'spec',
	'tests',
	'docs',
	'src/Export',
	'runtime/SimpleGraphic',
	'runtime-win32.zip'
])
const luaPath = '?.lua;../runtime/lua/?.lua;../runtime/lua/?/init.lua'

function linkTree(from: string, to: string) {
	mkdirSync(to, { recursive: true })
	for (const entry of readdirSync(from, { withFileTypes: true })) {
		if (entry.isDirectory()) linkTree(join(from, entry.name), join(to, entry.name))
		else linkSync(join(from, entry.name), join(to, entry.name))
	}
}

// A hard link shares bytes with the clean tree, so replace it with a copy before anything changes it.
function unlink(file: string) {
	copyFileSync(file, `${file}.tmp`)
	renameSync(`${file}.tmp`, file)
}

const entry = /^c\[("(?:[^"\\]|\\.)*")\]=/
function regenerateModCache(src: string) {
	const cache = join(src, 'Data/ModCache.lua')
	rmSync(cache, { force: true })
	execFileSync(process.env.LUAJIT ?? 'luajit', ['HeadlessWrapper.lua'], {
		cwd: src,
		env: { ...process.env, CI: '', REGENERATE_MOD_CACHE: '1', LUA_PATH: luaPath },
		input: '',
		stdio: ['pipe', 'ignore', 'inherit']
	})
	if (!existsSync(cache)) throw new Error('ModCache regeneration did not write Data/ModCache.lua.')
	return new Map(
		readFileSync(cache, 'utf8')
			.split('\n')
			.flatMap(line => (entry.test(line) ? [[line.match(entry)![1], line] as const] : []))
	)
}

// Upstream ships a ModCache that its own regeneration no longer reproduces. Desktop players use the shipped one,
// so the patched cache keeps it and changes only the entries that the Lua patches change.
function mergeModCache(committed: string, before: Map<string, string>, after: Map<string, string>) {
	const changed = new Map<string, string | undefined>()
	for (const key of new Set([...before.keys(), ...after.keys()]))
		if (before.get(key) !== after.get(key)) changed.set(key, after.get(key))
	const lines = committed.split('\n').flatMap(line => {
		const key = line.match(entry)?.[1]
		if (key === undefined || !changed.has(key)) return [line]
		const replacement = changed.get(key)
		changed.delete(key)
		return replacement === undefined ? [] : [replacement]
	})
	const added = [...changed.values()].filter(line => line !== undefined)
	const end = lines.lastIndexOf('return c')
	if (added.length) lines.splice(end, 0, '(function()', ...added, 'end)();')
	return lines.join('\n')
}

export function prepare(source: string, out: string, options: { patches?: string; commit?: string } = {}) {
	const commit = options.commit ?? upstream.commit
	const head = execFileSync('git', ['-C', source, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
	if (head !== commit) throw new Error(`Checkout is at ${head}, expected ${commit}.`)

	const { patches, overrides } = loadPatches()
	const selected = selectPatches(patches, options.patches ?? 'all')

	if (existsSync(out) && readdirSync(out).length && !existsSync(join(out, '.prepared')))
		throw new Error(`${out} is not empty and was not made by prepare.ts.`)
	rmSync(out, { recursive: true, force: true })
	mkdirSync(out, { recursive: true })
	writeFileSync(join(out, '.prepared'), '')
	const clean = join(out, 'clean')
	const patched = join(out, 'patched')
	cpSync(source, clean, {
		recursive: true,
		filter: path => {
			const name = relative(source, path)
			return !(skippedDirs.has(name) || skipped.test(name))
		}
	})
	linkTree(clean, patched)

	const lua = selected.filter(p => p.type === 'lua')
	const regenerate = lua.some(p => p.regenerateModCache)
	const cache = join(patched, 'src/Data/ModCache.lua')
	const committed = readFileSync(cache, 'utf8')
	const before = regenerate ? regenerateModCache(join(patched, 'src')) : undefined

	for (const patch of lua) {
		const file = join(engineDir, 'patches', patch.file!)
		const check = (...args: string[]) => {
			try {
				execFileSync('git', ['apply', '--check', ...args, file], { cwd: patched, stdio: 'pipe' })
				return true
			} catch {
				return false
			}
		}
		if (!check()) {
			if (check('--reverse'))
				throw new PatchError(patch.id, 'upstream', `${patch.id} is already in ${commit}. Retire it.`)
			throw new PatchError(patch.id, 'conflict', `${patch.id} does not apply to ${commit}. Review it.`)
		}
		const text = execFileSync('git', ['apply', '--numstat', file], { cwd: patched, encoding: 'utf8' })
		for (const line of text.trim().split('\n')) unlink(join(patched, line.split('\t')[2]))
		execFileSync('git', ['apply', file], { cwd: patched })
	}

	if (before) writeFileSync(cache, mergeModCache(committed, before, regenerateModCache(join(patched, 'src'))))

	const active = overridesFor(selected, overrides)
	if (active.length) writeFileSync(join(patched, 'src/VaalglassOverrides.json'), JSON.stringify(active))

	const version = (fixes: typeof selected) => ({
		upstream: commit,
		game: upstream.game,
		revision: revision(fixes, overrides),
		fixes: fixes.map(p => p.id)
	})
	const versions = { clean: version([]), patched: version(selected), limitations: upstream.limitations }
	writeFileSync(join(out, 'version.json'), `${JSON.stringify(versions, null, '\t')}\n`)
	return versions
}

if (import.meta.main) {
	const [source, out] = process.argv.slice(2).filter(arg => !arg.startsWith('--'))
	const option = (name: string) => process.argv.find(arg => arg.startsWith(`--${name}=`))?.split('=')[1]
	if (!(source && out))
		throw new Error('Usage: prepare.ts <pob checkout> <output dir> [--patches=all] [--commit=<sha>]')
	const versions = prepare(source, out, { patches: option('patches'), commit: option('commit') })
	console.info(`Prepared ${versions.patched.upstream} with ${versions.patched.fixes.join(', ') || 'no patches'}`)
}
