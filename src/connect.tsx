import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { useAccount } from './lib/account'
import { authClient } from './lib/auth'

export function meta() {
	return [{ title: 'Connect an app · Vaalglass' }]
}

type Connection = { destination: string; resume: string | null }

export default function Connect() {
	const { pathname, search } = useLocation()
	const oauthQuery = search.slice(1)
	const consent = pathname.endsWith('/consent')
	const { user, button, form, error: accountError } = useAccount({ oauthQuery, callbackURL: pathname + search })
	const [connection, setConnection] = useState<Connection>()
	const [error, setError] = useState('')
	const [busy, setBusy] = useState(false)

	useEffect(() => {
		const controller = new AbortController()
		fetch(`/api/mcp/connection${search}`, { signal: controller.signal })
			.then(async response => {
				if (!response.ok)
					throw new Error('This connection request is invalid or expired. Start again in your MCP client.')
				setConnection(await response.json())
			})
			.catch(cause => {
				if (!controller.signal.aborted) setError(cause.message)
			})
		return () => controller.abort()
	}, [search])

	async function decide(accept: boolean) {
		setBusy(true)
		setError('')
		try {
			const { error } = await authClient.$fetch('/oauth2/consent', {
				method: 'POST',
				body: { accept, oauth_query: oauthQuery }
			})
			if (error)
				throw new Error(error.message || 'Could not complete the connection. Start again in your MCP client.')
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : 'Could not complete the connection.')
			setBusy(false)
		}
	}

	return (
		<main className="page">
			<h1>{consent ? 'Allow account access' : 'Connect an app'}</h1>
			{(error || accountError) && (
				<p className="error" role="alert">
					{error || accountError}
				</p>
			)}
			{connection && (
				<section className="panel">
					<p>
						<strong>{connection.destination}</strong> requests read access to your saved builds and loot
						filters.
					</p>
					{user && <p>Signed in as {user.name}.</p>}
					<div className="actions">
						{consent && user ? (
							<>
								<button
									type="button"
									className="primary-button"
									disabled={busy}
									onClick={() => decide(true)}
								>
									Allow
								</button>
								<button
									type="button"
									className="outline-button"
									disabled={busy}
									onClick={() => decide(false)}
								>
									Deny
								</button>
							</>
						) : user && connection.resume ? (
							<a className="primary-button" href={connection.resume}>
								Continue
							</a>
						) : null}
						{button}
					</div>
					{form}
				</section>
			)}
		</main>
	)
}
