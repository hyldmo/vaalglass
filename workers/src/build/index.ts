import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import type { Bindings } from '../auth'
import { loadCatalog, revisionSchema } from '../catalog/catalog'
import { addTool } from '../tools'
import { publicProcedure, t } from '../trpc'
import { decodeContent, MAX_CONTENT_CHARS } from './codec'
import { buildEdit, editBuild, exportText, load, normalize, parseBuild } from './model'
import { exportNative, type NativeIds, type NativeOptions } from './native'
import { BuildError } from './xml'

export type {
	BuildEdit,
	ConfigValue,
	Gem,
	Item,
	ItemSet,
	NormalizedBuild,
	SkillGroup,
	SkillSet,
	TreeSet
} from './model'
export { buildEdit, editBuild, parseBuild } from './model'
export type { NativeBuild, NativeIds, NativeOptions } from './native'
export { toNative } from './native'
export { SLOTS } from './slots'
export { BuildError } from './xml'

export const exportFormat = z.enum(['code', 'xml', 'native'])

export async function exportBuild(
	xml: string,
	format: z.infer<typeof exportFormat>,
	options: NativeOptions = {},
	env?: Bindings,
	revision?: string
) {
	if (format !== 'native') return exportText(xml, format)
	const build = normalize(load(xml), xml)

	const ids = env ? await nativeIds(env, revision) : null
	return exportNative(build, options, ids, !!env)
}

export async function nativeIds(env: Bindings, revision?: string) {
	const catalog = await loadCatalog(env, revision).catch(() => null)
	if (!catalog) return null
	const passiveIds: Record<string, string> = Object.create(null)
	const gemNames: Record<string, string> = Object.create(null)
	const ascendancies: Record<string, string> = Object.create(null)
	const gemIds = new Map<string, string>()
	for (const { id, kind, name, fields } of catalog.entries) {
		if (kind === 'spell' || kind === 'support') {
			for (const ref of [name, fields.gameId, fields.skillId]) {
				if (typeof ref === 'string') gemIds.set(ref, id)
			}
			for (const ref of [id, fields.gameId]) if (typeof ref === 'string') gemNames[ref] ??= name
		} else if (['notable', 'node', 'keystone'].includes(kind) && typeof fields.gameId === 'string') {
			passiveIds[id] = fields.gameId
			// Ascendancy passive IDs start with the ascendancy's internal ID, as in AscendancyWarrior1Notable4.
			const internal = /^Ascendancy([A-Z][a-z]+\d+[a-z]?)(?=[A-Z])/.exec(fields.gameId)?.[1]
			if (internal && typeof fields.ascendancy === 'string') ascendancies[internal] ??= fields.ascendancy
		}
	}

	return { tree: catalog.snapshot.tree, passiveIds, gemIds: [...gemIds], gemNames, ascendancies } satisfies NativeIds
}

const content = z.string().min(1).max(MAX_CONTENT_CHARS)
const edits = z.array(buildEdit).max(100)

async function guard<T>(run: () => T | Promise<T>) {
	try {
		return await run()
	} catch (cause) {
		// Build errors carry messages written for players. Anything else stays an internal error.
		if (cause instanceof BuildError)
			// biome-ignore lint/style/useErrorCause: TRPCError accepts its cause in the first argument.
			throw new TRPCError({ code: 'BAD_REQUEST', message: cause.message, cause })
		throw cause
	}
}

export const router = t.router({
	ids: publicProcedure
		.input(z.object({ revision: revisionSchema.optional() }))
		.query(({ ctx, input }) => nativeIds(ctx.env, input.revision)),
	import: publicProcedure
		.input(z.object({ content }))
		.mutation(({ input }) => guard(() => parseBuild(input.content))),
	edit: publicProcedure
		.input(z.object({ xml: content, edits }))
		.mutation(({ input }) => guard(() => editBuild(input.xml, input.edits))),
	export: publicProcedure
		.input(
			z.object({
				xml: content,
				format: exportFormat,
				revision: revisionSchema.optional(),
				name: z.string().max(100).optional()
			})
		)
		.mutation(({ ctx, input }) =>
			guard(() => exportBuild(input.xml, input.format, { name: input.name }, ctx.env, input.revision))
		)
})

export function register(mcp: McpServer, env: Bindings) {
	addTool(
		mcp,
		'import_pob',
		'Read a Path of Building 2 share code or build XML. Returns class, level, passive tree, skills, equipment, configuration, saved stats and every alternate set. Saved stats come from the file, not a fresh calculation. Pass the returned xml to export_pob or the calculation tools.',
		{ content: content.describe('Path of Building 2 share code or build XML.') },
		({ content }) => parseBuild(content)
	)
	addTool(
		mcp,
		'export_pob',
		'Apply optional edits to a Path of Building 2 build, then export it as a share code, XML or a native Path of Exile 2 Build Planner (.build) file. Native exports list every omission, such as meta gems and passives without game IDs.',
		{
			content: content.describe('Path of Building 2 share code or build XML.'),
			format: exportFormat.default('code'),
			revision: revisionSchema.optional(),
			edits: edits.default([]).describe('Edits to apply in order before export. Set ids come from import_pob.')
		},
		async ({ content, format, edits, revision }) => {
			const xml = await decodeContent(content)
			return exportBuild(edits.length ? editBuild(xml, edits).xml : xml, format, {}, env, revision)
		}
	)
}
