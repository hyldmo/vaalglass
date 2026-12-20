import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { CircleAlert, X } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Button } from '../ui/button'
import { cn } from '../ui/cn'
import { Input } from '../ui/input'
import { panelClass } from '../ui/panel'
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
		<Button variant="outline" disabled={authPending} type="button" onClick={signOut}>
			Sign out
		</Button>
	) : account.data?.passwordSignInAvailable ? (
		<Button
			variant="outline"
			disabled={authPending}
			type="button"
			aria-expanded={authMode !== null}
			onClick={() => {
				setError('')
				setAuthMode(authMode ? null : 'sign-in')
			}}
		>
			Sign in
		</Button>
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
			<DialogBackdrop className="dialog-backdrop fixed inset-0 m-0 h-full w-full border-0 bg-[rgb(5_3_2_/_0.72)] p-0" />
			<DialogContent
				className={cn(
					panelClass,
					'frame account-panel fixed inset-0 m-auto grid h-fit w-[min(430px,calc(100vw_-_32px))] gap-4 text-ink'
				)}
			>
				<form
					className="settings grid content-start gap-[27px] [&_.toggle]:mt-[17px] [&_h2]:mb-[-6px] [&_h2]:border-b [&_h2]:border-b-outline [&_h2]:border-solid [&_h2]:pb-[19px]"
					key={authMode}
					onSubmit={signInWithPassword}
				>
					<DialogTitle>{authMode === 'sign-up' ? 'Create an account' : 'Sign in'}</DialogTitle>
					{error && (
						<p
							className="message error flex items-center gap-2 break-words border border-gold-dim border-solid bg-[#1d150e] px-[14px] py-[11px] text-[#f3e5c6] text-[#ffb0a7] text-[0.92rem] [&.error]:border-[#7d3127] [&.error]:bg-[#2a110d] [&.error]:text-[#ffc3bb] [&_svg]:shrink-0"
							role="alert"
						>
							<CircleAlert size={17} aria-hidden="true" /> {error}
						</p>
					)}
					<Input
						label="Username"
						size="lg"
						name="username"
						autoComplete="username"
						autoCapitalize="none"
						spellCheck={false}
						required
					/>
					<Input
						label="Password"
						size="lg"
						name="password"
						type="password"
						autoComplete={authMode === 'sign-up' ? 'new-password' : 'current-password'}
						required
					/>
					<Button variant="primary" type="submit" disabled={authPending}>
						{authMode === 'sign-up' ? 'Create account' : 'Sign in'}
					</Button>
				</form>
				<div className="header-actions flex flex-wrap items-center gap-3">
					{account.data?.steamSignInAvailable && (
						<Button variant="outline" type="button" disabled={authPending} onClick={signInWithSteam}>
							Sign in with Steam
						</Button>
					)}
					<Button
						variant="quiet"
						type="button"
						disabled={authPending}
						onClick={() => {
							setError('')
							setAuthMode(authMode === 'sign-up' ? 'sign-in' : 'sign-up')
						}}
					>
						{authMode === 'sign-up' ? 'Back to sign in' : 'Create an account'}
					</Button>
				</div>
				<DialogClose
					className="dialog-close absolute top-[14px] right-[14px] grid h-8 w-8 place-items-center text-muted hover:text-ink"
					aria-label="Close"
				>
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
