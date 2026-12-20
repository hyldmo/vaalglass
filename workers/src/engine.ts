import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import pin from '../../engine/upstream.json' with { type: 'json' }
import type { Job as BrowserJob } from '../../wasm/runtime'
import type { Bindings } from './auth'

export const upstream = pin.commit
const sha = z.string().regex(/^[a-f0-9]{64}$/)
const version = z.object({ upstream: z.string(), game: z.string(), revision: z.string(), fixes: z.array(z.string()) })
export const activeRelease = z.object({
	revision: z.string().regex(/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/),
	engine: z.string().regex(/^[a-f0-9]{40}$/),
	wasm: z.object({ runtime: sha, bundle: sha }).optional(),
	game: z.string().min(1),
	engineGame: z.string().min(1).optional(),
	tree: z.string().min(1),
	patchRevision: z.string().min(1),
	fixes: z.array(z.string()),
	published: z.union([z.iso.datetime(), z.iso.date()])
})
export async function getRelease(env: Bindings) {
	if (!env.CATALOG) return null
	const object = await env.CATALOG.get('active.json')
	if (!object) throw new Error('No catalog release is active.')
	return activeRelease.parse(await object.json())
}

const plan = z.object({
	swaps: z.record(z.string(), z.number().int().nonnegative()),
	cost: z.number().positive(),
	stats: z.record(z.string(), z.number())
})

export const calculation = z.object({
	stats: z.record(z.string(), z.number()),
	skill: z.string(),
	weaponSet: z.number(),
	version,
	assumptions: z.array(z.string()),
	unsupported: z.array(z.string()),
	// Calculator bundles built before this field return no options.
	options: z.record(z.string(), z.union([z.boolean(), z.number(), z.string()])).optional(),
	upgrades: z
		.object({
			tested: z.number(),
			skipped: z.number(),
			singles: z.array(plan),
			plans: z.array(plan)
		})
		.optional()
})

export type Job = BrowserJob & { treeVersion?: string }

export function treeId(version: string) {
	const parts = version.split(/[._]/)
	while (parts.length > 1 && parts.at(-1) === '0') parts.pop()
	return parts.join('.')
}

export type Calculation = z.infer<typeof calculation>
export type Calculator = (jobs: Job[]) => Promise<Calculation[]>
export const limitation =
	'Remote PoB recalculation is unavailable. Open /combat for the browser calculator. Saved comparisons and formulas remain available.'
export const remoteCalculator: Calculator = async () => {
	throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: limitation })
}
