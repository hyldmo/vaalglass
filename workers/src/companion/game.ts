// Reads Path of Exile 2 Client.txt and poe2_production_Config.ini text. Runs in the browser and the Worker.
// Only recognized system events and plain settings survive. Chat, addresses and raw lines are never kept.

export interface LogState {
	character: { name: string; class: string; level: number } | null
	area: { name: string; level: number | null; entered_at: string } | null
	afk: boolean | null
	gateway: string | null
	last_event_at: string | null
	deaths: Record<string, number>
	pending_area_level: number | null
	lines: number
	events: number
}

const linePattern = /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}:\d{2}:\d{2}) \S+ \S+ \[[^\]]*\] (.*)$/
// Character names cannot contain spaces or colons, so chat lines ("Name: text") never match these.
const events: [RegExp, (state: LogState, match: RegExpExecArray, at: string) => void][] = [
	[
		/^Generating level (\d+) area "/,
		(state, [, level]) => {
			state.pending_area_level = Number(level)
		}
	],
	[
		/^: You have entered (.+?)\.?$/,
		(state, [, name], at) => {
			state.area = { name, level: state.pending_area_level, entered_at: at }
			state.pending_area_level = null
		}
	],
	[
		/^: ([^\s:]+) \(([^)]+)\) is now level (\d+)$/,
		(state, [, name, characterClass, level]) => {
			state.character = { name, class: characterClass, level: Number(level) }
		}
	],
	[
		/^: ([^\s:]+) has been slain\.$/,
		(state, [, name]) => {
			state.deaths[name] = (state.deaths[name] ?? 0) + 1
		}
	],
	[
		/^: AFK mode is now (ON|OFF)\b/,
		(state, [, mode]) => {
			state.afk = mode === 'ON'
		}
	],
	[
		// Keep only the login gateway label, never a port or instance address.
		/^Connect(?:ed|ing) to ([a-z0-9-]+)\.login\./i,
		(state, [, gateway]) => {
			state.gateway = gateway
		}
	]
]

/** Applies complete log lines to the previous state. Pass only whole lines. */
export function readClientLog(text: string, previous?: LogState): LogState {
	const state: LogState = previous
		? { ...previous, deaths: { ...previous.deaths } }
		: {
				character: null,
				area: null,
				afk: null,
				gateway: null,
				last_event_at: null,
				deaths: {},
				pending_area_level: null,
				lines: 0,
				events: 0
			}
	for (const line of text.split(/\r?\n/)) {
		if (!line) continue
		state.lines++
		const parts = linePattern.exec(line)
		if (!parts) continue
		const [, year, month, day, time, message] = parts
		for (const [pattern, apply] of events) {
			const match = pattern.exec(message)
			if (!match) continue
			const at = `${year}-${month}-${day} ${time}`
			apply(state, match, at)
			state.events++
			state.last_event_at = at
			break
		}
	}
	return state
}

/** The shareable part of a log state. Other players' names stay out. */
export function gameState(state: LogState) {
	return {
		character: state.character,
		area: state.area,
		deaths: state.character ? (state.deaths[state.character.name] ?? 0) : null,
		afk: state.afk,
		gateway: state.gateway,
		last_event_at: state.last_event_at,
		lines_read: state.lines,
		events_recognized: state.events
	}
}

const sensitiveKey =
	/mail|account|login|user|name|pass|token|secret|auth|chat|whisper|friend|guild|party|(^|_)ip($|_)|addr|host|server|path|dir|file|url/i
const plainValue = /^(?:true|false|-?\d+(?:\.\d+)?|[A-Za-z][\w .-]{0,31})$/
const gatewayValue = /^[A-Za-z][\w ().-]{0,47}$/

/** Summarizes display, input, gateway and language settings. Other sections are counted, not returned. */
export function readGameConfig(text: string) {
	const summary = {
		gateway: null as string | null,
		language: null as string | null,
		display: {} as Record<string, string>,
		input: {} as Record<string, string>,
		omitted: 0
	}
	let section = ''
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim()
		if (!line || line.startsWith(';') || line.startsWith('#')) continue
		const header = /^\[([^\]]+)\]$/.exec(line)
		if (header) {
			section = header[1]
			continue
		}
		const split = line.indexOf('=')
		if (split < 1) continue
		const key = line.slice(0, split).trim()
		const value = line.slice(split + 1).trim()
		const group = /display|graphic|render|video/i.test(section)
			? summary.display
			: /input|control|keyboard|mouse|gamepad/i.test(section)
				? summary.input
				: null
		if (/^gateway$/i.test(key) && gatewayValue.test(value)) summary.gateway = value
		else if (/^language$/i.test(key) && plainValue.test(value)) summary.language = value
		else if (group && !sensitiveKey.test(key) && plainValue.test(value)) group[key] = value
		else summary.omitted++
	}
	return summary
}

type Cursor = { offset: number; fingerprint: string; state: LogState }
/** Detect truncation or replacement without keeping private log lines between refreshes. */
export async function readLogFile(file: Blob, previous?: Cursor) {
	async function fingerprint(offset: number) {
		const bytes = await file.slice(Math.max(0, offset - 4096), offset).arrayBuffer()
		return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).join('.')
	}
	const rotated =
		!!previous && (file.size < previous.offset || (await fingerprint(previous.offset)) !== previous.fingerprint)
	let offset = previous && !rotated ? previous.offset : 0
	let state = previous && !rotated ? previous.state : readClientLog('')
	const decoder = new TextDecoder()
	while (offset < file.size) {
		const bytes = new Uint8Array(await file.slice(offset, offset + 1024 * 1024).arrayBuffer())
		const end = bytes.lastIndexOf(10) + 1
		if (!end) {
			if (offset + bytes.length < file.size)
				throw new Error('No complete log line found. Choose a Client.txt file.')
			break
		}
		state = readClientLog(decoder.decode(bytes.subarray(0, end)), state)
		offset += end
	}
	return { state, offset, fingerprint: await fingerprint(offset), rotated }
}
