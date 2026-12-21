import { setTimeout as sleep } from 'node:timers/promises'
import { Worker } from 'node:worker_threads'
import type { Result } from '../wasm/runtime.ts'
import { sha256 } from './files.ts'
import type { Job, Reply, Request } from './pob.worker.ts'

/** Runs every job of one MCP request and returns one result per job, or throws. */
export type Calculate = (jobs: Job[], signal: AbortSignal) => Promise<Result[]>

const LIMIT = 10 * 60_000
const RETRY = 5_000
const MAX_BACKOFF = 5 * 60_000
// The Worker closes a socket with this code when the same account connected another helper.
const REPLACED = 4001
// Bun and Node send these headers. The DOM type that wasm/runtime.ts needs for WebAssembly does not list them.
const Socket = WebSocket as unknown as new (url: string, init: { headers: Record<string, string> }) => WebSocket

/**
 * Runs each calculation in a fresh thread with the server's reviewed calculator, checked and cached in `dir`.
 * build.ts compiles pob.worker.ts into the exe beside main.ts.
 */
export function pobCalculator(server: string, dir: string, userAgent: string): Calculate {
	return (jobs, signal) =>
		new Promise((resolve, reject) => {
			signal.throwIfAborted()
			const worker = new Worker(new URL('./pob.worker.ts', import.meta.url), {
				workerData: { server, dir, userAgent, jobs } satisfies Request
			})
			// A build from an MCP client must not keep a CPU core busy while the player plays.
			const limit = AbortSignal.any([signal, AbortSignal.timeout(LIMIT)])
			const abort = () => {
				if (!signal.aborted)
					reject(new Error(`The calculation took more than ${LIMIT / 60_000} minutes and stopped.`))
				worker.terminate()
			}
			limit.addEventListener('abort', abort, { once: true })
			// Ending the thread frees its WebAssembly memory at once. After a reply, a second settle does nothing.
			const finish = () => {
				limit.removeEventListener('abort', abort)
				worker.terminate()
			}
			worker.once('message', (reply: Reply) => {
				finish()
				if ('error' in reply) reject(new Error(reply.error))
				else resolve(reply.results)
			})
			worker.once('error', error => {
				finish()
				reject(error)
			})
			worker.once('exit', () => {
				finish()
				reject(new Error('The calculator stopped. Check the free memory on this PC.'))
			})
		})
}

/**
 * Answers MCP calculations for the paired account over /api/mcp/calculator until the returned function stops it.
 * It speaks the Studio tab's protocol: one calculation at a time, identical polls share one answer for ten minutes,
 * and a `pending` reply goes out after 8 seconds. It reconnects with backoff and reads the token on each connect.
 */
export function serveCalculator(
	server: string,
	token: () => string | undefined,
	userAgent: string,
	calculate: Calculate,
	log: (line: string) => void
) {
	const stop = new AbortController()
	const answers = new Map<string, Promise<Reply>>()
	let busy = false
	let socket: WebSocket | undefined
	const pause = (ms: number) => sleep(ms, undefined, { signal: stop.signal }).catch(() => undefined)

	async function answer(ws: WebSocket, data: string) {
		let message: { id?: unknown; jobs?: unknown }
		try {
			message = JSON.parse(data)
		} catch {
			return
		}
		const { id, jobs } = message
		if (typeof id !== 'string' || !Array.isArray(jobs)) return
		const key = sha256(JSON.stringify(jobs))
		let reply = answers.get(key)
		if (!reply) {
			if (busy) return ws.send(JSON.stringify({ id, pending: true }))
			busy = true
			// Never log the jobs: they hold the player's build.
			log(`MCP calculator: running ${jobs.length} ${jobs.length === 1 ? 'job' : 'jobs'}`)
			reply = calculate(jobs, stop.signal).then(
				results => ({ results }),
				(error: unknown) => ({ error: error instanceof Error ? error.message : 'The calculation failed.' })
			)
			answers.set(key, reply)
			reply.then(result => {
				busy = false
				log(`MCP calculator: ${'error' in result ? `failed: ${result.error.slice(0, 200)}` : 'done'}`)
				sleep(10 * 60_000, undefined, { ref: false }).then(() => answers.delete(key))
			})
		}
		// Slow PoB runs outlive a single MCP request. The next identical poll gets the result.
		const pending = { pending: true } as const
		const response = await Promise.race([reply, sleep(8000, pending, { ref: false })])
		if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ id, ...response }))
	}

	/** Resolves with the close code once the socket closes, or 0 when it never opened. */
	const connect = (bearer: string) =>
		new Promise<number>(resolve => {
			const url = new URL('/api/mcp/calculator', server)
			url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
			// The token goes in a header, never in the URL.
			const ws = new Socket(url.href, { headers: { Authorization: `Bearer ${bearer}`, 'User-Agent': userAgent } })
			let opened = false
			socket = ws
			ws.addEventListener('open', () => {
				opened = true
				log('MCP calculator connected')
			})
			ws.addEventListener('message', event => {
				if (typeof event.data === 'string')
					answer(ws, event.data).catch(error => log(`MCP calculator could not answer: ${error}`))
			})
			ws.addEventListener('close', event => {
				socket = undefined
				if (opened) log(`MCP calculator disconnected: ${event.reason || event.code}`)
				resolve(opened ? event.code : 0)
			})
		})

	async function loop() {
		let failures = 0
		while (!stop.signal.aborted) {
			const bearer = token()
			if (!bearer) {
				await pause(RETRY)
				continue
			}
			const code = await connect(bearer)
			if (code === REPLACED) {
				log('MCP calculator: another helper took over. Turn the setting off and on to take it back.')
				return
			}
			failures = code ? 0 : failures + 1
			const wait = Math.min(RETRY * 2 ** failures, MAX_BACKOFF)
			if (!code) log(`MCP calculator could not connect. Next try in ${wait / 1000} s.`)
			await pause(wait)
		}
	}
	loop().catch(error => log(`MCP calculator stopped: ${error}`))

	return () => {
		stop.abort()
		socket?.close()
	}
}
