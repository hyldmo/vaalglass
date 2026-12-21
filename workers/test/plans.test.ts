// biome-ignore-all lint/suspicious/noMisplacedAssertion: Test helpers assert the HTTP responses they receive.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { convertV4MiniflareOptions, Miniflare } from 'miniflare'
import { afterAll, beforeAll, test } from 'vitest'
import { unstable_getMiniflareWorkerOptions } from 'wrangler'

let scratch: string
let worker: Miniflare
let url: URL
const wrangler = (...args: string[]) =>
	execFileSync(process.execPath, [
		join(dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin/wrangler.js'),
		...args
	])

beforeAll(async () => {
	scratch = await mkdtemp(join(tmpdir(), 'vaalglass-plans-'))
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
			bindings: { BETTER_AUTH_SECRET: randomBytes(32).toString('hex') },
			outboundService: (request: Request) => {
				throw new Error(`Unexpected outbound request to ${request.url}`)
			}
		})
	)
	url = await worker.ready
}, 60_000)

afterAll(async () => {
	try {
		await worker?.dispose()
	} finally {
		if (scratch) await rm(scratch, { recursive: true, force: true })
	}
})

const post = (endpoint: string, body: object, address: string, cookie?: string) =>
	fetch(new URL(endpoint, url), {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Origin: url.origin,
			'CF-Connecting-IP': address,
			...(cookie && { Cookie: cookie })
		},
		body: JSON.stringify(body)
	})
const cookies = (response: Response) =>
	response.headers
		.getSetCookie()
		.map(cookie => cookie.split(';')[0])
		.join('; ')

async function api(procedure: string, input: unknown, cookie: string, method: 'GET' | 'POST' = 'POST') {
	const route = new URL(`/api/trpc/${procedure}`, url)
	if (method === 'GET') route.searchParams.set('input', JSON.stringify(input))
	const response = await fetch(route, {
		method,
		headers: { Cookie: cookie, 'Content-Type': 'application/json' },
		body: method === 'POST' ? JSON.stringify(input) : undefined
	})
	return { status: response.status, json: await response.json() }
}

/** Signs up a username account and connects an MCP client that the player granted read and write access. */
async function connect(username: string, address: string) {
	const scope = 'mcp:read mcp:write offline_access'
	const resource = new URL('/mcp', url).href
	const metadata = await fetch(new URL('/.well-known/oauth-protected-resource/mcp', url)).then(r => r.json())
	const issuer = new URL(metadata.authorization_servers[0])
	const discovery = await fetch(new URL(`/.well-known/oauth-authorization-server${issuer.pathname}`, issuer)).then(
		r => r.json()
	)
	const redirect_uri = 'https://chatgpt.com/connector_platform_oauth_redirect'
	const registration = await post(
		discovery.registration_endpoint,
		{
			client_name: 'Plan test',
			scope,
			redirect_uris: [redirect_uri],
			token_endpoint_auth_method: 'none',
			grant_types: ['authorization_code', 'refresh_token']
		},
		address
	)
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
	const start = await fetch(authorize, { headers: { Accept: 'application/json' } })
	const login = new URL((await start.json()).url, url)
	const credentials = { username, password: randomBytes(24).toString('hex') }
	assert.equal((await post('/api/auth/sign-up/username', credentials, address)).status, 200)
	const signIn = await post(
		'/api/auth/sign-in/username',
		{ ...credentials, oauth_query: login.search.slice(1) },
		address
	)
	assert.equal(signIn.status, 200, await signIn.clone().text())
	const cookie = cookies(signIn)
	const consent = new URL((await signIn.json()).url, url)
	const approved = await post(
		'/api/auth/oauth2/consent',
		{ accept: true, scope, oauth_query: consent.search.slice(1) },
		address,
		cookie
	)
	assert.equal(approved.status, 200, await approved.clone().text())
	const code = new URL((await approved.json()).url).searchParams.get('code')
	assert.ok(code)
	const token = await fetch(discovery.token_endpoint, {
		method: 'POST',
		body: new URLSearchParams({
			grant_type: 'authorization_code',
			client_id,
			redirect_uri,
			code,
			code_verifier,
			resource
		})
	}).then(r => r.json())
	const client = new Client({ name: username, version: '1' })
	await client.connect(
		new StreamableHTTPClientTransport(new URL('/mcp', url), {
			requestInit: { headers: { Authorization: `Bearer ${token.access_token}` } }
		})
	)
	return { client, cookie }
}

