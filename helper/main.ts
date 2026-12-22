import { execFile, spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { access, mkdir, writeFile } from 'node:fs/promises'
import { connect, createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs, promisify } from 'node:util'
import { pobCalculator, serveCalculator } from './calculator.ts'
import { EXTENSIONS, type Folder, forget, type Saved, saveFile } from './files.ts'
import { syncGame } from './game.ts'
import { watchRuneshapes } from './runeshape.ts'
import { stashSage } from './stashsage.ts'
import { startTray } from './tray.ts'
import { onlineFilterName, Rejected, uploadFiles } from './upload.ts'

declare const HELPER_VERSION: string | undefined
const VERSION = typeof HELPER_VERSION === 'string' ? HELPER_VERSION : '0.0.0-dev'
const USER_AGENT = `VaalglassHelper/${VERSION}`
const CLIENT_ID = 'vaalglass-helper'
const POLL = 10_000
const MAX_BACKOFF = 5 * 60_000
const UPDATE_EVERY = 60 * 60_000
const PIPE = process.platform === 'win32' ? '\\\\.\\pipe\\vaalglass-helper' : join(tmpdir(), 'vaalglass-helper.sock')
const STATE_FILE = join(process.env.APPDATA ?? join(homedir(), '.config'), 'Vaalglass Helper', 'state.json')
const LOG_FILE = join(process.env.LOCALAPPDATA ?? join(homedir(), '.cache'), 'Vaalglass Helper', 'helper.log')
const CALCULATOR_DIR = join(dirname(LOG_FILE), 'calculator')

/**
 * `panels: false` turns the in-game panels off. `prices: true` lets F7 copy rare items after the player agreed.
 * `calculator: true` runs PoB2 for the account's MCP clients.
 */
type State = {
	server: string
	token?: string
	prompted?: boolean
	panels?: boolean
	prices?: boolean
	calculator?: boolean
	files: Record<string, Saved>
}
type Listing = { key: string; folder: Folder; name: string; version: string }
class Unauthorized extends Error {}

const run = promisify(execFile)
const { values: args } = parseArgs({ options: { version: { type: 'boolean' }, server: { type: 'string' } } })
const serverUrl = new URL(args.server ?? process.env.VAALGLASS_URL ?? 'https://vaalglass.hyldmo.workers.dev')
if (!/^https?:$/.test(serverUrl.protocol)) throw new Error('The server must be an http or https URL')
const server = serverUrl.origin
let state: State
let documents: string
let pairingUrl: string | undefined
let shown = 'Starting'
let tray: ((status: string) => void) | undefined
let panels: ((on: boolean, prices: boolean) => void) | undefined
let stopCalculator: (() => void) | undefined

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

// Never pass the token here.
function log(line: string) {
	try {
		mkdirSync(dirname(LOG_FILE), { recursive: true })
		if ((statSync(LOG_FILE, { throwIfNoEntry: false })?.size ?? 0) > 1_000_000)
			renameSync(LOG_FILE, `${LOG_FILE}.1`)
		appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`)
	} catch {
		// A full disk or a locked log must not stop the sync.
	}
}

/** Shows what the helper does in the tray, and logs each change once. */
function status(text: string) {
	if (text === shown) return
	shown = text
	log(text)
	tray?.(text)
}

function load(): State {
	// A null prototype keeps server-chosen keys such as __proto__ ordinary entries.
	const files = Object.create(null) as Record<string, Saved>
	try {
		const saved = JSON.parse(readFileSync(STATE_FILE, 'utf8')) as State
		// A token and file records belong to the server that issued them.
		if (saved.server === server) return { ...saved, files: Object.assign(files, saved.files) }
	} catch {
		// No state yet, or unreadable state: pair again.
	}
	return { server, files }
}

function save() {
	mkdirSync(dirname(STATE_FILE), { recursive: true })
	writeFileSync(`${STATE_FILE}.tmp`, JSON.stringify(state))
	renameSync(`${STATE_FILE}.tmp`, STATE_FILE)
}

// The helper opens its own server, and the official trade site for a search that the player asked for.
function open(url: string) {
	const target = new URL(url, server)
	if (!(/^https?:$/.test(target.protocol) && [server, 'https://www.pathofexile.com'].includes(target.origin)))
		return log(`Refused to open ${target.origin}`)
	// rundll32 passes its own show state to the browser, so it must not start hidden.
	const [command, ...rest] =
		process.platform === 'win32'
			? ['rundll32.exe', 'url.dll,FileProtocolHandler']
			: [process.platform === 'darwin' ? 'open' : 'xdg-open']
	execFile(command, [...rest, target.href], error => error && log(`Could not open the browser: ${error.message}`))
}

function show() {
	open(state.token ? `${server}/helper` : (pairingUrl ?? `${server}/helper`))
}

const post = (path: string, body: object) =>
	fetch(new URL(path, server), {
		method: 'POST',
		headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(30_000)
	})

async function call<T>(procedure: string, query: string, init: RequestInit = {}) {
	const response = await fetch(new URL(`/api/trpc/${procedure}${query}`, server), {
		...init,
		headers: {
			'User-Agent': USER_AGENT,
			Authorization: `Bearer ${state.token}`,
			'Content-Type': 'application/json'
		},
		// A redirect could carry the token to another host.
		redirect: 'error',
		signal: AbortSignal.timeout(30_000)
	})
	if (response.status === 401) throw new Unauthorized()
	if (response.status === 400) {
		const body = (await response.json().catch(() => ({}))) as { error?: { message?: string } }
		throw new Rejected(body.error?.message ?? `${procedure} answered 400`)
	}
	if (!response.ok) throw new Error(`${procedure} answered ${response.status}`)
	return ((await response.json()) as { result: { data: T } }).result.data
}

const trpc = <T>(procedure: string, input?: unknown) =>
	call<T>(procedure, input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`)

const mutate = <T>(procedure: string, input: unknown) =>
	call<T>(procedure, '', { method: 'POST', body: JSON.stringify(input) })

async function pair() {
	for (;;) {
		const response = await post('/api/auth/device/code', { client_id: CLIENT_ID })
		if (!response.ok) throw new Error(`The device code request answered ${response.status}`)
		const code = (await response.json()) as {
			device_code: string
			verification_uri: string
			verification_uri_complete?: string
			expires_in: number
			interval?: number
		}
		if (typeof code.device_code !== 'string' || typeof code.verification_uri !== 'string' || !(code.expires_in > 0))
			throw new Error('The device code reply is incomplete')
		pairingUrl = code.verification_uri_complete ?? code.verification_uri
		status('Waiting for sign-in')
		// Open the browser once per pairing, not on every code renewal.
		if (!state.prompted) {
			state.prompted = true
			save()
			open(pairingUrl)
		}
		let wait = (code.interval || 5) * 1000
		const deadline = Date.now() + code.expires_in * 1000
		while (Date.now() < deadline) {
			await sleep(wait)
			const reply = await post('/api/auth/device/token', {
				grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
				device_code: code.device_code,
				client_id: CLIENT_ID
			})
			const body = (await reply.json()) as { access_token?: string; error?: string }
			if (reply.ok && body.access_token) {
				pairingUrl = undefined
				return body.access_token
			}
			if (body.error === 'slow_down') wait += 5000
			else if (body.error === 'expired_token' || body.error === 'access_denied') break
			else if (body.error !== 'authorization_pending') throw new Error(`Pairing failed: ${body.error}`)
		}
	}
}

const exists = (path: string) =>
	access(path).then(
		() => true,
		() => false
	)

// Skips a folder until the game or PoB2 has created its root.
async function folderDir(folder: Folder) {
	const poe2 = join(documents, 'My Games', 'Path of Exile 2')
	const pob2 = join(documents, 'Path of Building (PoE2)')
	const [root, dir] =
		folder === 'pob2' ? [pob2, join(pob2, 'Builds')] : [poe2, folder === 'poe2' ? poe2 : join(poe2, 'buildplanner')]
	if (!(await exists(root))) return undefined
	await mkdir(dir, { recursive: true })
	return dir
}

async function sync() {
	const listing = await trpc<unknown>('helper.files')
	if (!Array.isArray(listing)) throw new Error('helper.files returned no list')
	const files = listing.filter(
		(file): file is Listing =>
			typeof file?.key === 'string' &&
			typeof file.name === 'string' &&
			typeof file.version === 'string' &&
			Object.hasOwn(EXTENSIONS, file.folder)
	)
	const live = new Set(files.map(file => file.key))
	// Only a listing where every entry is well formed may delete files.
	if (files.length === listing.length)
		for (const [key, record] of Object.entries(state.files)) {
			// The player's own files keep their records, so skip them without a save.
			if (live.has(key) || record.own) continue
			try {
				if (await forget(state.files, key)) log(`Deleted ${record.path}`)
				save()
			} catch (error) {
				log(`Could not delete ${record.path}: ${message(error)}`)
			}
		}
	for (const file of files) {
		if (state.files[file.key]?.version === file.version) continue
		try {
			const dir = await folderDir(file.folder)
			if (!dir) continue
			const { content } = await trpc<{ content: unknown }>('helper.file', { key: file.key })
			if (typeof content !== 'string') throw new Error('helper.file returned no content')
			const path = await saveFile(dir, EXTENSIONS[file.folder], file, content, state.files, live)
			save()
			log(`Wrote ${path}`)
		} catch (error) {
			if (error instanceof Unauthorized) throw error
			log(`Could not write ${file.name}: ${message(error)}`)
		}
	}
	return files
}

const failed = (what: string) => (error: unknown) => {
	if (error instanceof Unauthorized) throw error
	log(`Could not upload ${what}: ${message(error)}`)
}

// Builds and filters upload apart, so a failing build cannot hold back the filters.
async function upload(files: Listing[]) {
	const pob2 = await folderDir('pob2')
	if (pob2)
		await uploadFiles(
			'build',
			[{ dir: pob2, ext: '.xml', deep: true }],
			files,
			state.files,
			({ content, ...input }) => mutate('savedBuilds.save', { ...input, xml: content }),
			save,
			log
		).catch(failed('builds'))
	const poe2 = await folderDir('poe2')
	if (poe2) {
		await uploadFiles(
			'filter',
			[
				{ dir: poe2, ext: '.filter' },
				{ dir: join(poe2, 'OnlineFilters'), name: onlineFilterName }
			],
			files,
			state.files,
			({ content, ...input }) => mutate('saved.save', { ...input, text: content }),
			save,
			log
		).catch(failed('filters'))
		// The server turns each in-game Build Planner file into PoB XML. The copy lands in PoB2 only after a web edit,
		// or through a helper on another PC, because this helper already holds its version.
		await uploadFiles(
			'build',
			[{ dir: join(poe2, 'buildplanner'), ext: '.build' }],
			files,
			state.files,
			({ content, ...input }) =>
				mutate('savedBuilds.save', {
					...input,
					// The label tells players in Vaalglass and PoB2 where the build came from.
					name: input.id ? input.name : `${input.name} (Build Planner)`,
					planner: content
				}),
			save,
			log
		).catch(failed('planner builds'))
	}
}

async function loop() {
	let failures = 0
	for (;;) {
		try {
			if (!state.token) {
				state.token = await pair()
				save()
				log('Paired')
			}
			const files = await sync()
			// The uploads catch their own errors. This catch covers a folder the helper cannot create.
			await upload(files).catch(failed('files'))
			await syncGame(documents, report => mutate('helper.reportGame', report)).catch(error => {
				if (error instanceof Unauthorized) throw error
				log(`Could not send the game state: ${message(error)}`)
			})
			failures = 0
			status(`In sync: ${files.length} ${files.length === 1 ? 'file' : 'files'}`)
			await sleep(POLL)
		} catch (error) {
			if (error instanceof Unauthorized) {
				log('The server no longer accepts this helper, pairing again')
				state.token = undefined
				state.prompted = false
				save()
				continue
			}
			failures++
			log(`Sync failed: ${message(error)}`)
			status('Sync failed, retrying')
			await sleep(Math.min(POLL * 2 ** failures, MAX_BACKOFF))
		}
	}
}

const powershell = async (script: string, env: Record<string, string> = {}) =>
	(
		await run(
			'powershell.exe',
			[
				'-NoProfile',
				'-NonInteractive',
				'-ExecutionPolicy',
				'Bypass',
				'-Command',
				`[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}`
			],
			{ windowsHide: true, env: { ...process.env, ...env } }
		)
	).stdout.trim()

async function documentsDir() {
	if (process.platform !== 'win32') return join(homedir(), 'Documents')
	try {
		// Get-ItemProperty expands the variables in this value. OneDrive often moves Documents.
		const path = await powershell(
			"(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders').Personal"
		)
		if (path) return path
	} catch (error) {
		log(`Could not read the Documents folder: ${message(error)}`)
	}
	return join(process.env.USERPROFILE ?? homedir(), 'Documents')
}

/** The signer subject when Windows trusts the file's signature. */
async function signer(file: string) {
	const json = await powershell(
		'Get-AuthenticodeSignature -LiteralPath $env:VAALGLASS_FILE | ForEach-Object { @{ status = [string]$_.Status; subject = [string]$_.SignerCertificate.Subject } } | ConvertTo-Json -Compress',
		{ VAALGLASS_FILE: file }
	)
	const { status, subject } = JSON.parse(json) as { status: string; subject: string }
	return status === 'Valid' && subject ? subject : undefined
}

const semver = (version: string) => /^(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number)
function newer(a: string, b: string) {
	const [x, y] = [semver(a), semver(b)]
	if (!(x && y)) return false
	const i = x.findIndex((part, index) => part !== y[index])
	return i >= 0 && x[i]! > y[i]!
}

async function update() {
	if (process.platform !== 'win32' || !semver(VERSION)) return
	const self = await signer(process.execPath)
	// Unsigned development builds never replace themselves.
	if (!self) return
	// Every release carries helper.json. It names the newest helper build, which may belong to an earlier release.
	const releases = 'https://github.com/hyldmo/vaalglass/releases'
	const response = await fetch(`${releases}/latest/download/helper.json`, { headers: { 'User-Agent': USER_AGENT } })
	if (!response.ok) throw new Error(`The release manifest answered ${response.status}`)
	const latest = (await response.json()) as { version?: unknown; url?: unknown }
	const url = URL.parse(String(latest.url))
	if (!(typeof latest.version === 'string' && newer(latest.version, VERSION))) return
	if (!url?.href.startsWith(`${releases}/download/`)) throw new Error('The release manifest names another download')
	const download = await fetch(url, { headers: { 'User-Agent': USER_AGENT } })
	if (!download.ok) throw new Error(`The ${latest.version} download answered ${download.status}`)
	const setup = join(tmpdir(), `VaalglassHelperSetup-${latest.version}.exe`)
	await writeFile(setup, new Uint8Array(await download.arrayBuffer()))
	if ((await signer(setup)) !== self) return log(`Skipped ${latest.version}: its signer does not match this helper`)
	status(`Updating to ${latest.version}`)
	// Setup stops this helper, replaces it and starts the new one.
	spawn(setup, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'], { detached: true, stdio: 'ignore' }).unref()
	process.exit(0)
}

/** Asks a running helper to show itself. False when none answers. */
const notify = () =>
	new Promise<boolean>(resolve => {
		const socket = connect(PIPE, () => socket.end('show\n', () => resolve(true)))
		socket.on('error', () => resolve(false))
	})

/** False when another helper already owns the pipe. */
const listen = () =>
	new Promise<boolean>((resolve, reject) => {
		const pipe = createServer(socket => {
			let text = ''
			socket.setEncoding('utf8')
			socket.on('data', chunk => {
				text += chunk
				if (text.length > 16) socket.destroy()
			})
			socket.on('end', () => {
				if (text === 'show\n') show()
			})
			socket.on('error', () => undefined)
		})
		pipe.on('error', error =>
			(error as NodeJS.ErrnoException).code === 'EADDRINUSE' ? resolve(false) : reject(error)
		)
		pipe.listen(PIPE, () => resolve(true))
	})

function calculator(on: boolean) {
	if (on && !stopCalculator)
		stopCalculator = serveCalculator(
			server,
			() => state.token,
			USER_AGENT,
			pobCalculator(server, CALCULATOR_DIR, USER_AGENT),
			log
		)
	else if (!on && stopCalculator) {
		stopCalculator()
		stopCalculator = undefined
	}
}

const sage = stashSage(join(dirname(LOG_FILE), 'stashsage'), USER_AGENT)
/** Fetches StashSage's newest models while price checks are on. Until they arrive, the server asks StashSage. */
const refreshModels = () => {
	if (state.prices)
		sage.refresh().then(
			fresh => fresh && log("Downloaded StashSage's newest price models"),
			error => log(`Could not download StashSage's price models: ${message(error)}`)
		)
}

let updating: Promise<void> | undefined

async function main() {
	if (await notify()) return
	// A Unix socket file outlives a crashed development run. Windows removes a pipe with its process.
	if (process.platform !== 'win32') rmSync(PIPE, { force: true })
	state = load()
	if (!(await listen())) {
		await notify()
		return
	}
	log(`Vaalglass Helper ${VERSION} started for ${server}`)
	if (process.platform === 'win32')
		tray = startTray(
			VERSION,
			state.panels !== false,
			state.prices === true,
			state.calculator === true,
			action => {
				if (action === 'open') return show()
				if (action === 'quit') {
					log('Quit from the tray')
					process.exit(0)
				}
				const [name, value] = action.split(' ')
				if (name === 'prices') state.prices = value === 'on'
				else if (name === 'calculator') state.calculator = value === 'on'
				else state.panels = value === 'on'
				save()
				log(
					`In-game panels ${state.panels !== false ? 'on' : 'off'}, price checks ${state.prices ? 'on' : 'off'}, MCP calculator ${state.calculator ? 'on' : 'off'}`
				)
				panels?.(state.panels !== false, state.prices === true)
				calculator(state.calculator === true)
				if (name === 'prices') refreshModels()
			},
			log
		)
	// Check before the steps that can fail, so a broken release still installs its fix.
	const checkUpdate = () => {
		updating = update().catch(error => log(`Update check failed: ${message(error)}`))
	}
	checkUpdate()
	setInterval(checkUpdate, UPDATE_EVERY)
	if (process.platform === 'win32') {
		refreshModels()
		setInterval(refreshModels, UPDATE_EVERY)
	}
	calculator(state.calculator === true)
	documents = await documentsDir()
	if (process.platform === 'win32') {
		panels = watchRuneshapes(trpc, mutate, log, USER_AGENT, open, sage.price)
		panels(state.panels !== false, state.prices === true)
	}
	await loop()
}

if (args.version) console.info(VERSION)
else
	main().catch(async error => {
		log(`Stopped: ${message(error)}`)
		// Exiting at once would stop an update download that could fix this error.
		await (updating ?? update().catch(() => undefined))
		process.exit(1)
	})
