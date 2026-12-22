// biome-ignore-all lint/suspicious/noMisplacedAssertion: Test helpers assert the HTTP responses they receive.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { deflateSync } from 'node:zlib'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { convertV4MiniflareOptions, Miniflare } from 'miniflare'
import { afterAll, beforeAll, test } from 'vitest'
import { unstable_getMiniflareWorkerOptions } from 'wrangler'
import { serveCalculator } from '../../helper/calculator'
import { type Check, card } from '../src/companion/price'
import { upstream } from '../src/engine'
import { ringPrediction, ringText } from './stashsage'

const openIdNamespace = 'http://specs.openid.net/auth/2.0'
const steamPlayers = new Map([
	['76561198000000001', 'Player 1'],
	['76561198000000002', 'Player 2']
])
const releases = 'https://github.com/hyldmo/vaalglass/releases'
let helperManifest: unknown
let scratch: string
let worker: Miniflare
let url: URL
let mcpAccount: { token: string; cookie: string }
const client = new Client({ name: 'worker-contract', version: '1.0.0' })
// Node runs wrangler itself, because Windows cannot spawn the yarn.cmd shim without a shell.
const wrangler = (...args: string[]) =>
	execFileSync(process.execPath, [
		join(dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin/wrangler.js'),
		...args
	])

beforeAll(async () => {
	scratch = await mkdtemp(join(tmpdir(), 'vaalglass-test-'))
	const persist = join(scratch, 'state')
	const bundle = join(scratch, 'bundle')
	wrangler('d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', persist)
	wrangler('deploy', '--dry-run', '--outdir', bundle)
	const { workerOptions } = unstable_getMiniflareWorkerOptions('wrangler.jsonc')
	worker = new Miniflare(
		convertV4MiniflareOptions({
			...workerOptions,
			modulesRules: undefined,
			modules: true,
			modulesRoot: bundle,
			scriptPath: join(bundle, 'worker.js'),
			resourcePersistencePath: join(persist, 'v3'),
			bindings: {
				STEAM_API_KEY: 'steam-test-key',
				STASHSAGE_API_KEY: 'stashsage-test-key',
				BETTER_AUTH_SECRET: randomBytes(32).toString('hex')
			},
			outboundService: mockOutbound
		})
	)
	url = await worker.ready
	mcpAccount = await connectMcp({ username: 'McpOwner' }, '198.51.100.4')
	await client.connect(mcpTransport(mcpAccount.token))
}, 60_000)

afterAll(async () => {
	try {
		await client.close()
	} finally {
		try {
			await worker?.dispose()
		} finally {
			if (scratch) await rm(scratch, { recursive: true, force: true })
		}
	}
})

test('exposes the tools, resources and prompts only after MCP sign-in', async () => {
	const [{ tools }, { resources }, { prompts }] = await Promise.all([
		client.listTools(),
		client.listResources(),
		client.listPrompts()
	])
	const names = tools.map(({ name }) => name).sort()
	assert.deepEqual(
		names,
		[
			'get_mcp_access',
			'get_catalog_entry',
			'get_catalog_status',
			'search_catalog',
			'inspect_jewel',
			'read_runeshape_rewards',
			'import_build_planner',
			'copy_build_set',
			'fit_passive_tree',
			'new_build',
			'set_tree_class',
			'list_market_leagues',
			'get_shared_quotes',
			'generate_weighted_trade_search',
			'try_item',
			'get_build_stat_sources',
			'find_upgrades',
			'rank_passive_paths',
			'validate_poe2_filter',
			'get_exchange_hour',
			'get_market_prices',
			'get_price_history',
			'get_saved_build',
			'get_saved_filter',
			'list_saved_builds',
			'list_saved_filters',
			'list_build_plans',
			'get_build_plan',
			'estimate_build_value',
			'compare_upgrade_value',
			'analyze_passive_tree',
			'apply_theme_to_filter',
			'calculate_character_dps',
			'check_for_updates',
			'check_tree_freshness',
			'compare_builds',
			'diff_filters',
			'explain_mechanic',
			'export_pob',
			'fetch_neversink_filter',
			'find_stat_sources',
			'generate_custom_rule_block',
			'get_available_mods',
			'get_formula',
			'get_game_config',
			'get_live_game_state',
			'get_mod_tiers',
			'health_check',
			'import_pob',
			'inspect_base_item',
			'inspect_filter_taxonomy',
			'inspect_keystone',
			'inspect_mod',
			'inspect_passive_node',
			'inspect_spell_gem',
			'inspect_support_gem',
			'inspect_unique',
			'list_all_base_items',
			'list_all_keystones',
			'list_all_mods',
			'list_all_notables',
			'list_all_spells',
			'list_all_supports',
			'list_all_uniques',
			'list_neversink_filters',
			'plan_gear',
			'plan_mapping',
			'pob_get_build',
			'pob_get_calcs',
			'pob_get_passive_tree',
			'pob_load_build',
			'pob_status',
			'reconcile_defensive_stats',
			'report_error',
			'search_items',
			'search_mods_by_stat',
			'validate_build_constraints',
			'validate_item_mods',
			'validate_support_combination'
		].sort()
	)
	for (const name of ['pob_install_addon', 'clear_cache', 'setup_trade_auth', 'search_trade_items'])
		assert.ok(!names.includes(name), name)
	assert.deepEqual(resources.map(({ uri }) => uri).sort(), [
		'poe2://game-data/items',
		'poe2://game-data/passives',
		'poe2://game-data/skills',
		'poe2://schema/theme',
		'poe2://syntax/keywords',
		'poe2://themes/starters'
	])
	assert.deepEqual(prompts.map(({ name }) => name).sort(), [
		'analyze_build',
		'audit-my-filter',
		'build-custom-theme',
		'optimize_for_goal'
	])
	const { messages } = await client.getPrompt({
		name: 'audit-my-filter',
		arguments: {
			filter_source: 'neversink:4-VERY-STRICT',
			console_safe: 'true'
		}
	})
	assert.match(JSON.stringify(messages), /console_safe=true/)
	const schema = await client.readResource({ uri: 'poe2://schema/theme' })
	assert.match(JSON.stringify(schema.contents), /PoE2FilterThemeBundle/)
	for (const headers of [{}, { Cookie: mcpAccount.cookie }, { Authorization: 'Bearer invalid' }]) {
		const response = await fetch(new URL('/mcp', url), { headers })
		assert.equal(response.status, 401)
		assert.match(response.headers.get('WWW-Authenticate') ?? '', /oauth-protected-resource\/mcp/)
	}
	assert.equal(
		(
			await fetch(new URL('/mcp', url), {
				headers: { Origin: 'https://unrelated.example' }
			})
		).status,
		403
	)
})

test('offers game resources and build prompts while keeping private and privileged data out of diagnostics', async () => {
	for (const uri of ['poe2://game-data/items', 'poe2://game-data/passives', 'poe2://game-data/skills']) {
		const { contents } = await client.readResource({ uri })
		assert.ok(contents.length)
	}
	for (const name of ['analyze_build', 'optimize_for_goal']) {
		const { messages } = await client.getPrompt({
			name,
			arguments: name === 'analyze_build' ? {} : { goal: 'survive' }
		})
		assert.match(JSON.stringify(messages), /import_pob/)
	}
	const health = await client.callTool({ name: 'health_check', arguments: {} })
	assert.equal(health.structuredContent?.catalog, 'fixtures')
	const draft = await client.callTool({
		name: 'report_error',
		arguments: { area: 'build', symptom: 'missing data', xml: 'sensitive-build-marker' }
	})
	assert.equal(draft.structuredContent?.submitted, false)
	assert.doesNotMatch(JSON.stringify(draft), /sensitive-build-marker/)
	const response = await fetch(new URL('/mcp', url), {
		method: 'POST',
		headers: {
			Accept: 'application/json, text/event-stream',
			'Content-Type': 'application/json',
			Authorization: `Bearer ${mcpAccount.token}`
		},
		body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
	})
	assert.equal(response.headers.get('Cache-Control'), 'no-store')
})

test('MCP reads saved builds and filters only from the consenting account', async () => {
	const otherAccount = await connectMcp({ steamId: '76561198000000002' }, '198.51.100.5')
	const other = new Client({ name: 'other-account', version: '1.0.0' })
	await other.connect(mcpTransport(otherAccount.token))
	try {
		const xml = await readFile(new URL('../../engine/fixtures/three-sets.xml', import.meta.url), 'utf8')
		const text = 'Show\n  BaseType == "Divine Orb"\n'
		for (const library of [
			{ procedure: 'savedBuilds.save', kind: 'build', content: { xml } },
			{ procedure: 'saved.save', kind: 'filter', content: { text } }
		]) {
			const name = `Private ${library.kind}`
			const saved = await api(library.procedure, 'POST', { name, ...library.content }, mcpAccount.cookie)
			assert.equal(saved.response.status, 200, JSON.stringify(saved.json))
			const { id, version } = saved.json.result.data
			const list = `list_saved_${library.kind}s`
			const get = `get_saved_${library.kind}`
			assert.deepEqual((await client.callTool({ name: list })).structuredContent, {
				items: [{ id, name, version }]
			})
			assert.deepEqual((await client.callTool({ name: get, arguments: { id } })).structuredContent, {
				name,
				id,
				version,
				...(library.kind === 'build' && { preview: false }),
				...library.content
			})
			assert.deepEqual((await other.callTool({ name: list })).structuredContent, { items: [] })
			assert.equal((await other.callTool({ name: get, arguments: { id } })).isError, true)
		}
	} finally {
		await other.close()
	}
})

test('explicit MCP consent gates versioned library writes, draft access and cross-account updates', async () => {
	const scopes = 'mcp:read mcp:write mcp:studio offline_access'
	const writer = await connectMcp({ username: 'LibraryWriter' }, '198.51.100.11', scopes)
	const restricted = await connectMcp(
		{ username: 'LibraryReader' },
		'198.51.100.12',
		scopes,
		'mcp:read offline_access'
	)
	const edit = new Client({ name: 'editor', version: '1' })
	const reader = new Client({ name: 'reader', version: '1' })
	await edit.connect(mcpTransport(writer.token))
	await reader.connect(mcpTransport(restricted.token))
	try {
		const call = async (name: string, args: Record<string, unknown> = {}) => {
			const r = await edit.callTool({ name, arguments: args })
			assert.ok(!r.isError, JSON.stringify(r.content))
			return r.structuredContent as Record<string, unknown>
		}
		assert.equal((await call('get_mcp_access')).write, true)
		assert.equal((await reader.callTool({ name: 'get_mcp_access' })).structuredContent?.write, false)
		for (const name of [
			'save_build',
			'save_build_plan',
			'delete_build_plan',
			'get_studio_draft',
			'save_filter',
			'delete_saved_build'
		]) {
			assert.ok(!(await reader.listTools()).tools.some(tool => tool.name === name))
		}
		const xml =
			'<PathOfBuilding2><Build level="68"/><Tree activeSpec="1"><Spec nodes="1,2,3" treeVersion="1_0"><WeaponSet1 nodes="1"/><WeaponSet2 nodes="2"/><Overrides><AttributeOverride dexNodes="" intNodes="3" strNodes=""/></Overrides></Spec></Tree><Items><ItemSet id="1" weaponSet="3"/><ItemSet id="2"/></Items><Notes>old</Notes><Custom keep="yes"/></PathOfBuilding2>'
		const { id, version } = await call('save_build', { name: 'First', build: xml })
		const edits = [
			{ op: 'copySet', kind: 'tree', id: '1' },
			{ op: 'attribute', id: '2', node: '3', attribute: 'dexterity' },
			{ op: 'variant', id: '2', node: '1', effect: '42' },
			{ op: 'notes', text: 'a & b' }
		]
		const args = { id, version, edits }
		assert.equal((await reader.callTool({ name: 'save_build', arguments: args })).isError, true)
		assert.equal((await call('get_saved_build', args)).preview, true)
		assert.equal((await call('get_saved_build', { id })).xml, xml)
		const next = await call('save_build', args)
		assert.notEqual(version, next.version)
		assert.equal((await edit.callTool({ name: 'save_build', arguments: args })).isError, true)
		assert.equal((await edit.callTool({ name: 'delete_saved_build', arguments: { id, version } })).isError, true)
		const opened = await call('import_pob', { content: { id, version: next.version } })
		assert.equal(opened.notes, 'a & b')
		assert.match(String(opened.xml), /Custom keep="yes"/)
		assert.match(String(opened.xml), /weaponSet="3"/)
		assert.equal((opened.itemSets as unknown[]).length, 2)
		assert.deepEqual(
			(opened.treeSets as { overrides: unknown }[]).map(t => t.overrides),
			[
				{ strength: [], intelligence: ['3'], dexterity: [], variants: {} },
				{ strength: [], intelligence: [], dexterity: ['3'], variants: { 1: '42' } }
			]
		)
		assert.equal((await call('get_studio_draft')).draft, null)
		const draft = await call('save_studio_draft', {
			base: null,
			build: { id, version: next.version },
			baseline: xml
		})
		assert.equal(
			(await edit.callTool({ name: 'save_studio_draft', arguments: { base: null, build: null } })).isError,
			true
		)
		await call('save_studio_draft', { base: draft.version, revision: 'r1' })
		const source = { draft: 'build', version: draft.version }
		assert.equal((await edit.callTool({ name: 'import_pob', arguments: { content: source } })).isError, true)
		const metadata = await call('get_studio_draft', { view: 'metadata' })
		const updated = { ...source, version: (metadata.draft as { version: number }).version }
		assert.equal((await call('import_pob', { content: updated })).notes, 'a & b')
		assert.equal((await reader.callTool({ name: 'import_pob', arguments: { content: updated } })).isError, true)
		assert.equal(((await call('get_studio_draft')).draft as { baseline: string }).baseline, xml)
		const other = await api('savedBuilds.save', 'POST', { name: 'Other', xml }, restricted.cookie)
		assert.equal(
			(await edit.callTool({ name: 'save_build', arguments: { ...other.json.result.data, edits } })).isError,
			true
		)
		const pressed = await Promise.all(
			['first', 'second'].map(text =>
				edit.callTool({
					name: 'save_build',
					arguments: { id, version: next.version, edits: [{ op: 'notes', text }] }
				})
			)
		)
		assert.equal(pressed.filter(response => !response.isError).length, 1)
		const winner = pressed.findIndex(response => !response.isError)
		const reopened = await call('get_saved_build', { id })
		assert.match(String(reopened.xml), winner === 0 ? /<Notes>first<\/Notes>/ : /<Notes>second<\/Notes>/)
		await call('delete_saved_build', { id, version: reopened.version })
		const filter = await call('save_filter', { name: 'New', text: 'Show\n' })
		const reference = { id: filter.id, version: filter.version }
		const copy = await call('save_filter', {
			name: 'Themed copy',
			filter_source: reference,
			theme: 'obsidian_neon'
		})
		assert.equal((await call('get_saved_filter', { id: copy.id })).name, 'Themed copy')
		assert.equal((await call('validate_poe2_filter', { filter_path_or_text: reference })).valid, true)
		assert.equal(
			(await edit.callTool({ name: 'save_filter', arguments: { ...reference, text: 'ThisIsInvalid\n' } }))
				.isError,
			true
		)
		const change = await call('save_filter', { id: filter.id, version: filter.version, text: 'Hide\n' })
		assert.equal(
			(
				await edit.callTool({
					name: 'delete_saved_filter',
					arguments: { id: filter.id, version: filter.version }
				})
			).isError,
			true
		)
		assert.equal((await call('get_saved_filter', { id: filter.id })).text, 'Hide\n')
		await call('delete_saved_filter', { id: change.id, version: change.version })
	} finally {
		await edit.close()
		await reader.close()
	}
}, 30000)

test('a signed-in Studio calculator serves its owner through MCP and enforces weighted trade bounds', async () => {
	const endpoint = new URL('/api/mcp/calculator', url)
	const headers = { Origin: url.origin, Upgrade: 'websocket' }
	assert.equal((await worker.dispatchFetch(endpoint, { headers })).status, 401)
	assert.equal(
		(
			await worker.dispatchFetch(endpoint, {
				headers: { ...headers, Cookie: mcpAccount.cookie, Origin: 'https://other.invalid' }
			})
		).status,
		403
	)
	const connection = await worker.dispatchFetch(endpoint, { headers: { ...headers, Cookie: mcpAccount.cookie } })
	assert.equal(connection.status, 101)
	const socket = connection.webSocket!
	socket.accept()
	socket.addEventListener('message', event => {
		const { id, jobs } = JSON.parse(String(event.data))
		if (jobs.some((job: { weaponSet: number }) => job.weaponSet === 3)) {
			socket.send(JSON.stringify({ id, pending: true }))
			return
		}
		socket.send(
			JSON.stringify({
				id,
				results: jobs.map((job: { weaponSet: number }) => ({
					weaponSet: job.weaponSet,
					skill: 'Test',
					version: { upstream, game: '1.0', revision: 'clean', fixes: [] },
					stats: { Str: 120, ReqStr: 132, LifeCost: 22 },
					unsupported: ['Unsupported effect'],
					assumptions: [],
					trade: {
						category: 'armour.gloves',
						minimum: 10,
						weights: [{ id: 'explicit.stat_9187492', weight: 3 }]
					}
				}))
			})
		)
	})
	try {
		const build = await readFile(new URL('../../engine/fixtures/three-sets.xml', import.meta.url), 'utf8')
		const status = await client.callTool({ name: 'pob_status' })
		assert.equal(status.structuredContent?.engine, 'studio', JSON.stringify(status.content))
		const pending = await client.callTool({ name: 'calculate_character_dps', arguments: { build, weapon_set: 3 } })
		assert.equal(pending.structuredContent?.status, 'pending')
		const validation = await client.callTool({
			name: 'validate_build_constraints',
			arguments: { build, sets: [{ weapon_set: 1 }, { weapon_set: 2 }] }
		})
		assert.match(JSON.stringify(validation.structuredContent), /"margin":-12/)
		assert.match(JSON.stringify(validation.structuredContent), /Unsupported effect/)
		const result = await client.callTool({
			name: 'generate_weighted_trade_search',
			arguments: {
				build,
				league: 'Standard',
				slot: 'Weapon 1',
				budget: 13,
				minimum_bonuses: { dexterity: 14 },
				maximum_requirements: { str: 79 }
			}
		})
		assert.ok(!result.isError, JSON.stringify(result.content))
		const { query } = JSON.parse(new URL(String(result.structuredContent?.url)).searchParams.get('q')!)
		assert.equal(query.status.option, 'available')
		assert.equal(query.stats[0].filters[0].value.weight, 3)
		assert.deepEqual(query.stats[1].filters, [{ id: 'pseudo.pseudo_total_dexterity', value: { min: 14 } }])
		// The build already misses 12 Strength with its current weapon, so protect reports it and does not demand it.
		assert.match(JSON.stringify(result.structuredContent?.protect), /already lacks 12 Strength/)
		assert.equal(query.filters.req_filters.filters.str.max, 79)
		assert.deepEqual(query.filters.trade_filters.filters.price, { max: 13, option: 'exalted' })
	} finally {
		socket.close()
	}
})

test('the desktop helper calculates for its own MCP clients after a Studio tab, until its PC is disconnected', async () => {
	const userAgent = 'VaalglassHelper/1.0.0'
	const owner = mcpAccount.cookie
	const device = (path: string, body: object, headers: Record<string, string> = {}) =>
		fetch(new URL(`/api/auth/device${path}`, url), {
			method: 'POST',
			headers: { 'User-Agent': userAgent, 'Content-Type': 'application/json', ...headers },
			body: JSON.stringify(body)
		})
	const { device_code, user_code } = await (await device('/code', { client_id: 'vaalglass-helper' })).json()
	await fetch(new URL(`/api/auth/device?user_code=${user_code}`, url), { headers: { Cookie: owner } })
	assert.equal((await device('/approve', { userCode: user_code }, { Cookie: owner, Origin: url.origin })).status, 200)
	const grant = {
		grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
		device_code,
		client_id: 'vaalglass-helper'
	}
	const { access_token: token } = await (await device('/token', grant)).json()
	assert.ok(token)

	const endpoint = new URL('/api/mcp/calculator', url)
	const open = (headers: Record<string, string>) =>
		worker.dispatchFetch(endpoint, { headers: { Upgrade: 'websocket', ...headers } })
	// A web page always sends its Origin, so it never reaches the helper path, and another origin is refused.
	assert.equal((await open({ Origin: 'https://other.invalid', Authorization: `Bearer ${token}` })).status, 403)
	assert.equal((await open({ Origin: url.origin, Authorization: `Bearer ${token}` })).status, 401)
	// Without an Origin only a helper session counts: not a browser cookie, and not a browser session token.
	assert.equal((await open({ Cookie: owner })).status, 401)
	const browserToken = /session_token=([^;]+)/.exec(owner)?.[1]
	assert.equal((await open({ Authorization: `Bearer ${browserToken}` })).status, 401)

	const build = await readFile(new URL('../../engine/fixtures/three-sets.xml', import.meta.url), 'utf8')
	const answer = (jobs: { weaponSet?: number }[]) =>
		jobs.map(job => ({
			weaponSet: job.weaponSet ?? 1,
			skill: 'Test',
			version: { upstream, game: '1.0', revision: 'clean', fixes: [] },
			stats: { Life: 100 },
			assumptions: [],
			unsupported: [],
			memoryBytes: 0
		}))
	let helped = 0
	const calculate = async (jobs: { weaponSet?: number }[]) => {
		helped++
		return answer(jobs)
	}
	const stop = serveCalculator(
		url.origin,
		() => token,
		userAgent,
		calculate,
		() => undefined
	)
	const engine = async () => (await client.callTool({ name: 'pob_status' })).structuredContent?.engine
	const until = async (expected: string) => {
		for (let tries = 0; tries < 50 && (await engine()) !== expected; tries++) await sleep(100)
		assert.equal(await engine(), expected)
	}
	const dps = async (weapon_set: number) => {
		const result = await client.callTool({ name: 'calculate_character_dps', arguments: { build, weapon_set } })
		return JSON.stringify(result.structuredContent ?? result.content)
	}
	try {
		await until('helper')
		assert.match(await dps(1), /Calculated by the Vaalglass Helper on your PC/)

		// An open Studio tab answers first.
		const studio = (await open({ Origin: url.origin, Cookie: owner })).webSocket!
		studio.accept()
		studio.addEventListener('message', event => {
			const { id, jobs } = JSON.parse(String(event.data))
			studio.send(JSON.stringify({ id, results: answer(jobs) }))
		})
		try {
			assert.equal(await engine(), 'studio')
			assert.match(await dps(2), /Calculated in your connected Studio tab/)
			assert.equal(helped, 1)
		} finally {
			studio.close()
		}
		await until('helper')

		// Disconnecting the PC on the Integrations page stops its calculator.
		const [{ id }] = (await api('helper.sessions', 'GET', undefined, owner)).json.result.data
		assert.equal((await api('helper.disconnect', 'POST', { id }, owner)).response.status, 200)
		assert.match(await dps(3), /No calculator connected/)
		assert.equal(await engine(), 'unavailable')
		assert.equal(helped, 1)
	} finally {
		stop()
	}
}, 30000)

test('themes and downloads a complete console filter, then validates and compares it', async () => {
	const input = {
		filter_source:
			'Show # $type->currency $tier->t1\r\n\tBaseType == "Divine Orb"\r\n\tCustomAlertSound "divine.mp3" 300\r\n' +
			'Hide # $type->currency $tier->t2\r\n\tBaseType == "Regal Orb"\r\n\tPlayAlertSoundPositional 2 100\r\n' +
			`\t# ${'archived filter comment '.repeat(700)}\r\n`,
		theme: 'tactical_minimalist',
		console_safe: true
	}

	async function call(name: string, args: Record<string, unknown>) {
		const result = await client.callTool({ name, arguments: args })
		assert.equal(result.isError, undefined, JSON.stringify(result.content))
		assert.ok(result.structuredContent)
		return result.structuredContent as Record<string, unknown>
	}

	const taxonomy = await call('inspect_filter_taxonomy', {
		filter_path_or_text: input.filter_source
	})
	assert.equal(taxonomy.matched_groups, 2)

	const result = await call('apply_theme_to_filter', input)
	assert.equal(result.total_patched, 1)
	assert.equal(result.custom_sounds_replaced, 1)
	assert.equal(typeof result.patched_text, 'string')
	const patched = String(result.patched_text)
	assert.match(patched, /PlayAlertSound 6 250\r\n/)
	assert.match(patched, /PlayAlertSoundPositional 2 100\r\n/)
	assert.doesNotMatch(patched, /CustomAlertSound/)
	assert.ok(patched.length > 12_000)

	const download = await fetch(String(result.download_url), {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(input)
	})
	assert.match(download.headers.get('Content-Disposition') ?? '', /tactical_minimalist\.filter/)
	assert.equal(await download.text(), patched)

	const validation = await call('validate_poe2_filter', {
		filter_path_or_text: patched,
		console_safe: true
	})
	assert.equal(validation.valid, true)
	const diff = await call('diff_filters', {
		filter_a: input.filter_source,
		filter_b: patched.replace('Hide #', 'Show #').replace('"Regal Orb"', '"Exalted Orb"')
	})
	assert.deepEqual(diff.visibility_changes, [
		{
			semantic_key: '$type->currency | $tier->t2',
			from_actions: ['Hide'],
			to_actions: ['Show'],
			count_a: 1,
			count_b: 1
		}
	])
	assert.deepEqual(diff.base_type_deltas, [
		{
			semantic_key: '$type->currency | $tier->t2',
			added_base_types: ['Exalted Orb'],
			removed_base_types: ['Regal Orb']
		}
	])
	const rule = await call('generate_custom_rule_block', {
		conditions: { WaystoneTier: 15, Class: ['Waystones'] }
	})
	assert.equal(rule.valid, true)
	assert.match(String(rule.rule_block), /WaystoneTier >= 15/)
})

async function api(procedure: string, method: 'GET' | 'POST', input?: unknown, cookie?: string) {
	const route = new URL(`/api/trpc/${procedure}`, url)
	const headers = new Headers()
	if (cookie) headers.set('Cookie', cookie)
	if (method === 'GET' && input !== undefined) route.searchParams.set('input', JSON.stringify(input))
	if (method === 'POST') headers.set('Content-Type', 'application/json')
	const response = await fetch(route, {
		method,
		headers,
		body: method === 'POST' ? JSON.stringify(input) : undefined
	})
	assert.equal(response.headers.get('Cache-Control'), 'no-store')
	const json = await response.json()
	return { response, json }
}

function mcpTransport(token: string) {
	return new StreamableHTTPClientTransport(new URL('/mcp', url), {
		requestInit: { headers: { Authorization: `Bearer ${token}` } }
	})
}

async function connectMcp(
	account: { username: string } | { steamId: string },
	address: string,
	scope = 'mcp:read offline_access',
	grant = scope
) {
	const resource = new URL('/mcp', url).href
	const metadata = await fetch(new URL('/.well-known/oauth-protected-resource/mcp', url)).then(response =>
		response.json()
	)
	assert.equal(metadata.resource, resource)
	const issuer = new URL(metadata.authorization_servers[0])
	const discovery = await fetch(new URL(`/.well-known/oauth-authorization-server${issuer.pathname}`, issuer)).then(
		response => response.json()
	)
	assert.equal(discovery.issuer, issuer.href)
	assert.ok(discovery.code_challenge_methods_supported.includes('S256'))
	const redirect_uri = 'https://chatgpt.com/connector_platform_oauth_redirect'
	const jsonPost = (endpoint: string, body: object, cookie?: string) => {
		const headers = new Headers({
			'Content-Type': 'application/json',
			Origin: url.origin,
			'CF-Connecting-IP': address
		})
		if (cookie) headers.set('Cookie', cookie)
		return fetch(new URL(endpoint, url), { method: 'POST', headers, body: JSON.stringify(body) })
	}
	const registration = await jsonPost(discovery.registration_endpoint, {
		client_name: 'Contract test',
		scope,
		redirect_uris: [redirect_uri],
		token_endpoint_auth_method: 'none',
		grant_types: ['authorization_code', 'refresh_token']
	})
	assert.equal(registration.status, 201, await registration.clone().text())
	const { client_id } = await registration.json()
	const code_verifier = randomBytes(32).toString('base64url')
	const authorize = new URL(discovery.authorization_endpoint)
	authorize.search = new URLSearchParams({
		client_id,
		redirect_uri,
		resource,
		response_type: 'code',
		scope,
		state: randomUUID(),
		code_challenge: createHash('sha256').update(code_verifier).digest('base64url'),
		code_challenge_method: 'S256'
	}).toString()
	if ('steamId' in account) authorize.searchParams.set('prompt', 'login')
	const start = await fetch(authorize, { headers: { Accept: 'application/json' } })
	assert.equal(start.status, 200, await start.clone().text())
	const login = new URL((await start.json()).url, url)
	assert.equal(login.pathname, '/connect/sign-in')
	let cookie: string
	let next: Response
	if ('steamId' in account) {
		cookie = await signInThroughSteam(account.steamId, `${login.pathname}${login.search}`, address)
		const signedFlow = await fetch(new URL(`/api/mcp/connection${login.search}`, url), {
			headers: { Cookie: cookie }
		})
		assert.equal(signedFlow.status, 200, await signedFlow.clone().text())
		const { resume } = await signedFlow.json()
		next = await fetch(new URL(resume, url), { headers: { Cookie: cookie, Accept: 'application/json' } })
	} else {
		const credentials = { username: account.username, password: randomBytes(24).toString('hex') }
		const signUp = await jsonPost('/api/auth/sign-up/username', credentials)
		assert.equal(signUp.status, 200, await signUp.clone().text())
		next = await jsonPost('/api/auth/sign-in/username', { ...credentials, oauth_query: login.search.slice(1) })
		cookie = cookies(next)
	}
	assert.equal(next.status, 200, await next.clone().text())
	const consent = new URL((await next.json()).url, url)
	assert.equal(consent.pathname, '/connect/consent')
	const details = await fetch(new URL(`/api/mcp/connection${consent.search}`, url), { headers: { Cookie: cookie } })
	assert.equal(details.status, 200, await details.clone().text())
	assert.equal((await details.json()).destination, 'chatgpt.com')
	if (scope.includes('mcp:write')) {
		const implicit = await jsonPost(
			'/api/auth/oauth2/consent',
			{ accept: true, oauth_query: consent.search.slice(1) },
			cookie
		)
		assert.equal(implicit.status, 400)
	}
	const approved = await jsonPost(
		'/api/auth/oauth2/consent',
		{ accept: true, scope: grant, oauth_query: consent.search.slice(1) },
		cookie
	)
	assert.equal(approved.status, 200, await approved.clone().text())
	const callback = new URL((await approved.json()).url)
	assert.equal(`${callback.origin}${callback.pathname}`, redirect_uri)
	assert.equal(callback.searchParams.get('iss'), issuer.href)
	assert.equal(callback.searchParams.get('state'), authorize.searchParams.get('state'))
	const code = callback.searchParams.get('code')
	assert.ok(code)
	const response = await fetch(discovery.token_endpoint, {
		method: 'POST',
		body: new URLSearchParams({
			grant_type: 'authorization_code',
			client_id,
			redirect_uri,
			code,
			code_verifier,
			resource
		})
	})
	assert.equal(response.status, 200, await response.clone().text())
	const { access_token: token, refresh_token } = await response.json()
	assert.ok(token)
	assert.ok(refresh_token)
	return { token, cookie }
}

test('serves the web app and keeps saved filters private to the signed-in Steam account', async () => {
	const page = await fetch(url)
	assert.equal(page.status, 200)
	assert.match(await page.text(), /Loading Vaalglass/)

	const text = 'Show # $type->currency $tier->t1\n  BaseType == "Divine Orb"\n'
	const preview = await api('filter.preview', 'POST', { filter_source: text })
	assert.equal(preview.response.status, 200, JSON.stringify(preview.json))
	assert.equal(preview.json.result.data.validation.valid, true)
	assert.equal((await api('saved.list', 'GET')).response.status, 401)

	const owner = await signInThroughSteam('76561198000000001')
	const other = await signInThroughSteam('76561198000000002')
	const { json: ownerSession } = await api('account.session', 'GET', undefined, owner)
	assert.equal(ownerSession.result.data.user.name, 'Player 1')

	const created = await api('saved.save', 'POST', { name: 'My filter', text }, owner)
	assert.equal(created.response.status, 200, JSON.stringify(created.json))
	const { id, version: fileVersion } = created.json.result.data
	const forOwner = await api('saved.list', 'GET', undefined, owner)
	assert.deepEqual(forOwner.json.result.data, [{ id, name: 'My filter', version: fileVersion }])
	const forOther = await api('saved.list', 'GET', undefined, other)
	assert.deepEqual(forOther.json.result.data, [])
	assert.equal((await api('saved.get', 'GET', { id }, other)).response.status, 404)
	assert.equal((await api('saved.remove', 'POST', { id }, other)).response.status, 404)
	assert.equal((await api('saved.get', 'GET', { id }, owner)).json.result.data.text, text)
	assert.equal((await api('saved.remove', 'POST', { id, version: fileVersion }, owner)).response.status, 200)
	assert.deepEqual((await api('saved.list', 'GET', undefined, owner)).json.result.data, [])
})

test('registers with a username and password, keeps its filters private from Steam accounts and caps what one account stores', async () => {
	const credentials = {
		username: 'FilterBuilder',
		password: randomBytes(24).toString('hex')
	}
	function post(path: string, body: Record<string, string>) {
		return fetch(new URL(`/api/auth/${path}`, url), {
			method: 'POST',
			headers: { Origin: url.origin, 'Content-Type': 'application/json' },
			body: JSON.stringify(body)
		})
	}

	const registration = await post('sign-up/username', credentials)
	assert.equal(registration.status, 200, await registration.clone().text())
	const registered = await api('account.session', 'GET', undefined, cookies(registration))
	assert.equal(registered.json.result.data.user.name, credentials.username)

	const username = credentials.username.toLowerCase()
	const duplicate = await post('sign-up/username', {
		...credentials,
		username
	})
	assert.equal((await duplicate.json()).code, 'USERNAME_IS_ALREADY_TAKEN')
	assert.equal(
		(
			await post('sign-up/email', {
				...credentials,
				email: 'user@example.com',
				name: username
			})
		).status,
		404
	)
	const wrong = await post('sign-in/username', {
		username,
		password: 'incorrect password'
	})
	assert.equal(wrong.status, 401)
	assert.equal(wrong.headers.getSetCookie().length, 0)
	const signIn = await post('sign-in/username', { ...credentials, username })
	assert.equal(signIn.status, 200)

	const owner = cookies(signIn)
	const session = await api('account.session', 'GET', undefined, owner)
	assert.equal(session.json.result.data.user.id, registered.json.result.data.user.id)
	const text = 'Show\n  BaseType == "Divine Orb"\n'
	const saved = await api('saved.save', 'POST', { name: 'Private', text }, owner)
	assert.equal(saved.response.status, 200)
	const { id } = saved.json.result.data
	assert.equal((await api('saved.get', 'GET', { id }, owner)).json.result.data.text, text)
	const steam = await signInThroughSteam('76561198000000001')
	assert.equal((await api('saved.get', 'GET', { id }, steam)).response.status, 404)
	assert.equal((await api('saved.remove', 'POST', { id }, steam)).response.status, 404)

	// One account holds at most 50 MB, so 26 filters of 1.9 MB fit beside the small one and a 27th does not.
	const large = 'x'.repeat(1_900_000)
	const save = (input: object) => api('saved.save', 'POST', input, owner)
	assert.equal((await save({ name: 'Huge', text: `${large}x` })).response.status, 400)
	let last = { id: '', version: '' }
	for (let index = 0; index < 26; index++) {
		const filled = await save({ name: `Full ${index}`, text: large })
		assert.equal(filled.response.status, 200)
		last = filled.json.result.data
	}
	const full = await save({ name: 'One more', text: large })
	assert.equal(full.response.status, 400)
	assert.match(full.json.error.message, /account is full/)
	// A replaced filter frees its old space.
	assert.equal((await save({ ...last, name: 'Replaced', text: large })).response.status, 200)
	// The account holds 27 filters. Small ones fill it to 100, the most one account may keep.
	for (let index = 27; index < 100; index++)
		assert.equal((await save({ name: `Small ${index}`, text: 'Show\n' })).response.status, 200)
	const crowded = await save({ name: 'Small 100', text: 'Show\n' })
	assert.equal(crowded.response.status, 400)
	assert.match(crowded.json.error.message, /100 filters/)
}, 60_000)

test('saves complete builds and planner builds to the signed-in account, updates them in place and keeps them and the active build private', async () => {
	const xml = await readFile(new URL('../../engine/fixtures/three-sets.xml', import.meta.url), 'utf8')
	const builds = (cookie: string) => api('savedBuilds.list', 'GET', undefined, cookie)
	assert.equal((await api('savedBuilds.list', 'GET')).response.status, 401)
	const owner = await signInThroughSteam('76561198000000001')
	const other = await signInThroughSteam('76561198000000002')

	const created = await api('savedBuilds.save', 'POST', { name: 'Duelist', xml }, owner)
	assert.equal(created.response.status, 200, JSON.stringify(created.json))
	const { id, version: fileVersion } = created.json.result.data
	assert.deepEqual((await builds(owner)).json.result.data, [{ id, name: 'Duelist', version: fileVersion }])
	assert.deepEqual((await builds(other)).json.result.data, [])
	assert.equal((await api('savedBuilds.get', 'GET', { id }, other)).response.status, 404)
	assert.equal((await api('savedBuilds.save', 'POST', { id, name: 'Taken', xml }, other)).response.status, 404)
	assert.equal((await api('savedBuilds.remove', 'POST', { id }, other)).response.status, 404)
	assert.deepEqual((await api('savedBuilds.get', 'GET', { id }, owner)).json.result.data, {
		name: 'Duelist',
		xml,
		version: fileVersion
	})

	// Random notes keep the compressed build above D1's 2 MB value limit.
	const large = `﻿${xml.replace('<Notes>', `<Notes>${randomBytes(2_400_000).toString('base64')}`)}`
	const updated = await api(
		'savedBuilds.save',
		'POST',
		{ id, version: fileVersion, name: 'Duelist v2', xml: large },
		owner
	)
	assert.equal(updated.json.result.data.id, id, JSON.stringify(updated.json))
	for (const invalid of ['not a build', xml.replaceAll('PathOfBuilding2', 'PathOfBuilding')]) {
		const rejected = await api('savedBuilds.save', 'POST', { id, name: 'Broken', xml: invalid }, owner)
		assert.equal(rejected.response.status, 400)
	}
	assert.deepEqual((await builds(owner)).json.result.data, [
		{ id, name: 'Duelist v2', version: updated.json.result.data.version }
	])
	const reloaded = await api('savedBuilds.get', 'GET', { id }, owner)
	assert.ok(reloaded.json.result.data.xml === large, 'The saved build changed')
	assert.equal(reloaded.json.result.data.name, 'Duelist v2')

	assert.equal(
		(await api('savedBuilds.remove', 'POST', { id, version: updated.json.result.data.version }, owner)).response
			.status,
		200
	)
	assert.deepEqual((await builds(owner)).json.result.data, [])
	assert.equal((await api('savedBuilds.get', 'GET', { id }, owner)).response.status, 404)

	// The helper sends in-game Build Planner files, and the account keeps them as PoB XML.
	const planner = (await api('build.export', 'POST', { xml, format: 'native' })).json.result.data.content
	const converted = await api('savedBuilds.save', 'POST', { name: 'Monk (Build Planner)', planner }, owner)
	assert.equal(converted.response.status, 200, JSON.stringify(converted.json))
	const fromPlanner = converted.json.result.data
	assert.match((await api('savedBuilds.get', 'GET', fromPlanner, owner)).json.result.data.xml, /<PathOfBuilding2/)
	const broken = await api('savedBuilds.save', 'POST', { name: 'Broken', planner: 'not json' }, owner)
	assert.equal(broken.response.status, 400)
	assert.equal((await api('savedBuilds.remove', 'POST', fromPlanner, owner)).response.status, 200)

	// The build editor's active build follows the owner to every computer, and only the owner.
	assert.equal((await api('savedBuilds.draft', 'GET')).response.status, 401)
	assert.equal((await api('savedBuilds.draft', 'GET', undefined, owner)).json.result.data, null)
	const draft = { build: xml, revision: 'r1', dirty: true, updatedAt: 5 }
	assert.equal((await api('savedBuilds.saveDraft', 'POST', { ...draft, base: null }, owner)).response.status, 200)
	const { version, ...stored } = (await api('savedBuilds.draft', 'GET', undefined, owner)).json.result.data
	assert.deepEqual(stored, draft)
	assert.equal((await api('savedBuilds.draft', 'GET', undefined, other)).json.result.data, null)
	// A tab that loaded an older copy cannot overwrite newer work. A tab that loaded the stored copy can.
	const edited = { ...draft, revision: 'r2', updatedAt: 6 }
	assert.equal((await api('savedBuilds.saveDraft', 'POST', { ...edited, base: null }, owner)).response.status, 409)
	assert.equal((await api('savedBuilds.saveDraft', 'POST', { ...edited, base: version }, owner)).response.status, 200)
	assert.equal((await api('savedBuilds.draft', 'GET', undefined, owner)).json.result.data.revision, 'r2')
})

test('pairs the desktop helper with a device code, syncs only its owner files and stops after disconnect', async () => {
	const userAgent = 'VaalglassHelper/1.0.0'
	const device = (path: string, body: Record<string, string>) =>
		fetch(new URL(`/api/auth/device/${path}`, url), {
			method: 'POST',
			headers: { 'User-Agent': userAgent, 'Content-Type': 'application/json' },
			body: JSON.stringify(body)
		})
	const asHelper = async (procedure: string, token: string, input?: unknown) => {
		const route = new URL(`/api/trpc/helper.${procedure}`, url)
		if (input !== undefined) route.searchParams.set('input', JSON.stringify(input))
		const response = await fetch(route, { headers: { 'User-Agent': userAgent, Authorization: `Bearer ${token}` } })
		return { status: response.status, json: await response.json() }
	}

	assert.equal((await device('code', { client_id: 'someone-else' })).status, 400)
	const code = await device('code', { client_id: 'vaalglass-helper' })
	assert.equal(code.status, 200, await code.clone().text())
	const { device_code, user_code, verification_uri_complete } = await code.json()
	assert.equal(new URL(verification_uri_complete).pathname, '/helper')

	const owner = await signInThroughSteam('76561198000000001')
	const other = await signInThroughSteam('76561198000000002')
	const review = (cookie: string, action?: 'approve') =>
		action
			? fetch(new URL(`/api/auth/device/${action}`, url), {
					method: 'POST',
					headers: { Cookie: cookie, Origin: url.origin, 'Content-Type': 'application/json' },
					body: JSON.stringify({ userCode: user_code })
				})
			: fetch(new URL(`/api/auth/device?user_code=${user_code}`, url), { headers: { Cookie: cookie } })
	assert.equal((await (await review(owner)).json()).status, 'pending')
	assert.notEqual((await review(other, 'approve')).status, 200)
	assert.equal((await review(owner, 'approve')).status, 200)

	const granted = await device('token', {
		grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
		device_code,
		client_id: 'vaalglass-helper'
	})
	assert.equal(granted.status, 200, await granted.clone().text())
	const { access_token } = await granted.json()

	const text = 'Show\n  BaseType == "Divine Orb"\n'
	const xml = await readFile(new URL('../../engine/fixtures/three-sets.xml', import.meta.url), 'utf8')
	const filter = (await api('saved.save', 'POST', { name: 'Mine', text }, owner)).json.result.data.id
	const saved = (await api('savedBuilds.save', 'POST', { name: 'Duelist', xml }, owner)).json.result.data
	const build = saved.id
	const foreign = (await api('saved.save', 'POST', { name: 'Theirs', text }, other)).json.result.data.id

	const files = await asHelper('files', access_token)
	assert.equal(files.status, 200, JSON.stringify(files.json))
	assert.deepEqual(
		files.json.result.data.map(({ key, folder, name }: Record<string, string>) => ({ key, folder, name })),
		[
			{ key: `filter:${filter}`, folder: 'poe2', name: 'Mine' },
			{ key: `build:${build}`, folder: 'pob2', name: 'Duelist' }
		]
	)
	// The helper records the saved version, so it does not download a build it just uploaded.
	assert.equal(files.json.result.data[1].version, saved.version)
	assert.equal((await asHelper('file', access_token, { key: `filter:${filter}` })).json.result.data.content, text)
	assert.equal((await asHelper('file', access_token, { key: `build:${build}` })).json.result.data.content, xml)
	assert.equal((await asHelper('file', access_token, { key: `filter:${foreign}` })).status, 404)
	// Another account cannot overwrite a filter, and the owner's replacement renews the version the helper sees.
	const overwrite = { id: filter, version: files.json.result.data[0].version, name: 'Mine', text: 'Hide' }
	assert.equal((await api('saved.save', 'POST', overwrite, other)).response.status, 404)
	const replaced = (await api('saved.save', 'POST', overwrite, owner)).json.result.data
	assert.equal(replaced.id, filter)
	const listed = (await asHelper('files', access_token)).json.result.data[0]
	assert.equal(listed.version, replaced.version)
	assert.equal((await asHelper('file', access_token, { key: `filter:${filter}` })).json.result.data.content, 'Hide')

	const sessions = await api('helper.sessions', 'GET', undefined, owner)
	assert.equal(sessions.json.result.data.length, 1)
	assert.deepEqual((await api('helper.sessions', 'GET', undefined, other)).json.result.data, [])
	const [{ id }] = sessions.json.result.data
	assert.equal((await api('helper.disconnect', 'POST', { id }, other)).response.status, 404)
	assert.equal((await api('helper.disconnect', 'POST', { id }, owner)).response.status, 200)
	assert.equal((await asHelper('files', access_token)).status, 401)
})

test('keeps the helper game state private to its owner and stores only known, bounded fields', async () => {
	const owner = await signInThroughSteam('76561198000000001')
	const other = await signInThroughSteam('76561198000000002')
	const report = {
		game: {
			characters: [{ name: 'Kalandra', class: 'Witch', level: 42, deaths: 1 }],
			area: { name: 'The Grelwood', level: 3, entered_at: '2026-12-14 10:00:00' },
			afk: false,
			gateway: 'eu',
			last_event_at: '2026-12-14 10:00:00',
			lines_read: 1200,
			events_recognized: 7
		},
		config: { gateway: 'Europe', language: 'en', display: { VSync: 'true' }, input: {}, omitted: 12 }
	}
	const send = (body: unknown, cookie?: string) => api('helper.reportGame', 'POST', body, cookie)
	assert.equal((await send(report)).response.status, 401)
	assert.equal((await send({ game: null, config: null }, owner)).response.status, 200)
	const extra = { ...report, raw: 'Client.txt line', game: { ...report.game, whisper: '@Friend hi' } }
	assert.equal((await send(extra, owner)).response.status, 200)
	const oversized = { ...report, config: { ...report.config, display: { VSync: 'x'.repeat(1000) } } }
	assert.equal((await send(oversized, owner)).response.status, 400)

	const { updated_at, ...stored } = (await api('helper.game', 'GET', undefined, owner)).json.result.data
	assert.deepEqual(stored, report)
	assert.equal(typeof updated_at, 'number')
	const run = {
		code: 'MapRiverside',
		name: 'Riverside',
		level: 72,
		started_at: report.game.last_event_at,
		ended_at: null,
		seconds: 0,
		entries: 1,
		deaths: [{ name: 'Kalandra', count: 1 }]
	}
	const game = { ...report.game, runs: [{ ...run, seed: 78423, raw: 'client line' }] }
	assert.equal((await send({ ...report, game }, owner)).response.status, 200)
	assert.deepEqual((await api('helper.game', 'GET', undefined, owner)).json.result.data.game.runs, [run])
	assert.equal((await api('helper.game', 'GET', undefined, other)).json.result.data, null)
})

test('helpers share runeshape trade prices per league once three players report them, and one report does not set the price', async () => {
	// Username accounts as the other players keep this test under the Steam sign-in rate limit. Players sign up
	// from their own addresses, which also keeps the sign-ups under the per-address sign-up limit.
	const register = async (username: string, address: string) => {
		const registration = await fetch(new URL('/api/auth/sign-up/username', url), {
			method: 'POST',
			headers: { Origin: url.origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': address },
			body: JSON.stringify({ username, password: randomBytes(24).toString('hex') })
		})
		assert.equal(registration.status, 200, await registration.clone().text())
		return cookies(registration)
	}
	const players = [
		await signInThroughSteam('76561198000000001'),
		await register('RuneTrader', '198.51.100.2'),
		await register('GemSeller', '198.51.100.3')
	]
	const report = (quotes: unknown, cookie?: string, league = 'Test League') =>
		api('helper.reportQuotes', 'POST', { league, quotes }, cookie)
	const read = (names: string[], league = 'Test League') =>
		api('companion.quotes', 'POST', { league, names }).then(({ json }) => json.result.data)
	assert.equal((await report([{ name: 'Rain of Blades', value: 5 }])).response.status, 401)
	assert.equal((await report([{ name: 'Not a reward', value: 5 }], players[0])).response.status, 400)
	assert.equal(
		(await report([{ name: 'Rain of Blades', value: 5 }], players[0], 'Made Up League')).response.status,
		400
	)
	for (const [index, value] of [900, 5, 7].entries()) {
		// Until three players report a name, helpers keep searching it.
		assert.deepEqual(await read(['Rain of Blades', 'Hollow Shell']), {})
		const quotes = [
			{ name: 'Rain of Blades', value },
			{ name: 'Hollow Shell', value: null }
		]
		assert.equal((await report(quotes, players[index])).response.status, 200)
	}
	assert.deepEqual(await read(['Rain of Blades', 'Hollow Shell', 'Voltaic Barrier', 'Not a reward']), {
		'Rain of Blades': 7,
		'Hollow Shell': null
	})
	assert.deepEqual(await read(['Rain of Blades'], 'Standard'), {})
})

test('F7 prices a copied rare from shared StashSage listings, and only its owner sees the check', async () => {
	// Username accounts from their own addresses keep this test under the sign-in rate limits.
	const register = async (username: string, address: string) => {
		const registration = await fetch(new URL('/api/auth/sign-up/username', url), {
			method: 'POST',
			headers: { Origin: url.origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': address },
			body: JSON.stringify({ username, password: randomBytes(24).toString('hex') })
		})
		assert.equal(registration.status, 200, await registration.clone().text())
		return cookies(registration)
	}
	const owner = await register('PriceChecker', '198.51.100.4')
	const other = await register('OtherPlayer', '198.51.100.5')
	const check = (text: string, cookie?: string) => api('helper.checkItem', 'POST', { text }, cookie)
	assert.equal((await check(ringText)).response.status, 401)
	assert.equal((await check(ringText.replace('Rarity: Rare', 'Rarity: Magic'), owner)).response.status, 400)

	const checked: Check = (await check(ringText, owner)).json.result.data
	assert.equal(checked.league, 'Test League')
	assert.equal(checked.asOf, '2026-12-14T06:00:00Z')
	// The in-game card leads with StashSage's estimate, then compares the suggested stats. The repeated Dusk Coil counts once.
	const view = card(checked)
	assert.deepEqual(
		[view.price, view.source, view.columns, view.own, view.rows.length, view.rows[0]],
		[
			'~13 ex',
			'StashSage estimate',
			['Life', 'Ele res'],
			['84', '71%'],
			5,
			{ name: 'Dusk Coil', values: ['84', '71%'], ask: '14 ex' }
		]
	)
	const stored = (await api('helper.itemCheck', 'GET', undefined, owner)).json.result.data
	assert.deepEqual(stored, checked)
	// Only the parse is stored, never the copied text.
	assert.ok(!JSON.stringify(stored).includes('Item Level'))
	assert.equal((await api('helper.itemCheck', 'GET', undefined, other)).json.result.data, null)

	// The helper sends the trade site's cheapest listings that are at least as good. They price the item, and
	// StashSage is not asked.
	const live = {
		league: 'Test League',
		total: 227,
		listings: [
			{
				name: 'Dusk Band Gold Ring',
				base: 'Gold Ring',
				price: 2,
				mods: [{ pattern: '+# to maximum Life', value: 90, display: '+90 to maximum Life' }]
			}
		]
	}
	const looked = (text: string, report: unknown) => api('helper.checkItem', 'POST', { text, live: report }, owner)
	const listed: Check = (await looked(ringText.replace('Gale Coil', 'Live Coil'), live)).json.result.data
	const shown = card(listed)
	assert.deepEqual(
		[listed.estimate, shown.price, shown.source, shown.note, shown.rows],
		[
			undefined,
			'~2 ex',
			'227 as good or better',
			'Live trade',
			[{ name: 'Dusk Band Gold Ring', values: ['90', '0%'], ask: '2 ex' }]
		]
	)
	// With no item as good on the trade site, StashSage's estimate leads.
	const none = card((await looked(ringText, { ...live, total: 0, listings: [] })).json.result.data)
	assert.deepEqual([none.price, none.source, none.note], ['~13 ex', 'StashSage estimate', 'None as good listed'])
	assert.equal((await looked(ringText, { ...live, league: 'Made Up League' })).response.status, 400)

	// StashSage's models on the player's PC price an item before the hosted API is asked.
	const model = { league: 'Test League', asOf: '2026-12-17T17:52:51.494Z', estimate: 21, listings: live.listings }
	const modelled = (report: object) => api('helper.checkItem', 'POST', { text: ringText, ...report }, owner)
	const local: Check = (await modelled({ model, live: { ...live, total: 0, listings: [] } })).json.result.data
	const localCard = card(local)
	assert.deepEqual(
		[local.asOf, local.league, localCard.price, localCard.source, localCard.note, localCard.rows.length],
		[model.asOf, 'Test League', '~21 ex', 'StashSage estimate', 'None as good listed', 1]
	)
	assert.equal(card((await modelled({ model, live })).json.result.data).price, '~2 ex')
	assert.equal((await modelled({ model: { ...model, league: 'Made Up League' } })).response.status, 400)

	const named = async (name: string) =>
		((await check(ringText.replace('Gale Coil', name), owner)).json.result.data as Check).error
	assert.equal(await named('Wrong Coil'), 'StashSage answered for another league.')
	assert.equal(await named('Busy Coil'), 'StashSage is busy. Try again in 30 s.')
	// During the cooldown a cached item still works, and a new one waits without asking StashSage.
	assert.equal(card((await check(ringText, other)).json.result.data).price, '~13 ex')
	assert.match(String(await named('Late Coil')), /^StashSage is busy\. Try again in \d+ s\.$/)
})

test('the helper download follows the latest release manifest, and only into this repository', async () => {
	const download = () => fetch(new URL('/api/helper/download', url), { redirect: 'manual' })
	const setup = `${releases}/download/v1.1.0/VaalglassHelperSetup.exe`
	helperManifest = { version: '1.1.0', id: 'a', url: setup }
	const found = await download()
	assert.equal(found.status, 302)
	assert.equal(found.headers.get('Location'), setup)
	helperManifest = { version: '1.2.0', id: 'b', url: 'https://example.com/VaalglassHelperSetup.exe' }
	assert.equal((await download()).status, 503)
})

async function mockOutbound(request: Request) {
	const endpoint = new URL(request.url)
	if (request.method === 'GET' && endpoint.href === `${releases}/latest/download/helper.json`) {
		return Response.json(helperManifest)
	}
	if (request.method === 'POST' && endpoint.href === 'https://steamcommunity.com/openid/login') {
		const assertion = new URLSearchParams(await request.text())
		assert.equal(assertion.get('openid.mode'), 'check_authentication')
		return new Response(`ns:${openIdNamespace}\nis_valid:true\n`)
	}
	if (
		request.method === 'GET' &&
		endpoint.origin === 'https://api.steampowered.com' &&
		endpoint.pathname === '/ISteamUser/GetPlayerSummaries/v0002/'
	) {
		assert.equal(endpoint.searchParams.get('key'), 'steam-test-key')
		const steamid = endpoint.searchParams.get('steamids')
		const personaname = steamPlayers.get(steamid ?? '')
		assert.ok(personaname)
		return Response.json({
			response: {
				players: [
					{
						steamid,
						personaname,
						avatarfull: 'https://example.com/steam-avatar.png',
						profileurl: `https://steamcommunity.com/profiles/${steamid}`
					}
				]
			}
		})
	}
	if (request.method === 'POST' && endpoint.href === 'https://stashsage-serve.fly.dev/predict') {
		assert.equal(request.headers.get('X-API-Key'), 'stashsage-test-key')
		const body = await request.json<{ item_text: string; league: string }>()
		assert.deepEqual({ ...body, item_text: '' }, { item_text: '', league: 'test-league', source: 'vaalglass' })
		const name = body.item_text.split('\r\n')[2]
		if (name === 'Busy Coil')
			return Response.json({ error: { code: 'rate_limited' } }, { status: 429, headers: { 'Retry-After': '30' } })
		if (name === 'Wrong Coil')
			return Response.json({
				...ringPrediction,
				league: { id: 'test-league', label: 'Test League', defaulted: true }
			})
		assert.equal(body.item_text, ringText)
		const [dusk, ...rest] = ringPrediction.knn.neighbors
		const unpriced = { ...dusk, item_name: 'Ash Loop', price_exalts: null }
		return Response.json({ ...ringPrediction, knn: { neighbors: [dusk, ...rest, dusk, unpriced] } })
	}
	if (request.method === 'GET' && endpoint.href === 'https://stashsage-serve.fly.dev/leagues') {
		assert.equal(request.headers.get('X-API-Key'), 'stashsage-test-key')
		// Old League is retired, so poe.ninja no longer lists it.
		return Response.json({
			default_league: 'test-league',
			leagues: [
				{ id: 'test-league', label: 'Test League' },
				{ id: 'old-league', label: 'Old League' }
			]
		})
	}
	if (request.method === 'GET' && endpoint.href === 'https://poe.ninja/poe2/api/economy/leagues') {
		return Response.json([
			{ id: 'Test League', name: 'Test League' },
			{ id: 'Standard', name: 'Standard' }
		])
	}
	throw new Error(`Unexpected outbound request to ${endpoint.origin}${endpoint.pathname}`)
}

async function signInThroughSteam(steamId: string, callbackURL = '/', address?: string) {
	const headers = new Headers({ Origin: url.origin, 'Content-Type': 'application/json' })
	if (address) headers.set('CF-Connecting-IP', address)
	const begin = await fetch(new URL('/api/auth/steam/login', url), {
		method: 'POST',
		headers,
		body: JSON.stringify({ callbackURL, errorCallbackURL: '/' })
	})
	const body = await begin.json()
	assert.equal(begin.status, 200, JSON.stringify(body))
	const steam = new URL(body.url)
	assert.equal(steam.origin, 'https://steamcommunity.com')
	const returnTo = steam.searchParams.get('openid.return_to')
	assert.ok(returnTo)
	const callback = new URL(returnTo)
	const identity = `https://steamcommunity.com/openid/id/${steamId}`
	for (const [field, value] of Object.entries({
		ns: openIdNamespace,
		mode: 'id_res',
		op_endpoint: 'https://steamcommunity.com/openid/login',
		claimed_id: identity,
		identity,
		return_to: returnTo,
		response_nonce: `${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}${randomUUID()}`,
		assoc_handle: 'steam-test-association',
		signed: 'op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
		sig: 'dGVzdA=='
	})) {
		callback.searchParams.set(`openid.${field}`, value)
	}

	const response = await fetch(callback, {
		redirect: 'manual',
		headers: { Cookie: cookies(begin), ...(address ? { 'CF-Connecting-IP': address } : {}) }
	})
	assert.equal(response.status, 302)
	assert.equal(new URL(response.headers.get('Location') ?? '', url).href, new URL(callbackURL, url).href)
	const cookie = cookies(response)
	assert.match(cookie, /session_token=/)
	return cookie
}

function cookies(response: Response) {
	return response.headers
		.getSetCookie()
		.map(cookie => cookie.split(';')[0])
		.join('; ')
}

test('mapping connects an advanced Waystone copy to a character without returning build notes', async () => {
	const build = `<PathOfBuilding2><Build level="73"><PlayerStat stat="FireResist" value="50"/><PlayerStat stat="ColdResist" value="75"/><PlayerStat stat="ColdResistOverCap" value="20"/><PlayerStat stat="ChaosResist" value="-10"/></Build><Notes>private-marker</Notes></PathOfBuilding2>`
	const waystone = `Item Class: Waystones
Rarity: Rare
Last Passage
Waystone (Tier 8)
--------
Monster Level: 72
Revives Available: 0 (augmented)
--------
Item Level: 74
--------
{ Prefix Modifier "Infernal" (Tier: 1) }
Monsters deal 17(15-19)% of Damage as Extra Fire
-6% maximum Player Resistances
Monster Damage Penetrates 12% Elemental Resistances
Unfamiliar effect`
	const result = await client.callTool({ name: 'plan_mapping', arguments: { build, waystone } })
	assert.ok(!result.isError)
	assert.doesNotMatch(JSON.stringify(result.structuredContent), /private-marker/)
	assert.partialDeepStrictEqual(result.structuredContent, {
		source: 'saved PoB stats',
		gaps: [
			{ type: 'Fire', gap: 25, lessDamage: 50 },
			{ type: 'Chaos', gap: 85 }
		],
		waystone: {
			tier: 8,
			level: 72,
			revives: 0,
			stacked: true,
			unknown: ['Unfamiliar effect'],
			hits: [
				{ type: 'Fire', after: 38, more: 24 },
				{ type: 'Cold', after: 57, more: 72 }
			]
		}
	})
})

test('three-set share codes survive MCP edits, native export reports a missing revision, and diagnostics stay private', async () => {
	const xml = await readFile(new URL('../../engine/fixtures/three-sets.xml', import.meta.url), 'utf8')
	const code = deflateSync(xml).toString('base64url')
	const imported = await client.callTool({ name: 'import_pob', arguments: { content: code } })
	assert.equal(imported.structuredContent?.xml, xml)
	const edit = await client.callTool({
		name: 'export_pob',
		arguments: { content: code, format: 'xml', edits: [{ op: 'level', level: 86 }] }
	})
	const edited = String(edit.structuredContent?.content)
	assert.match(edited, /VaalglassFixture/)
	assert.match(edited, /level="86"/)
	assert.match(edited, /weaponSet="3"/)
	const native = await client.callTool({
		name: 'export_pob',
		arguments: { content: edited, format: 'native', revision: 'unavailable' }
	})
	assert.match(JSON.stringify(native.structuredContent?.omissions), /No matching tree/)
	const matched = await client.callTool({
		name: 'export_pob',
		arguments: {
			content: edited
				.replace('treeVersion="1_0"', 'treeVersion="fixture-tree-1"')
				.replace(/nodes="[^"]+"/, 'nodes="101"'),
			format: 'native'
		}
	})
	assert.match(String(matched.structuredContent?.content), /spell_damage_small1/)
	const status = await client.callTool({ name: 'health_check', arguments: {} })
	assert.doesNotMatch(JSON.stringify(status), /VaalglassFixture/)
	const missing = await fetch(new URL('/api/pob/active.json', url))
	assert.equal(missing.status, 404)
	assert.equal(missing.headers.get('cache-control'), 'no-store')
	const availability = await client.callTool({ name: 'pob_status', arguments: {} })
	assert.equal(availability.structuredContent?.engine, 'unavailable')
	const fresh = await client.callTool({ name: 'pob_get_calcs', arguments: { build: code } })
	assert.equal(fresh.isError, true)
	assert.match(JSON.stringify(fresh.content), /\/combat/)
})