test('MCP saves a versioned gear plan that the web app reads, and other accounts can neither read nor change it', async () => {
	const owner = await connect('PlanOwner', '198.51.100.21')
	const other = await connect('PlanOther', '198.51.100.22')
	try {
		const call = async (name: string, args: Record<string, unknown>) => {
			const result = await owner.client.callTool({ name, arguments: args })
			assert.ok(!result.isError, JSON.stringify(result.content))
			return result.structuredContent as Record<string, unknown>
		}
		const xml = '<PathOfBuilding2><Build level="68"/></PathOfBuilding2>'
		const build = await api('savedBuilds.save', { name: 'Giant', xml }, owner.cookie)
		assert.equal(build.status, 200, JSON.stringify(build.json))
		const trade_url = 'https://www.pathofexile.com/trade2/search/poe2/Standard?q=%7B%7D'
		const plan = {
			name: 'Giant gear',
			league: 'Standard',
			currency: 'exalted',
			budget: 200,
			build_id: build.json.result.data.id,
			reference: { label: 'poe.ninja', url: 'https://poe.ninja/poe2/builds' },
			slots: [
				{
					slot: 'Weapon 1',
					goal: 'Two-handed sword with physical damage',
					target: 'Blood Price',
					search: { status: 'securable', max_price: 80, stats: { 'explicit.stat_1509134228': { min: 150 } } },
					trade_url,
					expected_price: 60,
					bought: false
				}
			]
		}
		const saved = await call('save_build_plan', { plan })
		assert.equal(saved.studio_path, `/plan?id=${saved.id}`)
		const read = await api('plans.get', { id: saved.id }, owner.cookie, 'GET')
		assert.deepEqual(read.json.result.data, { id: saved.id, version: saved.version, plan })

		const bought = { ...plan, slots: [{ ...plan.slots[0], bought: true, spent: 55, bought_item: 'Blood Price' }] }
		const next = await call('save_build_plan', { id: saved.id, version: saved.version, plan: bought })
		const stale = await owner.client.callTool({
			name: 'save_build_plan',
			arguments: { id: saved.id, version: saved.version, plan }
		})
		assert.equal(stale.isError, true)
		assert.deepEqual((await call('get_build_plan', { id: saved.id })).plan, bought)
		const evil = { ...plan, slots: [{ ...plan.slots[0], trade_url: 'https://example.com/trade2/' }] }
		assert.equal(
			(await owner.client.callTool({ name: 'save_build_plan', arguments: { plan: evil } })).isError,
			true
		)

		const target = { id: saved.id, version: next.version }
		assert.deepEqual((await api('plans.list', undefined, other.cookie, 'GET')).json.result.data, [])
		assert.equal((await api('plans.get', { id: saved.id }, other.cookie, 'GET')).status, 404)
		assert.equal((await api('plans.save', { ...target, plan }, other.cookie)).status, 404)
		assert.equal((await api('plans.remove', target, other.cookie)).status, 404)
		assert.equal(
			(await other.client.callTool({ name: 'get_build_plan', arguments: { id: saved.id } })).isError,
			true
		)
		assert.equal((await other.client.callTool({ name: 'delete_build_plan', arguments: target })).isError, true)
		assert.equal(
			(await api('plans.save', { plan }, other.cookie)).status,
			404,
			'links only builds of the same account'
		)

		await call('delete_build_plan', target)
		assert.deepEqual((await call('list_build_plans', {})).items, [])
	} finally {
		await owner.client.close()
		await other.client.close()
	}
}, 60_000)
