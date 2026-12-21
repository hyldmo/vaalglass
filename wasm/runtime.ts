// Runs one PoB2 calculation in a fresh WebAssembly instance, so no state survives between jobs. Works in browsers,
// Web Workers, Cloudflare Workers and Node. The instance can only read the bundle; it has no network, files or shell.
// Browser jobs can also compare a priced set of items against the same loaded build.

export type UpgradeSearch = {
	items: { text: string; price: number }[]
	budget: number
	goal: 'CombinedDPS' | 'FullDPS' | 'TotalEHP'
	keepLife: boolean
	keepResists: boolean
	noLifeCost: boolean
	combine: boolean
}

export type UpgradePlan = {
	swaps: Record<string, number>
	cost: number
	stats: Record<string, number>
}

/** A weapon set and a skill group, numbered as saved, to calculate it with. */
export type WeaponSetRun = { weaponSet: number; skill?: number }

/** Copied items to try in one slot. The first set is the slot's own set and the only one with an empty-slot control. */
export type TrialRequest = {
	slot: string
	/** Each item with the slots it empties, such as the off hand for a two-handed weapon. */
	items: { text: string; clear: string[] }[]
	sets: WeaponSetRun[]
	/** PoB output names to return for each run. */
	stats: string[]
}
export type SetResult = { weaponSet: number; skill?: string; stats?: Record<string, number>; error?: string }
export type Trials = {
	baseline: SetResult[]
	/** verified is false when PoB gives the same result with the slot empty. */
	items: { sets?: SetResult[]; verified: boolean; unsupported: string[]; error?: string }[]
}
export type Source = {
	source: string
	kind: 'base' | 'passive' | 'travel' | 'item' | 'other'
	value: number
	name?: string
	node?: string
	slot?: string
	/** Set only for sources that apply on one weapon set. */
	weaponSet?: number
	/** The part of an item's value that comes from its runes. */
	runes?: number
	type?: 'INC' | 'MORE'
}
export type Requirement = {
	kind: 'Item' | 'Gem' | 'Support Gems'
	base: number
	multiplier: number
	value: number
	/** True for the source that sets the requirement. */
	binding: boolean
	name?: string
	slot?: string
	weaponSet?: number
}
export type SetSources = {
	weaponSet: number
	skill?: string
	error?: string
	attributes?: {
		attribute: 'Str' | 'Dex' | 'Int'
		have: number
		required: number
		multiplier: number
		sources: Source[]
		requirements: Requirement[]
	}[]
	requirementMultipliers?: { item: number; weapon: number; gem: number; sources: Source[] }
	resistances?: {
		resistance: 'Fire' | 'Cold' | 'Lightning' | 'Chaos'
		value?: number
		total?: number
		missing?: number
		sources: Source[]
	}[]
}
export type Sources = {
	sets: SetSources[]
	note?: string
	/** Attribute travel-node changes that PoB recalculated on every set. */
	suggestion?: {
		changes: { node: string; from: string; to: string }[]
		sets: { weaponSet: number; before: Record<string, number>; after: Record<string, number> }[]
	}
}

export type Job = {
	expectedTree?: {
		id: string
		nodes: string[]
		weaponSets: Record<string, string[]>
		overrides: { strength: string[]; dexterity: string[]; intelligence: string[]; variants: Record<string, string> }
	}
	trade?: {
		slot: string
		statWeights: { stat: string; weightMult: number }[]
		/** False skips the modifiers that only corrupted items have. */
		includeCorrupted?: boolean
		/** Trade stats to resolve by id or text. Text defaults to the explicit type. */
		stats?: { name: string; type?: string }[]
	}
	xml: string
	skill?: number
	weaponSet?: number
	configuration?: Record<string, string | number | boolean>
	clean?: boolean
	upgrades?: UpgradeSearch
	trials?: TrialRequest
	sources?: { sets: WeaponSetRun[] }
}
export type Version = { upstream: string; game: string; revision: string; fixes: string[] }
export type Result = {
	trade?: {
		category: string
		minimum: number
		weights: { id: string; weight: number; label?: string }[]
		/** The requested stats in order. Bundles built before named stats and includeCorrupted omit it. */
		stats?: { id: string; label: string; type: string }[]
	}
	gems?: { group: number; index: number; name: string; recognized: boolean; effects: string[] }[]
	stats: Record<string, number>
	skill: string
	weaponSet: number
	version: Version
	assumptions: string[]
	unsupported: string[]
	/** Configuration options that PoB shows because of the build, with the value it calculates with. */
	options?: Record<string, boolean | number | string>
	upgrades?: { tested: number; skipped: number; singles: UpgradePlan[]; plans: UpgradePlan[] }
	trials?: Trials
	sources?: Sources
	/** Wasm memory after the job. Memory never shrinks, so this is the job's peak. */
	memoryBytes: number
}

