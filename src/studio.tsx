import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@ui-sdk/react/dialog'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Radio, RadioGroup } from '@ui-sdk/react/radio'
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectItemIndicator,
	SelectLabel,
	SelectTrigger,
	SelectValue
} from '@ui-sdk/react/select'
import {
	ArrowDownToLine,
	Check,
	ChevronDown,
	CircleAlert,
	CodeXml,
	Copy,
	LogIn,
	LogOut,
	Save,
	SlidersHorizontal,
	Trash2,
	Upload,
	X
} from 'lucide-react'
import { type CSSProperties, type FormEvent, type ReactNode, useState } from 'react'
import keywords from '../workers/src/data/poe2-keywords.json'
import starterThemes from '../workers/src/data/starter-themes.json'
import { authClient } from './lib/auth'
import { trpc } from './lib/trpc'
import { Navigation } from './navigation'

export function meta() {
	return [
		{ title: 'Vaalglass · PoE 2 filter studio' },
		{
			name: 'description',
			content: 'Build, theme, and validate a Path of Exile 2 loot filter in your browser.'
		}
	]
}

function titleCase(text: string) {
	return text
		.toLowerCase()
		.replaceAll('-', ' ')
		.replace(/\b\w/g, letter => letter.toUpperCase())
}

function downloadFilter(text: string, filename: string) {
	const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
	const link = document.createElement('a')
	link.href = url
	link.download = `${filename.replace(/[^\w .-]/g, '_') || 'vaalglass'}.filter`
	link.click()
	setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const rgba = ({ r, g, b, a }: { r: number; g: number; b: number; a: number }) => `rgb(${r} ${g} ${b} / ${a / 255})`

function Choice({
	label,
	value,
	onChange,
	items,
	description,
	children
}: {
	label: string
	value: string
	onChange: (value: string) => void
	items: { value: string; label: string }[]
	description?: string
	children?: ReactNode
}) {
	return (
		<Select items={items} value={value} onValueChange={next => next && onChange(next)}>
			<div className="field">
				<SelectLabel>{label}</SelectLabel>
				<SelectTrigger className="trigger">
					<SelectValue />
					{children}
					<ChevronDown size={16} aria-hidden="true" />
				</SelectTrigger>
				{description && <span className="helper">{description}</span>}
			</div>
			<SelectContent className="options" sideOffset={6}>
				{items.map(item => (
					<SelectItem key={item.value} value={item.value}>
						{item.label}
						<SelectItemIndicator>
							<Check size={15} aria-hidden="true" />
						</SelectItemIndicator>
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	)
}

function Line({ text }: { text: string }) {
	const body = text.trimStart()
	const word = body.split(/\s/, 1)[0]
	if (word.startsWith('#')) return <span className="line comment">{text}</span>
	return (
		<span className="line">
			{text.slice(0, text.length - body.length)}
			<span className={/^(Show|Hide|Minimal|Continue|Import)$/.test(word) ? 'keyword' : undefined}>{word}</span>
			<span className={body.slice(word.length).trimStart().startsWith('#') ? 'comment' : 'value'}>
				{body.slice(word.length)}
			</span>
		</span>
	)
}

export default function Studio() {
	const [source, setSource] = useState<'neversink' | 'local'>('neversink')
	const [strictness, setStrictness] = useState('4-VERY-STRICT')
	const [style, setStyle] = useState('NORMAL')
	const [theme, setTheme] = useState('obsidian_neon')
	const [customTheme, setCustomTheme] = useState('')
	const [consoleSafe, setConsoleSafe] = useState(false)
	const [local, setLocal] = useState('')
	const [fileName, setFileName] = useState('')
	const [name, setName] = useState('')
	const [notice, setNotice] = useState('')
	const [error, setError] = useState('')
	const [authPending, setAuthPending] = useState(false)
	const [authMode, setAuthMode] = useState<'sign-in' | 'sign-up' | null>(null)

	const account = trpc.account.session.useQuery(undefined, { retry: false })
	const user = account.data?.user
	const preview = trpc.filter.preview.useMutation()
	const utils = trpc.useUtils()
	const library = trpc.saved.list.useQuery(undefined, {
		enabled: Boolean(user)
	})
	const save = trpc.saved.create.useMutation({
		onSuccess: () => utils.saved.list.invalidate()
	})
	const remove = trpc.saved.remove.useMutation({
		onSuccess: () => utils.saved.list.invalidate()
	})

	const result = preview.data
	const currentTheme = starterThemes.themes.find(entry => entry.id === theme)
	const filterSource = source === 'neversink' ? `neversink:${strictness}:${style}` : local

	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		setError('')
		setNotice('')
		preview.mutate(
			{
				filter_source: filterSource,
				theme: theme === 'custom' ? customTheme : theme,
				console_safe: consoleSafe
			},
			{
				onSuccess: output =>
					setName(
						`${source === 'neversink' ? titleCase(strictness.slice(2)) : fileName.replace(/\.filter$/i, '') || 'Custom'} - ${output.theme_name}`
					)
			}
		)
	}

	async function signInWithPassword(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		const form = new FormData(event.currentTarget)
		const credentials = {
			username: String(form.get('username') ?? '').trim(),
			password: String(form.get('password') ?? '')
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
				callbackURL: '/',
				errorCallbackURL: '/'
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

	async function downloadSaved(id: string) {
		setError('')
		try {
			const saved = await utils.saved.get.fetch({ id })
			downloadFilter(saved.text, saved.name)
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : 'Could not download the saved filter.')
		}
	}

	async function copyEndpoint() {
		setError('')
		const endpoint = new URL('/mcp', window.location.href).href
		try {
			await navigator.clipboard.writeText(endpoint)
			setNotice(`Copied ${endpoint}`)
		} catch {
			setNotice(endpoint)
		}
	}

	const callbackError = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('error')
	const activeError =
		error ||
		preview.error?.message ||
		save.error?.message ||
		remove.error?.message ||
		library.error?.message ||
		(callbackError ? 'Steam could not complete sign-in. Please try again.' : '')

	return (
		<>
			<Navigation>
				<div className="header-actions">
					<button className="quiet-button" type="button" onClick={copyEndpoint}>
						<Copy size={15} aria-hidden="true" /> MCP URL
					</button>
					{user ? (
						<button className="outline-button" disabled={authPending} type="button" onClick={signOut}>
							<LogOut size={15} aria-hidden="true" /> Sign out
						</button>
					) : account.data?.passwordSignInAvailable ? (
						<Dialog
							open={authMode !== null}
							onOpenChange={open => {
								setError('')
								setAuthMode(open ? 'sign-in' : null)
							}}
						>
							<DialogTrigger className="outline-button" disabled={authPending}>
								<LogIn size={15} aria-hidden="true" /> Sign in
							</DialogTrigger>
							<DialogBackdrop className="dialog-backdrop" />
							<DialogContent className="panel frame account-panel">
								<form className="settings" key={authMode} onSubmit={signInWithPassword}>
									<DialogTitle>
										{authMode === 'sign-up' ? 'Create an account' : 'Sign in'}
									</DialogTitle>
									{error && (
										<p className="message error" role="alert">
											<CircleAlert size={17} aria-hidden="true" />
											{error}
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
					) : null}
				</div>
			</Navigation>

			<main className="studio">
				<h1 className="sr-only">Loot filter studio</h1>

				<div aria-live="polite">
					{notice && <p className="message">{notice}</p>}
					{activeError && (
						<p className="message error">
							<CircleAlert size={17} aria-hidden="true" />
							{activeError}
						</p>
					)}
				</div>

				<div className="studio-grid">
					<form className="panel frame settings" onSubmit={submit}>
						<h2>
							<SlidersHorizontal size={19} aria-hidden="true" /> Filter setup
						</h2>

						<Field className="field">
							<FieldLabel>Base filter</FieldLabel>
							<SegmentedControl
								className="segmented"
								value={source}
								onValueChange={value => value && setSource(value === 'local' ? 'local' : 'neversink')}
							>
								<SegmentedControlIndicator />
								<SegmentedControlItem value="neversink">NeverSink</SegmentedControlItem>
								<SegmentedControlItem value="local">
									<Upload size={16} aria-hidden="true" /> Upload or paste
								</SegmentedControlItem>
							</SegmentedControl>
						</Field>

						{source === 'neversink' ? (
							<>
								<Field className="field">
									<div className="field-head">
										<FieldLabel>Strictness</FieldLabel>
										<output>
											{strictness[0]} · {titleCase(strictness.slice(2))}
										</output>
									</div>
									<RadioGroup
										className="diamonds"
										value={strictness}
										onValueChange={value => value && setStrictness(value)}
									>
										{keywords.strictness_levels.map(value => (
											<Radio
												key={value}
												value={value}
												aria-label={`${value[0]} · ${titleCase(value.slice(2))}`}
											>
												<span aria-hidden="true">{value[0]}</span>
											</Radio>
										))}
									</RadioGroup>
								</Field>
								<Choice
									label="Base style"
									value={style}
									onChange={setStyle}
									items={keywords.neversink_styles.map(value => ({ value, label: titleCase(value) }))}
								/>
							</>
						) : (
							<>
								<label className="file-button outline-button">
									<Upload size={15} aria-hidden="true" /> {fileName || 'Choose .filter file'}
									<input
										className="sr-only"
										type="file"
										accept=".filter,.txt,text/plain"
										onChange={async event => {
											const file = event.target.files?.[0]
											if (!file) return
											try {
												setLocal(await file.text())
												setFileName(file.name)
											} catch {
												setError('Could not read the selected filter file.')
											}
										}}
									/>
								</label>
								<label className="field">
									Filter text
									<textarea
										required
										value={local}
										onChange={event => setLocal(event.target.value)}
										rows={4}
										placeholder="Show…"
									/>
								</label>
							</>
						)}

						<Choice
							label="Theme"
							value={theme}
							onChange={setTheme}
							items={[
								...starterThemes.themes.map(({ id, name }) => ({ value: id, label: name })),
								{ value: 'custom', label: 'Custom theme' }
							]}
							description={currentTheme?.tagline}
						>
							{currentTheme && (
								<span className="swatches" aria-hidden="true">
									{currentTheme.rules.slice(0, 3).map(rule => (
										<i
											key={rule.id}
											style={{
												background: rgba(rule.background),
												borderColor: rgba(rule.border)
											}}
										/>
									))}
								</span>
							)}
						</Choice>
						{theme === 'custom' && (
							<label className="field">
								Theme JSON or HTTPS URL
								<textarea
									required
									value={customTheme}
									onChange={event => setCustomTheme(event.target.value)}
									rows={4}
								/>
							</label>
						)}

						<label className="toggle">
							<Checkbox
								checked={consoleSafe}
								onCheckedChange={checked => setConsoleSafe(checked === true)}
							>
								<CheckboxIndicator>
									<Check size={14} aria-hidden="true" />
								</CheckboxIndicator>
							</Checkbox>
							<span>
								<strong>Console-compatible sounds</strong>
								<small>Replace PC-only audio with built-in game sounds.</small>
							</span>
						</label>

						<button className="forge-button" type="submit" disabled={preview.isPending}>
							{preview.isPending ? 'Building…' : 'Build filter'}
						</button>
					</form>

					<section
						className="panel frame output"
						aria-busy={preview.isPending}
						aria-labelledby="preview-title"
					>
						<div className="output-header">
							<h2 id="preview-title">
								<CodeXml size={19} aria-hidden="true" /> Filter preview
							</h2>
							{result && (
								<button
									className="outline-button"
									type="button"
									onClick={() => downloadFilter(result.patched_text, name)}
								>
									<ArrowDownToLine size={16} aria-hidden="true" /> Download
								</button>
							)}
						</div>
						{result ? (
							<>
								<div className="stats">
									<span className={result.validation.valid ? 'valid' : 'invalid'}>
										{result.validation.valid ? (
											<Check size={16} aria-hidden="true" />
										) : (
											<CircleAlert size={16} aria-hidden="true" />
										)}
										{result.validation.valid
											? 'Syntax valid'
											: `${result.validation.error_count} errors`}
									</span>
									<span>{result.validation.block_count.toLocaleString()} blocks</span>
									<span>{result.total_patched.toLocaleString()} themed</span>
								</div>
								{/* biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need to scroll the preview. */}
								<pre className="code" tabIndex={0} role="region" aria-label="Filter code">
									<code>
										{result.preview_snippet
											.split(/\r?\n/)
											.map((text, index) => ({ text, number: index + 1 }))
											.map(line => (
												<Line key={line.number} text={line.text} />
											))}
									</code>
								</pre>
								{(result.validation.issues.length > 0 || result.warnings.length > 0) && (
									<details className="diagnostics" open={!result.validation.valid || undefined}>
										<summary>
											Filter diagnostics (
											{result.validation.issues.length + result.warnings.length})
										</summary>
										<ul>
											{result.validation.issues.map(issue => (
												<li key={`${issue.line}:${issue.message}`}>
													Line {issue.line} · {issue.message}
												</li>
											))}
											{result.warnings.map(warning => (
												<li key={warning}>{warning}</li>
											))}
										</ul>
									</details>
								)}
								{user && (
									<form
										className="save-form"
										onSubmit={event => {
											event.preventDefault()
											save.mutate(
												{ name, text: result.patched_text },
												{ onSuccess: () => setNotice('Filter saved.') }
											)
										}}
									>
										<label className="field">
											Save to your filters
											<input
												required
												value={name}
												onChange={event => setName(event.target.value)}
											/>
										</label>
										<button className="outline-button" type="submit" disabled={save.isPending}>
											<Save size={16} aria-hidden="true" /> Save
										</button>
									</form>
								)}
							</>
						) : (
							<>
								<div className="drops-head">
									<h3>{currentTheme?.name ?? 'Custom theme'}</h3>
									<span>Sample drops</span>
								</div>
								<div className="ground">
									{currentTheme ? (
										currentTheme.rules.map(rule => (
											<span
												key={rule.id}
												className="drop"
												style={
													{
														'--size': rule.font_size,
														'--text': rgba(rule.text),
														'--edge': rgba(rule.border),
														'--fill': rgba(rule.background)
													} as CSSProperties
												}
											>
												{titleCase(rule.sample_item)}
											</span>
										))
									) : (
										<p>Build the filter to see your custom theme in its rules.</p>
									)}
								</div>
								<div className="ornament" aria-hidden="true">
									<i />
								</div>
								<p className="hint">
									{preview.isPending
										? 'Building your filter…'
										: 'Build the filter to check its rules and download it.'}
								</p>
							</>
						)}
					</section>
				</div>

				{user && (
					<section className="panel frame saved">
						<h2>
							<Save size={18} aria-hidden="true" /> Saved filters
						</h2>
						{library.isPending ? (
							<p>Loading…</p>
						) : !library.data?.length ? (
							<p>Save a built filter to find it here.</p>
						) : (
							<ul>
								{library.data.map(item => (
									<li key={item.id}>
										<strong>{item.name}</strong>
										<div className="header-actions">
											<button
												className="quiet-button"
												type="button"
												aria-label={`Download ${item.name}`}
												onClick={() => downloadSaved(item.id)}
											>
												<ArrowDownToLine size={17} aria-hidden="true" />
											</button>
											<button
												className="quiet-button"
												type="button"
												aria-label={`Delete ${item.name}`}
												disabled={remove.isPending}
												onClick={() => remove.mutate({ id: item.id })}
											>
												<Trash2 size={17} aria-hidden="true" />
											</button>
										</div>
									</li>
								))}
							</ul>
						)}
					</section>
				)}

				<footer>
					<a href="https://github.com/hyldmo/vaalglass">Source code</a>
					<div className="ornament" aria-hidden="true">
						<i />
					</div>
					<a className="text-right" href="https://github.com/NeverSinkDev/NeverSink-Filter-for-PoE2">
						NeverSink filters
					</a>
				</footer>
			</main>
		</>
	)
}
