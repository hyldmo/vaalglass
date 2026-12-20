import { Check, Copy, Download, Unlink, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { useAccount } from './lib/account'
import { authClient } from './lib/auth'
import { trpc } from './lib/trpc'
import { badgeClass } from './ui/badge'
import { Button, buttonClass } from './ui/button'
import { cn } from './ui/cn'
import { Input } from './ui/input'
import { Page } from './ui/page'
import { Panel } from './ui/panel'

export function meta() {
	return [{ title: 'Integrations · Vaalglass' }]
}

const DOWNLOAD = '/api/helper/download'

function describe(error: { message?: string; error_description?: string } | null, fallback: string) {
	return error?.error_description || error?.message || fallback
}

export default function Integrations() {
	const { user, button, form, error } = useAccount()
	const [userCode] = useState(() =>
		typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('user_code')
	)
	return (
		<Page>
			<h1>Integrations</h1>
			<div className="actions">
				{user && <span className="muted text-muted">{user.name}</span>}
				{button}
			</div>
			{error && (
				<p className="error text-[#ffb0a7]" role="alert">
					{error}
				</p>
			)}
			{form}
			{userCode && <Approve key={user?.id} userCode={userCode} signedIn={Boolean(user)} />}
			<McpConnection />
			<Panel>
				<h2>Desktop helper</h2>
				<p>
					Writes your saved loot filters and builds into Path of Exile 2 and Path of Building on Windows. It
					also saves the filters and builds on that PC to your account, including the online filters the game
					synced, so you can open them on any computer. Press F7 in the game to price the rewards in an open
					Runeshape Combinations panel. Turn this off with In-game panels in the tray menu.
				</p>
				<p>
					The helper also sends map visits and deaths to your account for{' '}
					<Link to="/mapping?tab=runs">Map runs</Link>. Enable Price rares and check Waystones in the tray to
					see warnings with F7. This replaces the clipboard with the hovered item's text. Waystone checks stay
					on your PC.
				</p>
				<div className="actions">
					<a className={buttonClass.primary} href={DOWNLOAD}>
						<Download size={15} aria-hidden="true" /> Download for Windows
					</a>
				</div>
			</Panel>
			{user && <Connected key={user.id} />}
		</Page>
	)
}

function McpConnection() {
	const [url, setUrl] = useState('')
	const [notice, setNotice] = useState('')
	useEffect(() => setUrl(new URL('/mcp', window.location.origin).href), [])

	async function copy() {
		try {
			await navigator.clipboard.writeText(url)
			setNotice('MCP URL copied.')
		} catch {
			setNotice('Select the URL to copy it.')
		}
	}

	return (
		<Panel>
			<h2>ChatGPT and other MCP clients</h2>
			<p>
				Add Vaalglass as a custom MCP server with OAuth to use the builds and loot filters saved to your
				account.
			</p>
			<Input label="MCP URL" size="lg" type="url" readOnly value={url} />
			<div className="actions">
				<Button variant="outline" type="button" onClick={copy} disabled={!url}>
					<Copy size={15} aria-hidden="true" /> Copy MCP URL
				</Button>
				{notice && <span role="status">{notice}</span>}
			</div>
		</Panel>
	)
}

function Approve({ userCode, signedIn }: { userCode: string; signedIn: boolean }) {
	const [status, setStatus] = useState('')
	const [error, setError] = useState('')
	const [busy, setBusy] = useState(false)

	useEffect(() => {
		if (!signedIn) return
		// Opening the code while signed in claims it for this account, which approval requires.
		authClient
			.$fetch<{ status: string }>('/device', { query: { user_code: userCode } })
			.then(({ data, error }) =>
				error ? setError(describe(error, 'This code is not valid.')) : setStatus(data.status)
			)
	}, [signedIn, userCode])

	async function decide(action: 'approve' | 'deny') {
		setBusy(true)
		setError('')
		const { error } = await authClient.$fetch(`/device/${action}`, { method: 'POST', body: { userCode } })
		setBusy(false)
		if (error) setError(describe(error, 'Could not answer the helper.'))
		else setStatus(action === 'approve' ? 'approved' : 'denied')
	}

	return (
		<Panel>
			<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
				<h2>Connect this PC</h2>
				<code className={cn(badgeClass, 'num tabular-nums')}>{userCode}</code>
			</div>
			{error ? (
				<p className="error text-[#ffb0a7]" role="alert">
					{error}
				</p>
			) : !signedIn ? (
				<p>Sign in to connect the helper.</p>
			) : status === 'pending' ? (
				<>
					<p>Approve only if you just started Vaalglass Helper on your own PC.</p>
					<div className="actions">
						<Button type="button" variant="primary" disabled={busy} onClick={() => decide('approve')}>
							<Check size={15} aria-hidden="true" /> Approve
						</Button>
						<Button type="button" variant="quiet" disabled={busy} onClick={() => decide('deny')}>
							<X size={15} aria-hidden="true" /> Deny
						</Button>
					</div>
				</>
			) : status === 'approved' ? (
				<p role="status">Connected. Your saved filters and builds reach the PC within a few seconds.</p>
			) : status === 'denied' ? (
				<p role="status">Denied.</p>
			) : null}
		</Panel>
	)
}

function Connected() {
	const sessions = trpc.helper.sessions.useQuery(undefined, { refetchInterval: 10_000 })
	const disconnect = trpc.helper.disconnect.useMutation({ onSuccess: () => sessions.refetch() })
	return (
		<Panel>
			<h2>Connected PCs</h2>
			{sessions.error && (
				<p className="error text-[#ffb0a7]" role="alert">
					{sessions.error.message}
				</p>
			)}
			{disconnect.error && (
				<p className="error text-[#ffb0a7]" role="alert">
					{disconnect.error.message}
				</p>
			)}
			{sessions.data?.length === 0 && <p className="muted text-muted">None yet.</p>}
			{sessions.data?.map(session => (
				<div
					key={session.id}
					className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]"
				>
					<span>Connected {new Date(session.createdAt).toLocaleString()}</span>
					<Button
						type="button"
						variant="quiet"
						disabled={disconnect.isPending}
						onClick={() => disconnect.mutate({ id: session.id })}
					>
						<Unlink size={15} aria-hidden="true" /> Disconnect
					</Button>
				</div>
			))}
		</Panel>
	)
}
