import { verifyOAuthQueryParams } from '@better-auth/oauth-provider'
import { oauthProviderResourceClient } from '@better-auth/oauth-provider/resource-client'
import { createDb, eq } from '@vaalglass/db'
import { user } from '@vaalglass/db/schema'
import { isAPIError } from 'better-auth/api'
import { type Context, Hono } from 'hono'
import { type Bindings, createAuth, MCP_SCOPE, MCP_STUDIO, MCP_WRITE, mcpScopes } from './auth'

const resourcePath = '/mcp'
const issuerPath = '/api/auth'
const metadataPath = '/.well-known/oauth-protected-resource'
export const mcpAuth = new Hono<{ Bindings: Bindings }>()

function protectedResourceMetadata(c: Context) {
	const url = new URL(c.req.url)
	return c.json({
		resource: new URL(resourcePath, url).href,
		authorization_servers: [new URL(issuerPath, url).href],
		scopes_supported: mcpScopes,
		bearer_methods_supported: ['header']
	})
}

mcpAuth.get(metadataPath, protectedResourceMetadata)
mcpAuth.get(`${metadataPath}${resourcePath}`, protectedResourceMetadata)

mcpAuth.get(`/.well-known/oauth-authorization-server${issuerPath}`, c => {
	const auth = createAuth(c.env, new URL(c.req.url))
	return auth ? auth.handler(c.req.raw) : c.json({ error: 'Sign-in is unavailable.' }, 503)
})

mcpAuth.get('/api/mcp/connection', async c => {
	const url = new URL(c.req.url)
	const auth = createAuth(c.env, url)
	if (!auth) return c.json({ error: 'Sign-in is unavailable.' }, 503)
	const query = url.searchParams
	const destination = URL.parse(query.get('redirect_uri') ?? '')
	if (!(destination && (await verifyOAuthQueryParams(query.toString(), (await auth.$context).secret)))) {
		return c.json({ error: 'This connection request is invalid or expired. Start again in your MCP client.' }, 400)
	}
	const current = await auth.api.getSession({ headers: c.req.raw.headers })
	// Steam returns to the login page without running the OAuth provider's sign-in continuation.
	const signedAt = Number(query.get('ba_iat'))
	const freshSession = current && signedAt > 0 && current.session.createdAt.getTime() >= signedAt
	if (freshSession) {
		const prompts = query
			.get('prompt')
			?.split(' ')
			.filter(prompt => prompt !== 'login' && prompt !== 'create')
		if (prompts?.length) query.set('prompt', prompts.join(' '))
		else query.delete('prompt')
		query.delete('max_age')
	}
	for (const key of ['sig', 'exp', 'ba_iat', 'ba_param', 'ba_pl']) query.delete(key)
	return c.json({
		destination: destination.host || destination.href,
		scopes: query.get('scope')?.split(' ') ?? [MCP_SCOPE],
		resume: current ? `${issuerPath}/oauth2/authorize?${query}` : null
	})
})

export async function authenticateMcp(request: Request, env: Bindings) {
	const url = new URL(request.url)
	const metadata = new URL(`${metadataPath}${resourcePath}`, url).href
	const challenge = `Bearer resource_metadata="${metadata}", scope="${MCP_SCOPE}"`
	const denied = (status: 401 | 403, error?: string) =>
		new Response(null, {
			status,
			headers: {
				'WWW-Authenticate': error ? `${challenge}, error="${error}"` : challenge,
				'Cache-Control': 'no-store'
			}
		})
	if (!request.headers.has('Authorization')) return denied(401)
	const auth = createAuth(env, url)
	if (!auth) return new Response('Sign-in is unavailable.', { status: 503 })
	try {
		const { sub, scope } = await oauthProviderResourceClient(auth)
			.getActions()
			.verifyAccessTokenRequest(request, {
				verifyOptions: {
					audience: new URL(resourcePath, url).href,
					typ: 'at+jwt',
					requiredClaims: ['sub', 'exp', 'azp']
				},
				requiredScopes: [MCP_SCOPE]
			})
		if (!sub) return denied(401, 'invalid_token')
		const [identity] = await createDb(env.DB)
			.select({ id: user.id, name: user.name })
			.from(user)
			.where(eq(user.id, sub))
		const scopes = typeof scope === 'string' ? scope.split(' ') : []
		return identity
			? { ...identity, write: scopes.includes(MCP_WRITE), studio: scopes.includes(MCP_STUDIO) }
			: denied(401, 'invalid_token')
	} catch (error) {
		if (isAPIError(error) && error.statusCode === 403) return denied(403, 'insufficient_scope')
		if (isAPIError(error) && error.statusCode === 401) return denied(401, 'invalid_token')
		throw error
	}
}
