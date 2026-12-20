// HTTP bridge for the PoB2 engine. POST /calculate runs one job. GET /health reports the engine version.
// The bridge only accepts build data. It never evaluates submitted code and never logs build content.
import { readFileSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { type Job, runJob } from './run.ts'

const engineDir = process.env.ENGINE_DIR ?? '/opt/vaalglass/engine'
const versions = JSON.parse(readFileSync(join(engineDir, 'version.json'), 'utf8'))
const maxBody = 3 * 1024 * 1024
const maxXml = 2 * 1024 * 1024
const maxDepth = 64
// shortcut: fixed limits sized for one standard-1 instance; measure memory per job before raising them.
const maxJobs = 2
const maxQueue = 16
const jobTimeout = 45_000

let running = 0
const waiting: (() => void)[] = []

async function withSlot<T>(task: () => Promise<T>): Promise<T | null> {
	if (running < maxJobs) running++
	else if (waiting.length >= maxQueue) return null
	else await new Promise<void>(resolve => waiting.push(resolve))
	try {
		return await task()
	} finally {
		const next = waiting.shift()
		if (next) next()
		else running--
	}
}

function nesting(xml: string) {
	let depth = 0
	let deepest = 0
	for (const [, close, , selfClosing] of xml.matchAll(/<(\/?)([A-Za-z_][^\s/>]*)[^>]*?(\/?)>/g)) {
		if (close) depth--
		else if (!selfClosing) deepest = Math.max(deepest, ++depth)
	}
	return deepest
}

const isInteger = (value: unknown, min: number, max: number) =>
	Number.isInteger(value) && (value as number) >= min && (value as number) <= max

// Returns the job, or a message that explains why the request is invalid.
function parse(input: unknown): { job: Job; clean: boolean } | string {
	if (!input || typeof input !== 'object' || Array.isArray(input)) return 'The body must be a JSON object.'
	const { xml, skill, weaponSet, configuration, clean, ...rest } = input as Record<string, unknown>
	if (Object.keys(rest).length) return `Unknown fields: ${Object.keys(rest).join(', ')}.`
	if (typeof xml !== 'string' || !xml.trim()) return 'xml must be a non-empty string.'
	if (xml.length > maxXml) return 'xml is larger than 2 MiB.'
	if (/<!(DOCTYPE|ENTITY)/i.test(xml)) return 'xml must not contain a DOCTYPE or entity declarations.'
	if (nesting(xml) > maxDepth) return `xml is nested deeper than ${maxDepth} levels.`
	if (skill !== undefined && !isInteger(skill, 1, 1000)) return 'skill must be a whole number from 1.'
	if (weaponSet !== undefined && !isInteger(weaponSet, 1, 3)) return 'weaponSet must be 1, 2 or 3.'
	if (clean !== undefined && typeof clean !== 'boolean') return 'clean must be true or false.'
	if (configuration !== undefined) {
		if (!configuration || typeof configuration !== 'object' || Array.isArray(configuration))
			return 'configuration must be an object.'
		const entries = Object.entries(configuration)
		if (entries.length > 200) return 'configuration has more than 200 options.'
		for (const [key, value] of entries) {
			if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key)) return `Invalid configuration option name ${key}.`
			const valid =
				typeof value === 'boolean' ||
				(typeof value === 'number' && Number.isFinite(value)) ||
				(typeof value === 'string' && value.length <= 128)
			if (!valid) return `Configuration option ${key} needs a boolean, finite number or short string.`
		}
	}
	return {
		job: { xml, skill, weaponSet, configuration } as Job,
		clean: clean === true
	}
}

function send(response: ServerResponse, status: number, body: unknown) {
	response.writeHead(status, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store',
		...(status === 503 ? { 'Retry-After': '5' } : {})
	})
	response.end(JSON.stringify(body))
}

const server = createServer((request, response) => {
	const path = new URL(request.url ?? '/', 'http://engine').pathname
	if (request.method === 'GET' && path === '/health')
		return send(response, 200, {
			status: 'ok',
			version: versions.patched,
			clean: versions.clean,
			limitations: versions.limitations
		})
	if (request.method !== 'POST' || path !== '/calculate') return send(response, 404, { error: 'Not found.' })

	const chunks: Buffer[] = []
	let size = 0
	request.on('data', (chunk: Buffer) => {
		size += chunk.length
		if (size > maxBody) {
			send(response, 413, { error: 'The request is larger than 3 MiB.' })
			request.destroy()
		} else chunks.push(chunk)
	})
	request.on('end', async () => {
		if (response.headersSent) return
		let input: unknown
		try {
			input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
		} catch {
			return send(response, 400, { error: 'The body must be valid JSON.' })
		}
		const parsed = parse(input)
		if (typeof parsed === 'string') return send(response, 400, { error: parsed })
		// Skip a queued job whose caller already gave up.
		const outcome = await withSlot(async () =>
			response.closed ? null : runJob(join(engineDir, parsed.clean ? 'clean' : 'patched'), parsed.job, jobTimeout)
		)
		if (response.closed) return
		if (!outcome) return send(response, 503, { error: 'The engine is busy. Try again shortly.' })
		if (outcome.status !== 200) return send(response, outcome.status, { error: outcome.body.error })
		const { stats, skill, weaponSet, assumptions, unsupported, options } = outcome.body as Record<string, unknown[]>
		send(response, 200, {
			stats,
			skill,
			weaponSet,
			version: parsed.clean ? versions.clean : versions.patched,
			assumptions: [
				...assumptions,
				...(parsed.clean ? ['Clean upstream engine. No Vaalglass fixes were applied.'] : []),
				...versions.limitations
			],
			unsupported,
			options
		})
	})
})

server.requestTimeout = 60_000
server.listen(Number(process.env.PORT ?? 8080), () =>
	console.info(`PoB engine listening on ${process.env.PORT ?? 8080}`)
)
