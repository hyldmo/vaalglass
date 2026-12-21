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
export function matchesEngine(release: z.infer<typeof activeRelease>) {
	return (
		release.engine === pin.commit &&
		(release.engineGame ?? release.game) === pin.game &&
		treeId(release.tree) === treeId(pin.tree)
	)
}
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

const setResult = z.object({
	weaponSet: z.number(),
	skill: z.string().optional(),
	stats: z.record(z.string(), z.number()).optional(),
	error: z.string().optional()
})
const source = z.object({
	source: z.string(),
	kind: z.enum(['base', 'passive', 'travel', 'item', 'other']),
	value: z.number(),
	name: z.string().optional(),
	node: z.string().optional(),
	slot: z.string().optional(),
	weaponSet: z.number().optional(),
	runes: z.number().optional(),
	type: z.enum(['INC', 'MORE']).optional()
})
const setSources = z.object({
	weaponSet: z.number(),
	skill: z.string().optional(),
	error: z.string().optional(),
	attributes: z
		.array(
			z.object({
				attribute: z.enum(['Str', 'Dex', 'Int']),
				have: z.number(),
				required: z.number(),
				multiplier: z.number(),
				sources: z.array(source),
				requirements: z.array(
					z.object({
						kind: z.enum(['Item', 'Gem', 'Support Gems']),
						base: z.number(),
						multiplier: z.number(),
						value: z.number(),
						binding: z.boolean(),
						name: z.string().optional(),
						slot: z.string().optional(),
						weaponSet: z.number().optional()
					})
				)
			})
		)
		.optional(),
	requirementMultipliers: z
		.object({ item: z.number(), weapon: z.number(), gem: z.number(), sources: z.array(source) })
		.optional(),
	resistances: z
		.array(
			z.object({
				resistance: z.enum(['Fire', 'Cold', 'Lightning', 'Chaos']),
				value: z.number().optional(),
				total: z.number().optional(),
				missing: z.number().optional(),
				sources: z.array(source)
			})
		)
		.optional()
})

export const calculation = z.object({
	gems: z
		.array(
			z.object({
				group: z.number().int().positive(),
				index: z.number().int().positive(),
				name: z.string(),
				recognized: z.boolean(),
				effects: z.array(z.string())
			})
		)
		.optional(),
	trade: z
		.object({
			category: z.string().regex(/^[\w.]+$/),
			minimum: z.number(),
			weights: z
				.array(z.object({ id: z.string().regex(/^[\w.]+$/), weight: z.number(), label: z.string().optional() }))
				.min(1),
			// Calculator bundles built before named stats and includeCorrupted return no stats.
			stats: z
				.array(z.object({ id: z.string().regex(/^[\w.]+$/), label: z.string(), type: z.string() }))
				.optional()
		})
		.optional(),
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
		.optional(),
	// Calculator bundles built before these fields return neither.
	trials: z
		.object({
			baseline: z.array(setResult),
			items: z.array(
				z.object({
					sets: z.array(setResult).optional(),
					verified: z.boolean(),
					unsupported: z.array(z.string()),
					error: z.string().optional()
				})
			)
		})
		.optional(),
	sources: z
		.object({
			sets: z.array(setSources),
			note: z.string().optional(),
			suggestion: z
				.object({
					changes: z.array(z.object({ node: z.string(), from: z.string(), to: z.string() })),
					sets: z.array(
						z.object({
							weaponSet: z.number(),
							before: z.record(z.string(), z.number()),
							after: z.record(z.string(), z.number())
						})
					)
				})
				.optional()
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
export class CalculationPending extends Error {}
export const limitation =
	'No calculator connected. Turn on MCP calculator in the Vaalglass Helper tray menu on your PC, or enable the MCP calculator on /helper and keep that tab open, or use /combat independently. Saved comparisons and formulas remain available.'
export const remoteCalculator: Calculator = async () => {
	throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: limitation })
}
