// Runs one calculation in a fresh LuaJIT process, so no player state survives between jobs.
import { spawn } from 'node:child_process'
import { join } from 'node:path'

export type Job = {
	xml: string
	skill?: number
	weaponSet?: number
	configuration?: Record<string, string | number | boolean>
}
export type Outcome = { status: number; body: Record<string, unknown> }

// calc.lua exit codes: 0 result, 2 invalid input, 3 PoB failed on this build.
const statusForExit: Record<number, number> = { 0: 200, 2: 400, 3: 422 }
const maxOutput = 16 * 1024 * 1024

export function runJob(tree: string, job: Job, timeoutMs: number): Promise<Outcome> {
	return new Promise(resolve => {
		// A minimal environment: no CI flag (production ModCache), no inherited secrets.
		const child = spawn(process.env.LUAJIT ?? 'luajit', [join(import.meta.dirname, 'calc.lua')], {
			cwd: join(tree, 'src'),
			env: {
				LUA_PATH: '?.lua;../runtime/lua/?.lua;../runtime/lua/?/init.lua',
				LUA_CPATH: process.env.LUA_CPATH ?? '',
				HOME: '/tmp'
			},
			stdio: ['pipe', 'pipe', 'ignore']
		})
		const chunks: Buffer[] = []
		let size = 0
		let timedOut = false
		const timer = setTimeout(() => {
			timedOut = true
			child.kill('SIGKILL')
		}, timeoutMs)
		child.stdout.on('data', (chunk: Buffer) => {
			size += chunk.length
			if (size > maxOutput) child.kill('SIGKILL')
			else chunks.push(chunk)
		})
		child.on('error', () => undefined)
		child.on('close', code => {
			clearTimeout(timer)
			if (timedOut) return resolve({ status: 504, body: { error: 'The calculation timed out.' } })
			let body: unknown
			try {
				body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
			} catch {
				body = null
			}
			if (!body || typeof body !== 'object')
				return resolve({ status: 500, body: { error: 'The engine stopped without a result.' } })
			resolve({ status: statusForExit[code ?? 1] ?? 500, body: body as Record<string, unknown> })
		})
		child.stdin.on('error', () => undefined)
		child.stdin.end(JSON.stringify(job))
	})
}