/** status follows the reference engine: 400 invalid job or build, 422 PoB failed on this build, 500 engine failure. */
export class CalculationError extends Error {
	status: number
	constructor(status: number, message: string, options?: ErrorOptions) {
		super(message, options)
		this.status = status
	}
}

type Bundle = {
	version: { clean: Version; patched: Version; limitations: string[] }
	files: Map<string, [offset: number, length: number, raw?: number]>
	data: Uint8Array
}
type Exports = {
	memory: WebAssembly.Memory
	__stack_pointer: WebAssembly.Global
	_initialize: () => void
	call: (f: number, state: number, userdata: number) => void
	run: () => number
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const bundles = new WeakMap<Uint8Array, Bundle>()
// Exit codes of engine/bridge/calc.lua.
const statusForExit: Record<number, number> = { 0: 200, 2: 400, 3: 422 }
const maxOutput = 16 * 1024 * 1024
// WASI errno values.
const badDescriptor = 8
const notImplemented = 52

// Lua errors unwind as this value, and os.exit as an Exit.
const luaError = Symbol('Lua error')
class Exit {
	code: number
	constructor(code: number) {
		this.code = code
	}
}

function open(bundle: Uint8Array): Bundle {
	const cached = bundles.get(bundle)
	if (cached) return cached
	const invalid = () => new CalculationError(500, 'The engine bundle is invalid.')
	if (bundle.byteLength < 8 || decoder.decode(bundle.subarray(0, 4)) !== 'VGB1') throw invalid()
	const indexLength = new DataView(bundle.buffer, bundle.byteOffset + 4, 4).getUint32(0, true)
	if (8 + indexLength > bundle.byteLength) throw invalid()
	const index = JSON.parse(decoder.decode(bundle.subarray(8, 8 + indexLength)))
	const data = bundle.subarray(8 + indexLength)
	const files = new Map<string, [number, number, number?]>(Object.entries(index.files ?? {}))
	for (const [offset, length, raw] of files.values())
		if (
			!(
				(index.format === 2
					? typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0
					: raw === undefined) &&
				Number.isInteger(offset) &&
				Number.isInteger(length) &&
				length >= 0 &&
				offset >= 0 &&
				offset + length <= data.length
			)
		)
			throw invalid()
	if (
		!(
			[1, 2].includes(index.format) &&
			index.version?.clean &&
			index.version?.patched &&
			files.has('bridge/calc.lua')
		)
	)
		throw invalid()
	const opened = { version: index.version, files, data }
	bundles.set(bundle, opened)
	return opened
}

export async function run(
	module: WebAssembly.Module,
	bundle: Uint8Array,
	job: Job,
	inflate?: (bytes: Uint8Array) => Uint8Array
): Promise<Result> {
	const { version, files, data } = open(bundle)
	const tree = job.clean ? 'clean/' : 'patched/'
	const input = encoder.encode(
		JSON.stringify({
			xml: job.xml,
			expectedTree: job.expectedTree,
			trade: job.trade,
			skill: job.skill,
			weaponSet: job.weaponSet,
			configuration: job.configuration,
			upgrades: job.upgrades,
			trials: job.trials,
			sources: job.sources
		})
	)
	let inputOffset = 0
	const output: Uint8Array[] = []
	let outputSize = 0
	let luaMessage = ''
	let exports!: Exports
	const bytes = () => new Uint8Array(exports.memory.buffer)
	const view = () => new DataView(exports.memory.buffer)
	const text = (pointer: number, length: number) => decoder.decode(bytes().subarray(pointer, pointer + length))
	// Calls fn for each WASI iovec and stores the total it returns.
	const vectors = (iovs: number, count: number, total: number, fn: (pointer: number, length: number) => number) => {
		let sum = 0
		for (let i = 0; i < count; i++)
			sum += fn(view().getUint32(iovs + i * 8, true), view().getUint32(iovs + i * 8 + 4, true))
		view().setUint32(total, sum, true)
		return 0
	}

	const vaalglass = {
		// Bundle keys outside bridge/ come from the selected tree, and the patched tree falls back to clean.
		file(pointer: number, length: number, destination: number) {
			const key = text(pointer, length)
			const entry = key.startsWith('bridge/')
				? files.get(key)
				: (files.get(tree + key) ?? files.get(`clean/${key}`))
			if (!entry) return -1
			const [offset, size, raw] = entry
			if (destination) {
				const packed = data.subarray(offset, offset + size)
				const content = raw === undefined ? packed : inflate?.(packed)
				if (!content || content.length !== (raw ?? size))
					throw new CalculationError(500, 'Invalid calculator file.')
				bytes().set(content, destination)
			}
			return raw ?? size
		},
		try(fn: number, state: number, userdata: number) {
			const stack = exports.__stack_pointer.value
			try {
				exports.call(fn, state, userdata)
				return 0
			} catch (error) {
				if (error !== luaError) throw error
				exports.__stack_pointer.value = stack
				return 1
			}
		},
		throw() {
			throw luaError
		},
		error(pointer: number, length: number) {
			luaMessage = text(pointer, length)
		}
	}

	// stdin carries the job and stdout the result. stderr holds PoB's console output, which is dropped unread.
	const wasi: Record<string, (...args: never[]) => unknown> = {
		fd_read: (fd: number, iovs: number, count: number, read: number) =>
			fd !== 0
				? badDescriptor
				: vectors(iovs, count, read, (pointer, length) => {
						const chunk = input.subarray(inputOffset, inputOffset + length)
						bytes().set(chunk, pointer)
						inputOffset += chunk.length
						return chunk.length
					}),
		fd_write: (fd: number, iovs: number, count: number, written: number) =>
			fd !== 1 && fd !== 2
				? badDescriptor
				: vectors(iovs, count, written, (pointer, length) => {
						if (fd === 1) {
							outputSize += length
							if (outputSize > maxOutput)
								throw new CalculationError(500, 'The engine output is too large.')
							output.push(bytes().slice(pointer, pointer + length))
						}
						return length
					}),
		fd_fdstat_get: (fd: number, stat: number) => {
			if (fd > 2) return badDescriptor
			bytes().fill(0, stat, stat + 24)
			return 0
		},
		fd_close: (fd: number) => (fd > 2 ? badDescriptor : 0),
		// No preopened directories, so libc cannot open any host path.
		fd_prestat_get: () => badDescriptor,
		environ_sizes_get: (count: number, size: number) => {
			view().setUint32(count, 0, true)
			view().setUint32(size, 0, true)
			return 0
		},
		environ_get: () => 0,
		clock_time_get: (id: number, _precision: bigint, time: number) => {
			const milliseconds = id === 0 ? Date.now() : performance.now()
			view().setBigUint64(time, BigInt(Math.round(milliseconds * 1e6)), true)
			return 0
		},
		proc_exit: (code: number) => {
			throw new Exit(code)
		}
	}
	for (const { module: name, name: field } of WebAssembly.Module.imports(module))
		if (name === 'wasi_snapshot_preview1') wasi[field] ??= () => notImplemented

	const instance = await WebAssembly.instantiate(module, { vaalglass, wasi_snapshot_preview1: wasi })
	exports = instance.exports as unknown as Exports
	let code: number
	try {
		exports._initialize()
		code = exports.run()
	} catch (error) {
		if (error instanceof CalculationError) throw error
		if (!(error instanceof Exit))
			// biome-ignore lint/style/useErrorCause: CalculationError accepts its cause in the third argument.
			throw new CalculationError(500, `The engine stopped: ${(error as Error)?.message ?? error}`, {
				cause: error
			})
		code = error.code
	}

	let body: Record<string, unknown> | undefined
	try {
		body = JSON.parse(decoder.decode(concat(output)))
	} catch {
		body = undefined
	}
	if (!body || typeof body !== 'object')
		throw new CalculationError(500, `The engine stopped without a result.${luaMessage ? ` ${luaMessage}` : ''}`)
	const status = statusForExit[code] ?? 500
	if (status !== 200) throw new CalculationError(status, String(body.error ?? 'The engine failed.'))
	const result = body as Omit<Result, 'version' | 'memoryBytes'>
	return {
		stats: result.stats,
		gems: result.gems,
		trade: result.trade,
		skill: result.skill,
		weaponSet: result.weaponSet,
		version: job.clean ? version.clean : version.patched,
		assumptions: [
			...result.assumptions,
			...(job.clean ? ['Clean upstream engine. No Vaalglass fixes were applied.'] : []),
			...version.limitations
		],
		unsupported: result.unsupported,
		options: result.options,
		...(job.upgrades ? { upgrades: result.upgrades } : {}),
		...(job.trials ? { trials: result.trials } : {}),
		...(job.sources ? { sources: result.sources } : {}),
		memoryBytes: exports.memory.buffer.byteLength
	}
}

function concat(chunks: Uint8Array[]) {
	const joined = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0))
	let offset = 0
	for (const chunk of chunks) {
		joined.set(chunk, offset)
		offset += chunk.length
	}
	return joined
}
