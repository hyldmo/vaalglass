import { Check, Copy, Radio, RefreshCw, ShieldCheck, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { gameState, type LogState, readGameConfig, readLogFile } from '../../workers/src/companion/game'
import { hiddenCharacters as HIDDEN, useBuild } from '../lib/build'
import { trpc } from '../lib/trpc'

type Picker = (options: {
	types: { description: string; accept: Record<string, string[]> }[]
}) => Promise<FileSystemFileHandle[]>
type Handle = FileSystemFileHandle & {
	queryPermission?: (descriptor: { mode: 'read' }) => Promise<PermissionState>
	requestPermission?: (descriptor: { mode: 'read' }) => Promise<PermissionState>
}
export type Source = { handle: Handle } | { file: File }
interface Log {
	source: Source
	state: LogState
	offset: number
	fingerprint: string
	name: string
	read: Date
	note?: string
}

export async function open(source: Source) {
	if ('file' in source) return source.file
	const { handle } = source
	if (
		(await handle.queryPermission?.({ mode: 'read' })) !== 'granted' &&
		(await handle.requestPermission?.({ mode: 'read' })) === 'denied'
	) {
		throw new DOMException('Permission denied', 'NotAllowedError')
	}
	return handle.getFile()
}

export function explain(error: unknown) {
	const name = error instanceof DOMException ? error.name : ''
	if (name === 'NotAllowedError') return 'Read access was withdrawn. Choose the file again.'
	if (name === 'NotFoundError') return 'File was moved or deleted. Choose it again.'
	if (name === 'NotReadableError') return 'File changed on disk. Choose it again to refresh.'
	return error instanceof Error ? error.message : String(error)
}

export function FileButton({
	label,
	accept,
	onChoose,
	onError
}: {
	label: string
	accept: string
	onChoose: (source: Source) => void
	onError: (error: unknown) => void
}) {
	const input = useRef<HTMLInputElement>(null)
	async function choose() {
		const picker = (window as Window & { showOpenFilePicker?: Picker }).showOpenFilePicker
		if (!picker) return input.current?.click()
		try {
			const [handle] = await picker({ types: [{ description: label, accept: { 'text/plain': [accept] } }] })
			onChoose({ handle })
		} catch (error) {
			if (!(error instanceof DOMException && error.name === 'AbortError')) onError(error)
		}
	}
	return (
		<>
			<button type="button" className="outline-button" onClick={choose}>
				<Upload size={15} aria-hidden="true" /> {label}
			</button>
			<input
				ref={input}
				type="file"
				accept={accept}
				hidden
				onChange={event => {
					const file = event.currentTarget.files?.[0]
					event.currentTarget.value = ''
					if (file) onChoose({ file })
				}}
			/>
		</>
	)
}

export function meta() {
	return [{ title: 'Game files · Vaalglass' }]
}

export default function Game() {
	const [log, setLog] = useState<Log | null>(null)
	const [logError, setLogError] = useState('')
	const [config, setConfig] = useState<{ source: Source; summary: ReturnType<typeof readGameConfig> } | null>(null)
	const [configError, setConfigError] = useState('')
	const [copied, setCopied] = useState(false)
	const { setCharacters } = useBuild()
	const session = trpc.account.session.useQuery(undefined, { retry: false })
	// The Vaalglass Helper keeps this current. A file chosen on this page takes its place.
	const live = trpc.helper.game.useQuery(undefined, {
		enabled: Boolean(session.data?.user),
		refetchInterval: 10_000
	}).data
	const liveAt = live && new Date(live.updated_at).toLocaleString()
	// Names you marked as not yours, kept in this browser. The first remaining character is the current one.
	const [hidden, setHidden] = useState<string[]>(() => JSON.parse(localStorage.getItem(HIDDEN) ?? '[]'))
	function hide(names: string[]) {
		localStorage.setItem(HIDDEN, JSON.stringify(names))
		setHidden(names)
	}
	const read = log ? gameState(log.state) : (live?.game ?? null)
	const snapshot = read && {
		...read,
		characters: read.characters.filter(({ name }) => !hidden.includes(name)),
		runs: read.runs?.map(run => ({ ...run, deaths: run.deaths.filter(({ name }) => !hidden.includes(name)) }))
	}
	const character = snapshot?.characters[0]
	const settings = config?.summary ?? live?.config ?? null

	async function readLog(source: Source, previous: Log | null) {
		try {
			const file = await open(source)
			const current = await readLogFile(file, previous ?? undefined)
			setCharacters(gameState(current.state).characters)
			setLog({
				source,
				...current,
				name: file.name,
				read: new Date(),
				note: current.rotated ? 'Log rotated · rebuilt from start.' : undefined
			})
			setLogError('')
			setCopied(false)
		} catch (error) {
			setLogError(explain(error))
		}
	}

	async function readConfig(source: Source) {
		try {
			const file = await open(source)
			if (file.size > 1024 * 1024) throw new Error('File too large for a game config.')
			setConfig({ source, summary: readGameConfig(await file.text()) })
			setConfigError('')
			setCopied(false)
		} catch (error) {
			setConfigError(explain(error))
		}
	}

	return (
		<main className="page">
			<h1>Game files</h1>
			<div className="table-head">
				{live ? (
					<span className="badge">
						<Radio size={14} aria-hidden="true" /> Vaalglass Helper · updated {liveAt}
					</span>
				) : (
					<span className="badge">
						<ShieldCheck size={14} aria-hidden="true" /> Local only · never uploaded
					</span>
				)}
				{(snapshot || settings) && (
					<button
						type="button"
						className="outline-button"
						onClick={async () => {
							await navigator.clipboard.writeText(
								JSON.stringify({ game: snapshot, config: settings }, null, 2)
							)
							setCopied(true)
						}}
					>
						{copied ? (
							<>
								<Check size={15} aria-hidden="true" /> Snapshot copied
							</>
						) : (
							<>
								<Copy size={15} aria-hidden="true" /> Copy JSON snapshot
							</>
						)}
					</button>
				)}
			</div>

			<div className="grid">
				<section className="panel" aria-live="polite">
					<div className="table-head">
						<h2>Client log</h2>
						{log && (
							<button type="button" className="quiet-button" onClick={() => readLog(log.source, log)}>
								<RefreshCw size={14} aria-hidden="true" /> Refresh
							</button>
						)}
					</div>
					<p className="muted text-sm">
						Vaalglass sets your active build to your character's level in the game. Upgrade searches and
						damage then use the level you play at. It follows your newest character with the same class as
						the build.
					</p>
					{!snapshot && <code className="file-hint">…/Path of Exile 2/logs/Client.txt</code>}
					<div className="actions">
						<FileButton
							label={log ? 'Switch Client.txt' : 'Choose Client.txt'}
							accept=".txt"
							onChoose={source => readLog(source, null)}
							onError={error => setLogError(explain(error))}
						/>
					</div>
					{logError && (
						<p role="alert" className="error">
							{logError}
							{log && ` (${log.read.toLocaleTimeString()})`}
						</p>
					)}
					{log?.note && <p className="meta-strip">{log.note}</p>}
					{snapshot && (
						<dl className="kv-dl">
							<dt className="muted">Character</dt>
							<dd>
								{character ? (
									<>
										{character.name} · Lv {character.level} {character.class}{' '}
										<button
											type="button"
											className="quiet-button"
											onClick={() => hide([...hidden, character.name])}
										>
											Not mine
										</button>
									</>
								) : (
									<span className="muted">Shows after your first death and checkpoint respawn</span>
								)}
								{hidden.length > 0 && (
									<button type="button" className="quiet-button" onClick={() => hide([])}>
										Restore {hidden.length} hidden
									</button>
								)}
							</dd>
							<dt className="muted">Area</dt>
							<dd>
								{snapshot.area
									? `${snapshot.area.name}${snapshot.area.level ? ` · Lv ${snapshot.area.level}` : ''} · ${snapshot.area.entered_at}`
									: '—'}
							</dd>
							<dt className="muted">Deaths</dt>
							<dd>{character?.deaths ?? '—'}</dd>
							<dt className="muted">AFK</dt>
							<dd>{snapshot.afk === null ? '—' : snapshot.afk ? 'On' : 'Off'}</dd>
							<dt className="muted">Gateway</dt>
							<dd>{snapshot.gateway ?? '—'}</dd>
							<dt className="muted">Last event</dt>
							<dd>{snapshot.last_event_at ?? '—'}</dd>
						</dl>
					)}
					{snapshot && (
						<p className="meta-strip">
							{log ? `${log.name} · ${log.read.toLocaleTimeString()}` : `Vaalglass Helper · ${liveAt}`} ·{' '}
							{snapshot.events_recognized} events · {snapshot.lines_read.toLocaleString()} lines
						</p>
					)}
				</section>

				<section className="panel" aria-live="polite">
					<div className="table-head">
						<h2>Game config</h2>
						{config && (
							<button type="button" className="quiet-button" onClick={() => readConfig(config.source)}>
								<RefreshCw size={14} aria-hidden="true" /> Refresh
							</button>
						)}
					</div>
					{!settings && (
						<code className="file-hint">Documents/My Games/Path of Exile 2/poe2_production_Config.ini</code>
					)}
					<div className="actions">
						<FileButton
							label={config ? 'Switch config' : 'Choose config'}
							accept=".ini"
							onChoose={readConfig}
							onError={error => setConfigError(explain(error))}
						/>
					</div>
					{configError && (
						<p role="alert" className="error">
							{configError}
						</p>
					)}
					{settings && (
						<>
							<p>
								Gateway {settings.gateway ?? '—'} · Language {settings.language ?? '—'}
							</p>
							{(['display', 'input'] as const).map(group => (
								<details key={group}>
									<summary>
										{group === 'display' ? 'Graphics' : 'Input'} (
										{Object.keys(settings[group]).length})
									</summary>
									<dl className="kv-dl mt-2">
										{Object.entries(settings[group]).map(([key, value]) => (
											<div key={key} className="contents">
												<dt className="muted">{key}</dt>
												<dd>{value}</dd>
											</div>
										))}
									</dl>
								</details>
							))}
							<p className="meta-strip">
								{settings.omitted} private settings omitted{config ? '' : ' · Vaalglass Helper'}
							</p>
						</>
					)}
				</section>
			</div>
		</main>
	)
}
