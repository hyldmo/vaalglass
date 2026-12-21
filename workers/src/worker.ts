import { DurableObject } from 'cloudflare:workers'
import { and, createDb, eq } from '@vaalglass/db'
import { session } from '@vaalglass/db/schema'
import { z } from 'zod'
import { type Calculation, calculation, getRelease, type Job, limitation, matchesEngine, upstream } from './engine'

export { default } from './index'

type Reply = { results: Calculation[] } | { error: string } | { pending: true }
type Kind = 'studio' | 'helper'
const names: Record<Kind, string> = { studio: 'your Studio tab', helper: 'your Vaalglass Helper' }
const reply = z.object({
	id: z.uuid(),
	results: z.array(calculation).optional(),
	error: z.string().optional(),
	pending: z.boolean().optional()
})

// One account per object, with one Studio tab and one desktop helper socket.
// Only the open sockets and the outstanding RPC hold private data.
export class StudioCalculator extends DurableObject<Env> {
	private pending?: { id: string; socket: WebSocket; name: string; finish: (result: Reply) => void }

	override fetch(request: Request) {
		const kind: Kind = request.headers.get('X-Kind') === 'helper' ? 'helper' : 'studio'
		const pair = new WebSocketPair()
		// The helper reads 4001 as replaced and stays off, so two PCs do not take turns.
		for (const previous of this.ctx.getWebSockets(kind))
			previous.close(4001, kind === 'helper' ? 'Another helper connected.' : 'Another Studio tab connected.')
		this.ctx.acceptWebSocket(pair[1], [kind])
		pair[1].serializeAttachment({ id: request.headers.get('X-Session'), owner: request.headers.get('X-Owner') })
		return new Response(null, { status: 101, webSocket: pair[0] })
	}

	/** The Studio tab answers first, then the helper. A socket whose session ended or was revoked closes. */
	private async active() {
		for (const kind of ['studio', 'helper'] as const) {
			const socket = this.ctx.getWebSockets(kind).find(ws => ws.readyState === WebSocket.OPEN)
			if (!socket) continue
			const { id, owner } = socket.deserializeAttachment()
			const [row] = await createDb(this.env.DB)
				.select({ expires: session.expiresAt })
				.from(session)
				.where(and(eq(session.id, id), eq(session.userId, owner)))
			if (row && new Date(row.expires).getTime() > Date.now() && socket.readyState === WebSocket.OPEN)
				return { socket, kind }
			socket.close(1000, 'Sign in again.')
		}
	}

	/** The calculator that would answer now, or null. */
	async connected() {
		return (await this.active())?.kind ?? null
	}

	async calculate(jobs: Job[]): Promise<Reply> {
		const calculator = await this.active()
		if (!calculator) return { error: limitation }
		const { socket, kind } = calculator
		const name = names[kind]
		const release = await getRelease(this.env)
		if (this.env.CATALOG && !(release?.wasm && matchesEngine(release)))
			return { error: 'A reviewed browser release matching this Worker is required.' }
		if (this.pending) return { pending: true }
		const id = crypto.randomUUID()
		const answer = await new Promise<Reply>((resolve, reject) => {
			const timer = setTimeout(() => finish({ error: `The calculation in ${name} timed out.` }), 120000)
			const finish = (result: Reply) => {
				clearTimeout(timer)
				this.pending = undefined
				resolve(result)
			}
			this.pending = { id, socket, name, finish }
			try {
				socket.send(JSON.stringify({ id, jobs }))
			} catch (error) {
				clearTimeout(timer)
				this.pending = undefined
				reject(error)
			}
		})
		if (!('results' in answer)) return answer
		const results = answer.results
		if (
			results.length !== jobs.length ||
			results.some(
				(result, index) =>
					result.version.upstream !== upstream ||
					(release &&
						(result.version.game !== release.game ||
							result.version.revision !== (jobs[index].clean ? 'clean' : release.patchRevision) ||
							JSON.stringify(result.version.fixes) !==
								JSON.stringify(jobs[index].clean ? [] : release.fixes))) ||
					(result.weaponSet !== jobs[index].weaponSet && jobs[index].weaponSet !== undefined) ||
					JSON.stringify(result.version) !== JSON.stringify(results[0].version)
			)
		) {
			return {
				error: `The calculator in ${name} returned a different engine, weapon set or result count. No comparison was made.`
			}
		}
		for (const result of results)
			result.assumptions.push(
				kind === 'helper'
					? 'Calculated by the Vaalglass Helper on your PC. Results are client-reported.'
					: 'Calculated in your connected Studio tab. Results are client-reported.'
			)
		return { results }
	}

	override webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
		if (!this.pending || this.pending.socket !== socket || typeof message !== 'string') return
		let parsed: unknown
		try {
			parsed = JSON.parse(message)
		} catch {
			return this.pending.finish({ error: `Malformed calculation response from ${this.pending.name}.` })
		}
		const data = reply.safeParse(parsed)
		if (!data.success)
			return this.pending.finish({ error: `Invalid calculation response from ${this.pending.name}.` })
		if (data.data.id !== this.pending.id) return
		if (data.data.pending) return this.pending.finish({ pending: true })
		const { results, error } = data.data
		this.pending.finish(
			results ? { results } : { error: error || `The calculation in ${this.pending.name} failed.` }
		)
	}

	override webSocketClose(socket: WebSocket) {
		if (this.pending?.socket === socket)
			this.pending.finish({
				error: `The calculator in ${this.pending.name} disconnected during the calculation.`
			})
		socket.close()
	}

	override webSocketError(socket: WebSocket) {
		this.webSocketClose(socket)
	}
}
