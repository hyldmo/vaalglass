import { type BetterAuthPlugin, betterAuth } from 'better-auth'
import { bearer } from 'better-auth/plugins/bearer'
import { deviceAuthorization } from 'better-auth/plugins/device-authorization'
import { username } from 'better-auth/plugins/username'
import { steamOpenID } from 'better-auth-steam'
import { z } from 'zod'

export type Bindings = { CACHE_REVISION?: string; CATALOG?: R2Bucket } & Pick<Env, 'DB'> &
	Partial<Pick<Env, 'BETTER_AUTH_SECRET' | 'BETTER_AUTH_URL' | 'STEAM_API_KEY' | 'GITHUB_TOKEN'>>

export const HELPER_CLIENT_ID = 'vaalglass-helper'

const credentials = z.object({
	username: z.string(),
	password: z.string()
})

const usernameSignUp = {
	id: 'username-sign-up',
	async onRequest(request, ctx) {
		const url = new URL(request.url)
		const authPath = new URL(ctx.baseURL).pathname
		if (request.method !== 'POST' || url.pathname !== `${authPath}/sign-up/username`) return
		if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
			return {
				response: Response.json({ message: 'Expected application/json.' }, { status: 415 })
			}
		}
		const input = credentials.safeParse(await request.json().catch(() => null))
		if (!input.success) {
			return {
				response: Response.json({ message: 'Enter a username and password.' }, { status: 400 })
			}
		}

		// Better Auth requires an email for credential accounts.
		url.pathname = `${authPath}/sign-up/email`
		const headers = new Headers(request.headers)
		headers.delete('Content-Length')
		return {
			request: new Request(url, {
				method: 'POST',
				headers,
				body: JSON.stringify({
					...input.data,
					name: input.data.username,
					email: `${crypto.randomUUID()}@password.vaalglass.invalid`
				})
			})
		}
	}
} satisfies BetterAuthPlugin

/** The URL Better Auth runs at, or null when sign-in is off for this request. Cheaper than createAuth. */
export function authURL(env: Bindings, request: URL) {
	const local = ['localhost', '127.0.0.1', '[::1]'].includes(request.hostname)
	const baseURL = env.BETTER_AUTH_URL || (local ? request.origin : undefined)
	if (!(baseURL && env.BETTER_AUTH_SECRET)) return null
	return URL.parse(baseURL)?.origin === request.origin ? baseURL : null
}

export function createAuth(env: Bindings, request: URL) {
	const baseURL = authURL(env, request)
	if (!baseURL) return null

	return betterAuth({
		appName: 'Vaalglass',
		database: env.DB,
		secret: env.BETTER_AUTH_SECRET,
		baseURL,
		emailAndPassword: { enabled: true },
		disabledPaths: ['/sign-in/email', '/sign-up/email'],
		rateLimit: { enabled: true, storage: 'database' },
		advanced: { ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
		plugins: [
			username({ displayUsername: false }),
			usernameSignUp,
			// The Vaalglass Helper signs in with a device code and then sends its session token as a bearer token.
			deviceAuthorization({ validateClient: id => id === HELPER_CLIENT_ID, verificationUri: '/helper' }),
			bearer(),
			...(env.STEAM_API_KEY ? [steamOpenID({ apiKey: env.STEAM_API_KEY })] : [])
		]
	})
}
