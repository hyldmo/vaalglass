import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { content, edits } from './build'
import { decodeContent } from './build/codec'
import { editBuild, load, normalize } from './build/model'
import { first } from './build/xml'
import { defaults, evaluate, tradeLink } from './companion/price'
import { validateFilter } from './filter'
import { planDocument } from './plan'
import { type appRouter, savedVersion } from './router'
import { searchObservations } from './rules/jewels'
import { applyTheme, themeArguments } from './themes'
import { addTool } from './tools'

type Account = ReturnType<typeof appRouter.createCaller>
const id = z.uuid()
const version = savedVersion.describe('Exact version returned by get or list. Reopen on conflict.')
const name = z.string().trim().min(1)
const revision = z.string().max(100).optional()
const draftInfo =
	'This is the synced Studio working copy. Local pending changes and guest drafts are invisible. Named library saves never replace the draft or refresh an open editor.'
const file = { id, version }
const changes = { id: id.optional(), version: version.optional(), name: name.optional() }

export function registerLibrary(
	mcp: McpServer,
	account: Account,
	access: { write: boolean; studio: boolean },
	resolveFilter: (value: string | { id: string; version: string }) => Promise<string>
) {
	const { savedBuilds: builds, saved: filters, plans, helper } = account
	async function open(input: { id: string; version?: string }) {
		const saved = await builds.get({ id: input.id })
		if (input.version && input.version !== saved.version)
			throw new Error('The saved build changed. Reopen it first.')
		return saved
	}
	const source = z
		.union([
			content,
			z.strictObject({
				content: content.optional(),
				id: id.optional(),
				draft: z.enum(['build', 'baseline']).optional().describe('Synced Studio field. Requires mcp:studio.'),
				version: z.union([version, z.number().int().nonnegative()]).optional(),
				edits: edits.optional()
			})
		])
		.transform(async input => {
			if (typeof input === 'string') return input
			let xml: string
			if (input.content && !input.id && !input.draft && input.version === undefined) {
				xml = await decodeContent(input.content)
			} else if (input.id && typeof input.version === 'string' && !input.content && !input.draft) {
				xml = (await open({ id: input.id, version: input.version })).xml
			} else if (
				access.studio &&
				input.draft &&
				typeof input.version === 'number' &&
				!input.content &&
				!input.id
			) {
				const current = await builds.draft()
				if (current?.version !== input.version)
					throw new Error('Reopen the synced Studio draft before using it.')
				const field = current[input.draft]
				if (!field) throw new Error('This draft field is empty.')
				xml = field
			} else
				throw new Error(
					'Use one source: content, a saved id with its string version, or a permitted draft field with its numeric version.'
				)
			return input.edits?.length ? editBuild(xml, input.edits).xml : xml
		})
		.describe(
			'PoB2 XML, share code, or a saved id and version. For a poe.ninja build, copy the Path of Building code from its page. Optional edits run in order on a copy. Activate a tree, item, skill or config set by ID before comparing.'
		)
	addTool(
		mcp,
		'get_catalog_status',
		'Read the selected catalog revision, its sources, age and active release.',
		{ revision },
		input => account.catalog.freshness(input)
	)
	addTool(
		mcp,
		'inspect_jewel',
		'Inspect a Timeless jewel radius and socket. Search recorded outcomes and identify conflicts. Unseen seeds cannot be predicted.',
		{
			revision,
			jewel: name.optional(),
			socket: name.optional(),
			seed: z.number().int().nonnegative().optional(),
			tribute: name.optional(),
			node: name.optional(),
			text: name.optional()
		},
		async input => {
			const { observations, ...result } = await account.rules.jewel(input)
			return { ...result, ...searchObservations(observations, { ...input, jewel: result.jewel?.name }) }
		}
	)
	addTool(mcp, 'get_mcp_access', 'Check granted permissions, save behavior and connection requirements.', {}, () => ({
		read: true,
		write: access.write,
		studio: access.studio,
		draft: draftInfo,
		permissions:
			'Request mcp:read plus mcp:write for library changes, mcp:studio for the synced draft and helper data, both optional scopes to edit the draft, price a copied rare or disconnect a PC. Reconnect and explicitly approve new permissions.'
	}))
	addTool(mcp, 'list_saved_builds', `List named account builds and their versions. ${draftInfo}`, {}, () =>
		builds.list()
	)
	addTool(
		mcp,
		'get_saved_build',
		'Read an account build and version. Choose parsed for notes and all sets without XML. Preview edits without saving. PoB stats may predate edits.',
		{ id, view: z.enum(['xml', 'parsed']).default('xml'), edits: edits.optional(), version: version.optional() },
		async input => {
			const saved = await open(input)
			const preview = !!input.edits?.length
			if (preview && !input.version) throw new Error('Preview edits against the version you opened.')
			const build = preview ? editBuild(saved.xml, input.edits!) : normalize(load(saved.xml), saved.xml)
			const { xml, ...parsed } = build
			return {
				id: input.id,
				name: saved.name,
				version: saved.version,
				preview,
				...(input.view === 'parsed' ? { build: parsed } : { xml })
			}
		}
	)
	addTool(mcp, 'list_saved_filters', 'List named account loot filters and versions.', {}, () => filters.list())
	addTool(mcp, 'get_saved_filter', 'Read the complete filter text and current version.', { id }, async input => ({
		...input,
		...(await filters.get(input))
	}))
	addTool(mcp, 'list_build_plans', 'List gear plans on the account, with versions and linked builds.', {}, () =>
		plans.list()
	)
	addTool(
		mcp,
		'get_build_plan',
		'Read a gear plan and its version: slots, searches, prices and what was bought.',
		{ id },
		input => plans.get(input)
	)
	if (access.write) {
		addTool(
			mcp,
			'save_build',
			'Save a new named build with name and build. To change an existing file provide id and version with edits, a new name or a complete replacement build. Run validate_build_constraints on the same copy first. Keeps the Studio draft separate. Reopen to verify.',
			{ ...changes, build: source.optional(), edits: edits.optional() },
			async input => {
				if (input.id && !input.build && !input.edits?.length && !input.name)
					throw new Error('Supply edits, a replacement or a new name.')
				const current = input.id ? await open({ id: input.id, version: input.version }) : undefined
				const xml =
					input.build === undefined ? current?.xml : await decodeContent(input.build, { preserveBOM: true })
				if (!(xml && (input.name || current))) throw new Error('Supply a name and a build for a new save.')
				const output = input.edits?.length ? editBuild(xml, input.edits).xml : xml
				if (!first(load(output), 'Build')) throw new Error('Missing PoB Build section. Nothing saved.')
				const label = input.name ?? current!.name
				const saved = await builds.save({ id: input.id, version: input.version, name: label, xml: output })
				return {
					...saved,
					name: label,
					draft_changed: false,
					stats: 'Saved PoB statistics may predate edits. Recalculate on the saved version.'
				}
			},
			'write'
		)
		addTool(
			mcp,
			'save_filter',
			'Save a new filter with name and text or filter_source. Replace, theme or rename one by id and version. Theme accepts a starter ID or inline object. Invalid syntax is rejected. Connected helpers sync account changes.',
			{
				...changes,
				text: z.string().min(1).optional(),
				filter_source: z.union([themeArguments.shape.filter_source, z.strictObject(file)]).optional(),
				theme: themeArguments.shape.theme.removeDefault().optional(),
				theme_id: themeArguments.shape.theme_id,
				console_safe: themeArguments.shape.console_safe
			},
			async input => {
				const current = input.id ? await filters.get({ id: input.id }) : undefined
				if (current && current.version !== input.version)
					throw new Error('Reopen the latest filter before changing it.')
				if (input.text !== undefined && input.filter_source !== undefined)
					throw new Error('Choose either text or filter_source.')
				if (input.id && !input.name && !input.text && !input.theme && input.filter_source === undefined)
					throw new Error('Supply a name, text or theme.')
				let text =
					input.filter_source !== undefined
						? await resolveFilter(input.filter_source)
						: (input.text ?? current?.text)
				const label = input.name ?? current?.name
				if (!(text && label)) throw new Error('Supply a name and text for a new filter.')
				if (input.theme !== undefined) {
					if (typeof input.theme === 'string' && /^https?:/i.test(input.theme.trim()))
						throw new Error('Use an inline theme or a starter ID when saving.')
					text = (await applyTheme(text, { ...input, filter_source: text, theme: input.theme })).patched_text
				}
				const validation = validateFilter(text, input.console_safe)
				if (
					!validation.valid &&
					(input.filter_source !== undefined || input.text !== undefined || input.theme !== undefined)
				)
					throw new Error('Invalid filter. Run validate_poe2_filter for details. Nothing saved.')
				return {
					...(await filters.save({ id: input.id, version: input.version, name: label, text })),
					name: label,
					validation
				}
			},
			'external'
		)
		addTool(
			mcp,
			'delete_saved_build',
			'Permanently delete one named library build after confirming the exact file with the player. Leaves the draft and local copies alone.',
			file,
			input => builds.remove(input),
			'delete'
		)
		addTool(
			mcp,
			'save_build_plan',
			'Save a gear plan. Name the plan from plan_gear and pass it. To change a plan, pass its id, version and the complete edited plan from get_build_plan. The web app recalculates searches from the plan.',
			{ id: id.optional(), version: version.optional(), plan: planDocument },
			async input => {
				const saved = await plans.save(input)
				return { ...saved, studio_path: `/plan?id=${saved.id}` }
			},
			'write'
		)
		addTool(
			mcp,
			'delete_build_plan',
			'Permanently delete one gear plan after confirming the exact plan with the player.',
			file,
			input => plans.remove(input),
			'delete'
		)
		addTool(
			mcp,
			'delete_saved_filter',
			'Permanently delete one account filter after confirming the exact file with the player. Local copies can remain.',
			file,
			input => filters.remove(input),
			'delete'
		)
	}
	if (access.studio) {
		addTool(
			mcp,
			'get_studio_draft',
			`${draftInfo} Choose metadata for the version and available fields only.`,
			{ view: z.enum(['xml', 'metadata']).default('xml') },
			async ({ view }) => {
				const draft = await builds.draft()
				return {
					description: draftInfo,
					draft:
						draft && view === 'metadata'
							? { ...draft, build: !!draft.build, baseline: !!draft.baseline }
							: draft
				}
			}
		)
		addTool(
			mcp,
			'get_synced_game_state',
			'Latest helper report including characters, map runs and settings. Check updated_at for freshness.',
			{},
			async () => ({ report: await helper.game() })
		)
		addTool(mcp, 'list_helper_sessions', 'List paired PCs on this account and their last activity.', {}, () =>
			helper.sessions()
		)
		addTool(
			mcp,
			'get_price_check',
			'Inspect the latest F7 check and comparable listings. Optional bounds filter those listings locally and generate a trade link.',
			{
				filters: z
					.record(
						z.string(),
						z.object({ on: z.boolean(), min: z.number().optional(), max: z.number().optional() })
					)
					.optional()
			},
			async input => {
				const check = await helper.itemCheck()
				if (!check) return { check: null }
				const filters = input.filters ?? defaults(check)
				const { stats, ...result } = evaluate(check, filters)
				return {
					check,
					filters,
					stats: stats.map(({ key, label, unit }) => ({ key, label, unit })),
					...result,
					trade: result.invalid ? null : tradeLink(check, filters)
				}
			}
		)
		if (access.write) {
			addTool(
				mcp,
				'save_studio_draft',
				'Update the synced working copy only. Pass its current version as base or null if absent. Omitted fields are preserved. Null explicitly clears a field. Reload Studio to see changes.',
				{
					base: z.number().int().nonnegative().nullable(),
					build: source.nullish(),
					baseline: source.nullish(),
					revision: revision.nullable()
				},
				async input => {
					const current = await builds.draft()
					if ((current?.version ?? null) !== input.base)
						throw new Error('The Studio draft changed. Reopen before editing.')
					async function copy(value: string | null | undefined, original?: string) {
						if (value === undefined) return original
						if (value === null) return undefined
						const xml = await decodeContent(value)
						if (!first(load(xml), 'Build')) throw new Error('Missing PoB Build section.')
						return xml
					}
					return builds.saveDraft({
						base: input.base,
						build: await copy(input.build, current?.build),
						baseline: await copy(input.baseline, current?.baseline),
						revision: input.revision === undefined ? current?.revision : (input.revision ?? undefined),
						dirty: input.build === undefined ? current?.dirty : !!input.build,
						updatedAt: Date.now()
					})
				},
				'write'
			)
			addTool(
				mcp,
				'check_rare_item',
				'Only with player confirmation. Sends the copied rare item to StashSage if configured and updates the latest account price check.',
				{ text: z.string().min(1).max(10000), confirm_send: z.literal(true) },
				({ text }) => helper.checkItem({ text }),
				'external'
			)
			addTool(
				mcp,
				'disconnect_helper',
				'Revoke one paired helper session after confirming the PC with the player.',
				{ id: z.string().min(1) },
				input => helper.disconnect(input),
				'delete'
			)
		}
	}
	return source
}
