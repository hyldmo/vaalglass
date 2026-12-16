import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { CircleAlert, X } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { authClient } from './auth'
import { trpc } from './trpc'

export function useAccount({ oauthQuery, callbackURL }: { oauthQuery?: string; callbackURL?: string } = {}) {
	const utils = trpc.useUtils()
	const [error, setError] = useState('')
	const [authPending, setAuthPending] = useState(false)
	const [authMode, setAuthMode] = useState<'sign-in' | 'sign-up' | null>(null)

	const account = trpc.account.session.useQuery(undefined, { retry: false })
	const user = account.data?.user

	async function signInWithPassword(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		const form = new FormData(event.currentTarget)
		const credentials = {
			username: String(form.get('username') ?? '').trim(),
			password: String(form.get('password') ?? ''),
			...(oauthQuery ? { oauth_query: oauthQuery } : {})
		}
		setError('')
		setAuthPending(true)
		try {
			const { error } =
				authMode === 'sign-up'
					? await authClient.$fetch('/sign-up/username', {
							method: 'POST',
							body: credentials
						})
					: await authClient.signIn.username(credentials)
			if (error) throw new Error(error.message || 'Could not complete sign-in.')
			await utils.account.session.invalidate()
			setAuthMode(null)
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : 'Could not complete sign-in.')
		} finally {
			setAuthPending(false)
		}
	}

	async function signInWithSteam() {
		setError('')
		setAuthPending(true)
		try {
			const { error } = await authClient.steam.login({
				callbackURL: callbackURL ?? window.location.pathname,
				errorCallbackURL: window.location.pathname
			})
			if (error) throw new Error(error.message ?? 'Steam sign-in failed.')
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : 'Steam sign-in failed.')
		} finally {
			setAuthPending(false)
		}
	}

	async function signOut() {
		setError('')
		setAuthPending(true)
		try {
			const { error } = await authClient.signOut()
			if (error) throw new Error(error.message ?? 'Could not sign out.')
			await utils.account.session.invalidate()
			await Promise.all([utils.saved.list.reset(), utils.saved.get.reset()])
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : 'Could not sign out.')
		} finally {
			setAuthPending(false)
		}
	}

	const callbackError = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('error')

	const button = user ? (
		<button className="outline-button" disabled={authPending} type="button" onClick={signOut}>
			Sign out
		</button>
	) : account.data?.passwordSignInAvailable ? (
		<button
			className="outline-button"
			disabled={authPending}
			type="button"
			aria-expanded={authMode !== null}
			onClick={() => {
				setError('')
				setAuthMode(authMode ? null : 'sign-in')
			}}
		>
			Sign in
		</button>
	) : null
	const form = !user && authMode && (
		<Dialog
			open={authMode !== null}
			onOpenChange={open => {
				if (!open) {
					setError('')
					setAuthMode(null)
				}
			}}
		>
			<DialogBackdrop className="dialog-backdrop" />
			<DialogContent className="panel frame account-panel">
				<form className="settings" key={authMode} onSubmit={signInWithPassword}>
					<DialogTitle>{authMode === 'sign-up' ? 'Create an account' : 'Sign in'}</DialogTitle>
					{error && (
						<p className="message error" role="alert">
							<CircleAlert size={17} aria-hidden="true" /> {error}
						</p>
					)}
					<label className="field">
						Username
						<input
							name="username"
							autoComplete="username"
							autoCapitalize="none"
							spellCheck={false}
							required
						/>
					</label>
					<label className="field">
						Password
						<input
							name="password"
							type="password"
							autoComplete={authMode === 'sign-up' ? 'new-password' : 'current-password'}
							required
						/>
					</label>
					<button className="primary-button" type="submit" disabled={authPending}>
						{authMode === 'sign-up' ? 'Create account' : 'Sign in'}
					</button>
				</form>
				<div className="header-actions">
					{account.data?.steamSignInAvailable && (
						<button
							className="outline-button"
							type="button"
							disabled={authPending}
							onClick={signInWithSteam}
						>
							Sign in with Steam
						</button>
					)}
					<button
						className="quiet-button"
						type="button"
						disabled={authPending}
						onClick={() => {
							setError('')
							setAuthMode(authMode === 'sign-up' ? 'sign-in' : 'sign-up')
						}}
					>
						{authMode === 'sign-up' ? 'Back to sign in' : 'Create an account'}
					</button>
				</div>
				<DialogClose className="dialog-close" aria-label="Close">
					<X size={18} aria-hidden="true" />
				</DialogClose>
			</DialogContent>
		</Dialog>
	)
	return {
		user,
		button,
		form,
		error: error || (callbackError ? 'Steam could not complete sign-in. Please try again.' : '')
	}
}
