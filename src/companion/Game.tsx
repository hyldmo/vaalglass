import { useRef, useState } from 'react'
import { gameState, type LogState, readGameConfig, readLogFile } from '../../workers/src/companion/game'

type Picker = (options: {
	types: { description: string; accept: Record<string, string[]> }[]
}) => Promise<FileSystemFileHandle[]>
type Handle = FileSystemFileHandle & {
	queryPermission?: (descriptor: { mode: 'read' }) => Promise<PermissionState>
	requestPermission?: (descriptor: { mode: 'read' }) => Promise<PermissionState>
}
type Source = { handle: Handle } | { file: File }
interface Log {
	source: Source
	state: LogState
	offset: number
	fingerprint: string
	name: string
	read: Date
	note?: string
}

// Inline, because the page rule for .grid would override a Tailwind grid here.
const pairs = { display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '8px 16px' } as const

async function open(source: Source) {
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

function explain(error: unknown) {
	const name = error instanceof DOMException ? error.name : ''
	if (name === 'NotAllowedError') return 'Read access was withdrawn. Choose the file again to continue.'
	if (name === 'NotFoundError') return 'The file was moved or deleted. Choose it again.'
	if (name === 'NotReadableError') return 'The file changed after you chose it. Choose it again to refresh.'
	return error instanceof Error ? error.message : String(error)
}

function FileButton({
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
			<button type="button" onClick={choose}>
				{label}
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
	const snapshot = log && gameState(log.state)

	async function readLog(source: Source, previous: Log | null) {
		try {
			const file = await open(source)
			const current = await readLogFile(file, previous ?? undefined)
			setLog({
				source,
				...current,
				name: file.name,
				read: new Date(),
				note: current.rotated
					? 'The log was replaced or truncated. Rebuilt the snapshot from the new file.'
					: undefined
			})
			setLogError('')
		} catch (error) {
			setLogError(explain(error))
		}
	}

	async function readConfig(source: Source) {
		try {
			const file = await open(source)
			if (file.size > 1024 * 1024) throw new Error('This file is too large to be a game config.')
			setConfig({ source, summary: readGameConfig(await file.text()) })
			setConfigError('')
		} catch (error) {
			setConfigError(explain(error))
		}
	}

	return (
		<main className="page">
			<h1>Game files</h1>
			<p className="muted">
				Files stay in this browser. Vaalglass reads them here and sends nothing to the server. Chat, addresses
				and raw settings are never shown or copied.
			</p>

			<div className="grid">
				<section className="panel" aria-live="polite">
					<h2>Client log</h2>
					<p className="muted">
						Choose Client.txt from the logs folder of your Path of Exile 2 installation. Select Refresh
						after you play.
					</p>
					<div className="actions">
						<FileButton
							label="Choose Client.txt"
							accept=".txt"
							onChoose={source => readLog(source, null)}
							onError={error => setLogError(explain(error))}
						/>
						{log && (
							<button type="button" onClick={() => readLog(log.source, log)}>
								Refresh
							</button>
						)}
					</div>
					{logError && (
						<p role="alert" className="error">
							{logError}
							{log && ` Showing the snapshot from ${log.read.toLocaleTimeString()}.`}
						</p>
					)}
					{log?.note && <p className="muted">{log.note}</p>}
					{snapshot && (
						<dl style={pairs}>
							<dt className="muted">Character</dt>
							<dd>
								{snapshot.character
									? `${snapshot.character.name} · level ${snapshot.character.level} ${snapshot.character.class}`
									: 'Not seen yet'}
							</dd>
							<dt className="muted">Area</dt>
							<dd>
								{snapshot.area
									? `${snapshot.area.name}${snapshot.area.level ? ` · level ${snapshot.area.level}` : ''} · since ${snapshot.area.entered_at}`
									: 'Not seen yet'}
							</dd>
							<dt className="muted">Deaths</dt>
							<dd>{snapshot.deaths ?? 'Unknown until the character levels up'}</dd>
							<dt className="muted">AFK</dt>
							<dd>{snapshot.afk === null ? 'Unknown' : snapshot.afk ? 'On' : 'Off'}</dd>
							<dt className="muted">Gateway</dt>
							<dd>{snapshot.gateway ?? 'Unknown'}</dd>
							<dt className="muted">Last event</dt>
							<dd>{snapshot.last_event_at ?? 'None'}</dd>
						</dl>
					)}
					{log && snapshot && (
						<p className="muted">
							{log.name} · read {log.read.toLocaleTimeString()} · {snapshot.events_recognized} events in{' '}
							{snapshot.lines_read} lines. Deaths count complete lines in this file.
						</p>
					)}
				</section>

				<section className="panel" aria-live="polite">
					<h2>Game config</h2>
					<p className="muted">Choose poe2_production_Config.ini from Documents/My Games/Path of Exile 2.</p>
					<div className="actions">
						<FileButton
							label="Choose config"
							accept=".ini"
							onChoose={readConfig}
							onError={error => setConfigError(explain(error))}
						/>
						{config && (
							<button type="button" onClick={() => readConfig(config.source)}>
								Refresh
							</button>
						)}
					</div>
					{configError && (
						<p role="alert" className="error">
							{configError}
						</p>
					)}
					{config && (
						<>
							<p>
								Gateway {config.summary.gateway ?? 'unknown'} · Language{' '}
								{config.summary.language ?? 'unknown'}
							</p>
							{(['display', 'input'] as const).map(group => (
								<details key={group}>
									<summary>
										{group === 'display' ? 'Graphics' : 'Input'} ·{' '}
										{Object.keys(config.summary[group]).length} settings
									</summary>
									<dl style={pairs}>
										{Object.entries(config.summary[group]).map(([key, value]) => (
											<div key={key} className="contents">
												<dt className="muted">{key}</dt>
												<dd>{value}</dd>
											</div>
										))}
									</dl>
								</details>
							))}
							<p className="muted">{config.summary.omitted} other settings were left out.</p>
						</>
					)}
				</section>
			</div>

			{(snapshot || config) && (
				<section className="panel">
					<h2>Share a snapshot</h2>
					<p className="muted">
						Copies only the values shown above, for an MCP client or an issue report. Review it before you
						share it.
					</p>
					<div className="actions">
						<button
							type="button"
							onClick={async () => {
								await navigator.clipboard.writeText(
									JSON.stringify({ game: snapshot, config: config?.summary ?? null }, null, 2)
								)
								setCopied(true)
							}}
						>
							Copy snapshot
						</button>
						{copied && <span role="status">Copied</span>}
					</div>
				</section>
			)}
		</main>
	)
}
