import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { Bindings } from './auth'
import { parseBuild } from './build'
import { loadCatalog } from './catalog'
import bundled from './discovery.json'
import { type activeRelease, getRelease, limitation, matchesEngine, upstream } from './engine'
import { addTool } from './tools'
import { publicProcedure, t } from './trpc'

const discoverySchema = z.object({
	checked: z.iso.datetime(),
	game: z.string(),
	live: z.string(),
	tree: z.string(),
	pob: z.string(),
	engine: z.string().regex(/^[a-f0-9]{40}$/),
	exporter: z.string()
})

async function discovery(env: Bindings) {
	const record = await env.CATALOG?.get('discovery.json')
	return discoverySchema.parse(record ? await record.json() : bundled)
}

async function coverage(env: Bindings, release: z.infer<typeof activeRelease> | null) {
	if (env.CATALOG) {
		if (!release) return null
		const [{ results }, asset] = await Promise.all([
			env.DB.prepare('SELECT kind, COUNT(*) AS total FROM catalog_index WHERE revision = ? GROUP BY kind')
				.bind(release.revision)
				.all<{ kind: string; total: number }>(),
			env.CATALOG.head(`releases/${release.revision}/catalog.json`)
		])
		if (!(asset && results.length)) return null
		return { snapshot: release, counts: Object.fromEntries(results.map(({ kind, total }) => [kind, total])) }
	}
	const { snapshot, entries } = await loadCatalog(env)
	const counts: Record<string, number> = {}
	for (const entry of entries) counts[entry.kind] = (counts[entry.kind] ?? 0) + 1
	return { snapshot, counts }
}

async function status(env: Bindings) {
	const [release, observed] = await Promise.all([
		getRelease(env).catch(() => null),
		discovery(env).catch(() => discoverySchema.parse(bundled))
	])
	const catalog = await coverage(env, release).catch(() => null)
	const snapshot = catalog?.snapshot
	const engineCommit = release?.engine ?? upstream
	const browser = release?.wasm ? 'published' : 'awaiting a reviewed bundle'
	return {
		filters: 'available',
		browser,
		engineCommit,
		release,
		observed,
		catalog: !snapshot ? 'unavailable' : release ? 'published' : 'fixtures',
		counts: catalog?.counts ?? {},
		snapshot: snapshot ? { revision: snapshot.revision, game: snapshot.game, tree: snapshot.tree } : null,
		updates: {
			engine: engineCommit !== observed.engine,
			tree: snapshot && release ? snapshot.tree !== observed.tree : null,
			game: snapshot && release ? snapshot.game !== observed.live : null,
			exportPending: observed.live !== observed.game
		}
	}
}

const reportInput = z.object({
	area: z.enum(['filters', 'catalog', 'build', 'calculation', 'market', 'game', 'other']),
	symptom: z.enum(['wrong result', 'missing data', 'unavailable', 'invalid output', 'other'])
})
async function report(env: Bindings, input: z.infer<typeof reportInput>) {
	const { engineCommit, snapshot } = await status(env)
	const title = `${input.area} · ${input.symptom}`
	const body = [
		title,
		`PoB2 ${engineCommit}`,
		`Catalog ${snapshot?.revision ?? 'unavailable'}`,
		'',
		'Steps to reproduce (omit private data)',
		'1. '
	].join('\n')
	return { title, body, submitted: false }
}

export const router = t.router({
	health: publicProcedure.query(({ ctx }) => status(ctx.env)),
	draft: publicProcedure.input(reportInput).mutation(({ ctx, input }) => report(ctx.env, input))
})

export function register(
	mcp: McpServer,
	env: Bindings,
	source: z.ZodType<string>,
	connected: () => Promise<'studio' | 'helper' | null>
) {
	addTool(mcp, 'health_check', 'Check Vaalglass services and catalog coverage.', {}, () => status(env))
	addTool(mcp, 'pob_status', 'Check remote, browser and desktop helper calculation availability.', {}, async () => {
		const { engineCommit, release, browser } = await status(env)
		const calculator = await connected()
		const mismatch = env.CATALOG && !(release?.wasm && matchesEngine(release))
		const limitations = []
		if (!calculator) limitations.push(limitation)
		if (mismatch) limitations.push('A reviewed browser release matching the pinned calculator is required.')
		if (calculator)
			limitations.push(
				`Results are client-reported by ${calculator === 'helper' ? 'the Vaalglass Helper on your PC' : 'your signed-in Studio tab'}. Check the returned release, skipped checks and unsupported mechanics.`
			)
		return {
			engine: calculator && !mismatch ? calculator : 'unavailable',
			connected: !!calculator,
			engineCommit,
			expected_engine: upstream,
			release,
			browser,
			limitations
		}
	})
	addTool(
		mcp,
		'check_tree_freshness',
		'Compare the active tree against the last scheduled release check.',
		{},
		async () => {
			const { observed, snapshot, updates } = await status(env)
			return {
				active: snapshot?.tree ?? null,
				latest: observed.tree,
				checked: observed.checked,
				updateAvailable: updates.tree
			}
		}
	)
	addTool(
		mcp,
		'check_for_updates',
		'Compare pinned versions with the last offline check. Read-only.',
		{},
		async () => {
			const { updates, observed, release } = await status(env)
			return { updates, observed, release }
		}
	)
	addTool(
		mcp,
		'report_error',
		'Prepare a redacted issue draft for review. Does not send anything.',
		reportInput.shape,
		input => report(env, input)
	)
	const content = { content: source }
	addTool(mcp, 'pob_get_build', 'Read the submitted build without retaining it.', content, async ({ content }) => {
		const { className, level, ascendancy, skills, items, stats } = await parseBuild(content)
		return { className, level, ascendancy, skills, items, savedStats: stats }
	})
	addTool(
		mcp,
		'pob_get_passive_tree',
		'Read allocated nodes from the submitted PoB build.',
		content,
		async ({ content }) => {
			const { treeVersion, nodes, active, treeSets } = await parseBuild(content)
			return { treeVersion, nodes, active: active.tree, treeSets }
		}
	)
	addTool(
		mcp,
		'pob_load_build',
		'Load a submitted build for this request only. Pass its content on subsequent calls.',
		content,
		async ({ content }) => parseBuild(content)
	)
}
