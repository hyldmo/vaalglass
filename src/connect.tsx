import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { useAccount } from './lib/account'
import { authClient } from './lib/auth'
import { Button, buttonClass } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Page } from './ui/page'
import { Panel } from './ui/panel'

export function meta() {
	return [{ title: 'Connect an app · Vaalglass' }]
}

type Connection = { destination: string; resume: string | null; scopes: string[]; query: string }

export default function Connect() {
	const { pathname, search } = useLocation()
	const oauthQuery = search.slice(1)
	const consent = pathname.endsWith('/consent')
	const { user, button, form, error: accountError } = useAccount({ oauthQuery, callbackURL: pathname + search })
	const [details, setConnection] = useState<Connection>()
	const connection = details?.query === search ? details : undefined
	const [allowed, setAllowed] = useState<string[]>([])
	const [error, setError] = useState('')
	const [busy, setBusy] = useState(false)

	useEffect(() => {
		const controller = new AbortController()
		fetch(`/api/mcp/connection${search}`, { signal: controller.signal })
			.then(async response => {
				if (!response.ok)
					throw new Error('This connection request is invalid or expired. Start again in your MCP client.')
				const result = (await response.json()) as Omit<Connection, 'query'>
				if (!controller.signal.aborted) {
					setAllowed([])
					setConnection({ ...result, query: search })
				}
			})
			.catch(cause => {
				if (!controller.signal.aborted) setError(cause.message)
			})
		return () => controller.abort()
	}, [search])

	async function decide(accept: boolean) {
		if (!connection) return
		const scope = connection.scopes
			.filter(s => s === 'mcp:read' || s === 'offline_access' || allowed.includes(s))
			.join(' ')
		setBusy(true)
		setError('')
		try {
			const { error } = await authClient.$fetch('/oauth2/consent', {
				method: 'POST',
				body: { accept, oauth_query: oauthQuery, ...(accept && { scope }) }
			})
			if (error)
				throw new Error(error.message || 'Could not complete the connection. Start again in your MCP client.')
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : 'Could not complete the connection.')
			setBusy(false)
		}
	}

	return (
		<Page>
			<h1>{consent ? 'Allow account access' : 'Connect an app'}</h1>
			{(error || accountError) && (
				<p className="error text-[#ffb0a7]" role="alert">
					{error || accountError}
				</p>
			)}
			{connection && (
				<Panel>
					<p>
						<strong>{connection.destination}</strong> requests read access to your saved builds and loot
						filters.
					</p>
					{user && <p>Signed in as {user.name}.</p>}
					{connection.scopes.includes('offline_access') && (
						<p>The app can refresh access while you are away.</p>
					)}
					{consent &&
						user &&
						[
							[
								'mcp:write',
								'Create, replace and delete saved builds and filters. Connected PCs can sync changes.'
							],
							[
								'mcp:studio',
								'Read your synced Studio draft, baseline, helper activity, settings and latest price check.'
							]
						].map(
							([scope, label]) =>
								connection.scopes.includes(scope) && (
									<label key={scope} className="flex items-center gap-2">
										<Checkbox
											checked={allowed.includes(scope)}
											onChange={checked =>
												setAllowed(old =>
													checked ? [...old, scope] : old.filter(s => s !== scope)
												)
											}
										/>
										{label}
									</label>
								)
						)}
					{allowed.length === 2 && (
						<p>
							With both permissions the app can also update your synced draft, disconnect helper sessions
							and send copied items to StashSage for price checks.
						</p>
					)}
					<div className="actions">
						{consent && user ? (
							<>
								<Button
									type="button"
									variant="primary"
									disabled={busy || !connection.scopes.includes('mcp:read')}
									onClick={() => decide(true)}
								>
									{allowed.includes('mcp:write') ? 'Allow changes' : 'Allow read access'}
								</Button>
								<Button type="button" variant="outline" disabled={busy} onClick={() => decide(false)}>
									Deny
								</Button>
							</>
						) : user && connection.resume ? (
							<a className={buttonClass.primary} href={connection.resume}>
								Continue
							</a>
						) : null}
						{button}
					</div>
					{form}
				</Panel>
			)}
		</Page>
	)
}
