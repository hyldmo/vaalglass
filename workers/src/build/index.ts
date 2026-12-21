import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import pin from '../../../engine/upstream.json' with { type: 'json' }
import type { Bindings } from '../auth'
import { loadCatalog, revisionSchema } from '../catalog/catalog'
import { addTool } from '../tools'
import { publicProcedure, t } from '../trpc'
import { decodeContent, MAX_CONTENT_CHARS } from './codec'
import { buildEdit, copySetFrom, editBuild, exportText, load, newBuild, normalize, parseBuild } from './model'
import { exportNative, type NativeIds, type NativeOptions, parseNative } from './native'
import { BuildError } from './xml'

export type {
	BuildEdit,
	ConfigValue,
	Gem,
	Item,
	ItemSet,
	Kind,
	NormalizedBuild,
	SkillGroup,
	SkillSet,
	TreeSet
} from './model'
export { buildEdit, CLASSES, copySetFrom, editBuild, newBuild, parseBuild, treeClass } from './model'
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

export const content = z.string().min(1).max(MAX_CONTENT_CHARS)
export const edits = z.array(buildEdit).max(100)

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

export function register(mcp: McpServer, env: Bindings, source: z.ZodType<string> = content) {
	addTool(
		mcp,
		'import_build_planner',
		'Convert an in-game .build JSON file to PoB2. Check import warnings before saving.',
		{ content, revision: revisionSchema.optional() },
		async input => parseNative(input.content, await nativeIds(env, input.revision))
	)
	addTool(
		mcp,
		'import_pob',
		'Read a Path of Building 2 share code or build XML. Returns class, level, passive tree, skills, equipment, configuration, saved stats and every alternate set. Saved stats come from the file, not a fresh calculation. Pass the returned xml to export_pob or the calculation tools.',
		{ content: source },
		({ content }) => parseBuild(content)
	)
	addTool(
		mcp,
		'export_pob',
		'Edit a copy and export a share code, XML or native Build Planner file. Never saves to the account. Saved stats can predate edits. Native exports list omissions.',
		{
			content: source,
			format: exportFormat.default('code'),
			revision: revisionSchema.optional(),
			edits: edits.default([]).describe('Edits to apply in order before export. Set ids come from import_pob.')
		},
		async ({ content, format, edits, revision }) => {
			const xml = await decodeContent(content)
			return exportBuild(edits.length ? editBuild(xml, edits).xml : xml, format, {}, env, revision)
		}
	)
	addTool(
		mcp,
		'copy_build_set',
		'Copy a tree, skill, item or config set from another build into a copy of this build as a new set. Item sets bring their items and tree sets their socketed jewels. Active sets stay. Returns the build, the copied set and warnings.',
		{
			build: source,
			from: source.describe('The build to copy from. Same forms as build.'),
			kind: z.enum(['tree', 'skills', 'items', 'config']),
			id: z
				.string()
				.regex(/^\d{1,4}$/)
				.describe('Set id in the other build, from import_pob.'),
			title: z.string().max(100).optional().describe('Title of the new set. Defaults to the copied title.')
		},
		async input => {
			const [xml, from] = await Promise.all([decodeContent(input.build), decodeContent(input.from)])
			return copySetFrom(xml, from, input.kind, input.id, input.title)
		}
	)
	addTool(
		mcp,
		'new_build',
		'Create an empty PoB2 build for a class, ascendancy and level, with one empty tree, skill, item and config set. Pass its xml to export_pob edits, copy_build_set or save_build.',
		{
			class_name: z.string().trim().min(1).max(40),
			ascendancy: z.string().trim().min(1).max(40).optional().describe('Ascendancy name. Omit for none.'),
			level: z.number().int().min(1).max(100).default(1),
			tree_version: z
				.string()
				.regex(/^\d+[._]\d+$/)
				.default(pin.tree)
				.describe("Passive tree version. Defaults to the calculator's tree.")
		},
		input =>
			newBuild({
				className: input.class_name,
				ascendancy: input.ascendancy,
				level: input.level,
				treeVersion: input.tree_version
			})
	)
}
