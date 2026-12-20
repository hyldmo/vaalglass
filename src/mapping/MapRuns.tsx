import { Radio, RefreshCw, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { gameState, readLogFile, syncedRuns } from '../../workers/src/companion/game'
import { explain, FileButton, open, type Source } from '../companion/Game'
import { hiddenCharacters } from '../lib/build'
import { trpc } from '../lib/trpc'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Panel } from '../ui/panel'
import { Select } from '../ui/select'

type Run = ReturnType<typeof gameState>['runs'][number]
type Log = Awaited<ReturnType<typeof readLogFile>> & { source: Source; name: string; read: Date }

function duration(seconds: number) {
	const hours = Math.floor(seconds / 3600)
	const minutes = Math.floor((seconds % 3600) / 60)
	return hours
		? `${hours}h ${String(minutes).padStart(2, '0')}m`
		: `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`
}

const deathsIn = (run: Run) => run.deaths.reduce((sum, { count }) => sum + count, 0)

/** The worst areas first: most deaths per run, then the slowest. */
function problemAreas(runs: Run[]) {
	const areas = new Map<string, { name: string; runs: number; deaths: number; seconds: number; left: number }>()
	for (const run of runs) {
		const area = areas.get(run.code) ?? { name: run.name ?? run.code, runs: 0, deaths: 0, seconds: 0, left: 0 }
		area.runs++
		area.deaths += deathsIn(run)
		if (run.ended_at) {
			area.seconds += run.seconds
			area.left++
		}
		areas.set(run.code, area)
	}
	return [...areas]
		.map(([code, area]) => ({ code, ...area, average: area.left ? area.seconds / area.left : 0 }))
		.filter(area => area.deaths > 0)
		.sort((a, b) => b.deaths / b.runs - a.deaths / a.runs || b.average - a.average)
}

/** Map runs from Client.txt: the Vaalglass Helper keeps them current, or choose the file here. */
export function MapRuns() {
	const [log, setLog] = useState<Log | null>(null)
	const [error, setError] = useState('')
	const [day, setDay] = useState('')
	// Names you marked as not yours on the Game files page. Their deaths do not count.
	const [hidden] = useState<string[]>(() => JSON.parse(localStorage.getItem(hiddenCharacters) ?? '[]'))
	const session = trpc.account.session.useQuery(undefined, { retry: false })
	const live = trpc.helper.game.useQuery(undefined, {
		enabled: Boolean(session.data?.user),
		refetchInterval: 10_000
	}).data
	const game = log ? gameState(log.state) : (live?.game ?? null)
	const dates = [...new Set(game?.runs?.map(run => run.started_at.slice(0, 10)))]
	const filter = dates.includes(day) ? day : ''
	const runs = game?.runs
		?.filter(run => run.started_at.startsWith(filter))
		.map(run => ({ ...run, deaths: run.deaths.filter(({ name }) => !hidden.includes(name)) }))
	const left = runs?.filter(run => run.ended_at) ?? []
	const deaths = runs?.reduce((sum, run) => sum + deathsIn(run), 0) ?? 0
	const problems = runs ? problemAreas(runs) : []

	useEffect(() => {
		if (!(log && 'handle' in log.source) || error) return
		const { handle } = log.source
		let active = true
		// getFile never prompts for permission in the background.
		const timer = setTimeout(async () => {
			try {
				const current = await readLogFile(await handle.getFile(), log)
				if (active) setLog({ ...log, ...current, read: new Date() })
			} catch (err) {
				if (active) setError(explain(err))
			}
		}, 10_000)
		return () => {
			active = false
			clearTimeout(timer)
		}
	}, [log, error])

	async function read(source: Source, previous: Log | null) {
		try {
			const file = await open(source)
			const current = await readLogFile(file, previous ?? undefined)
			setLog({ ...current, source, name: file.name, read: new Date() })
			setError('')
		} catch (error) {
			setError(explain(error))
		}
	}

	return (
		<div className="flex flex-col gap-4">
			<Panel>
				<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
					<h2>Map runs</h2>
					{log ? (
						<Badge>
							<ShieldCheck size={14} aria-hidden="true" /> {log.name} · {log.read.toLocaleTimeString()}
						</Badge>
					) : (
						live && (
							<Badge>
								<Radio size={14} aria-hidden="true" /> Vaalglass Helper · updated{' '}
								{new Date(live.updated_at).toLocaleString()}
							</Badge>
						)
					)}
				</div>
				<p className="muted text-muted text-sm">
					Each run is one map instance. Going back in through a portal adds to the same run, and abyssal
					depths or other areas opened from the map count toward it. Time in your hideout or town does not.
					Deaths count only characters Vaalglass knows are yours, after a checkpoint respawn. The log does not
					say whether you finished a map or what killed you.
				</p>
				{!game && (
					<code className="file-hint block break-all border border-outline border-dashed bg-field px-3 py-[10px] text-muted [font:0.84rem_var(--font-mono)]">
						…/Path of Exile 2/logs/Client.txt
					</code>
				)}
				<div className="actions">
					<FileButton
						label={log ? 'Switch Client.txt' : 'Choose Client.txt'}
						accept=".txt"
						onChoose={source => read(source, null)}
						onError={error => setError(explain(error))}
					/>
					{log && 'handle' in log.source && (
						<Button type="button" variant="quiet" onClick={() => read(log.source, log)}>
							<RefreshCw size={14} aria-hidden="true" /> Refresh
						</Button>
					)}
					{log && live?.game && (
						<Button
							type="button"
							variant="quiet"
							onClick={() => {
								setLog(null)
								setError('')
							}}
						>
							Use helper
						</Button>
					)}
					{dates.length > 1 && (
						<Select
							aria-label="Date entered"
							value={filter}
							onChange={setDay}
							options={[{ value: '', label: 'All dates' }, ...dates]}
						/>
					)}
				</div>
				{!(log || live) && (
					<p className="muted text-muted text-sm">
						Sign in and run the Vaalglass Helper to fill this in while you play. A file you choose here
						stays in this browser.
					</p>
				)}
				{error && (
					<p role="alert" className="error text-[#ffb0a7]">
						{error}
					</p>
				)}
				{log?.rotated && (
					<p className="meta-strip text-[0.84rem] text-muted">Log rotated · rebuilt from start.</p>
				)}
				{log && 'file' in log.source && (
					<p className="meta-strip text-[0.84rem] text-muted">Choose the file again to refresh it.</p>
				)}
				{!log && game?.runs?.length === syncedRuns && (
					<p className="meta-strip text-[0.84rem] text-muted">
						Showing the latest {syncedRuns} runs. Choose Client.txt for the full log.
					</p>
				)}
				{game && !runs && (
					<p className="meta-strip text-[0.84rem] text-muted">
						Your Vaalglass Helper does not send map runs yet. Update it, or choose Client.txt here.
					</p>
				)}
				{runs && !runs.length && (
					<p className="meta-strip text-[0.84rem] text-muted">
						No map runs in this log yet. A run starts when you enter a map.
					</p>
				)}
				{runs && runs.length > 0 && (
					<>
						<p
							className="stats mb-[14px] flex flex-wrap items-center gap-x-5 gap-y-[10px] text-muted [&_.invalid]:text-[#ffaaa2] [&_.valid]:text-[#b5cf9a] [&_span+span::before]:mr-5 [&_span+span::before]:h-1 [&_span+span::before]:w-1 [&_span+span::before]:rotate-45 [&_span+span::before]:bg-dim [&_span+span::before]:content-[''] [&_span]:inline-flex [&_span]:items-center [&_span]:gap-2"
							aria-live="polite"
						>
							<span>
								{runs.length} {runs.length === 1 ? 'run' : 'runs'}
							</span>
							<span>{duration(runs.reduce((sum, run) => sum + run.seconds, 0))} inside maps</span>
							{left.length > 0 && (
								<span>
									{duration(
										Math.round(left.reduce((sum, run) => sum + run.seconds, 0) / left.length)
									)}{' '}
									per run
								</span>
							)}
							<span>
								{deaths} {deaths === 1 ? 'death' : 'deaths'}
							</span>
							<span>{runs.filter(run => !deathsIn(run)).length} runs without a death</span>
						</p>
						{/* biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users scroll the wide table. */}
						<div className="overflow-x-auto" role="region" aria-label="Map runs, newest first" tabIndex={0}>
							<table className="data-table [&_td.num]:whitespace-nowrap [&_td.num]:text-right [&_th.num]:whitespace-nowrap [&_th.num]:text-right [&_th[scope=row]]:whitespace-nowrap [&_th[scope=row]]:[overflow-wrap:normal]">
								<thead>
									<tr>
										<th scope="col">Area</th>
										<th scope="col" className="num tabular-nums">
											Level
										</th>
										<th scope="col">Entered</th>
										<th scope="col" className="num tabular-nums">
											Time inside
										</th>
										<th scope="col" className="num tabular-nums">
											Entries
										</th>
										<th scope="col" className="num tabular-nums">
											Deaths
										</th>
									</tr>
								</thead>
								<tbody>
									{runs.map(run => (
										<tr key={`${run.code} ${run.started_at}`}>
											<th scope="row">
												{run.name ?? run.code}
												<span className="muted block text-muted text-xs">{run.code}</span>
											</th>
											<td className="num tabular-nums">{run.level}</td>
											<td className="num tabular-nums">{run.started_at.slice(0, 16)}</td>
											<td className="num tabular-nums">
												{run.ended_at
													? duration(run.seconds)
													: run.seconds
														? `${duration(run.seconds)} + no exit yet`
														: 'No exit yet'}
											</td>
											<td className="num tabular-nums">{run.entries}</td>
											<td className="num tabular-nums">{deathsIn(run) || '—'}</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					</>
				)}
			</Panel>

			{runs && runs.length > 0 && (
				<Panel>
					<h2>Problem areas</h2>
					<p className="muted text-muted text-sm">Areas where you died, most deaths per run first.</p>
					{problems.length ? (
						// biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users scroll the wide table.
						<div className="overflow-x-auto" role="region" aria-label="Problem areas" tabIndex={0}>
							<table className="data-table [&_td.num]:whitespace-nowrap [&_td.num]:text-right [&_th.num]:whitespace-nowrap [&_th.num]:text-right [&_th[scope=row]]:whitespace-nowrap [&_th[scope=row]]:[overflow-wrap:normal]">
								<thead>
									<tr>
										<th scope="col">Area</th>
										<th scope="col" className="num tabular-nums">
											Runs
										</th>
										<th scope="col" className="num tabular-nums">
											Deaths
										</th>
										<th scope="col" className="num tabular-nums">
											Per run
										</th>
										<th scope="col" className="num tabular-nums">
											Average time
										</th>
									</tr>
								</thead>
								<tbody>
									{problems.map(area => (
										<tr key={area.code}>
											<th scope="row">
												{area.name}
												<span className="muted block text-muted text-xs">{area.code}</span>
											</th>
											<td className="num tabular-nums">{area.runs}</td>
											<td className="num tabular-nums">{area.deaths}</td>
											<td className="num tabular-nums">{(area.deaths / area.runs).toFixed(1)}</td>
											<td className="num tabular-nums">
												{area.left ? duration(Math.round(area.average)) : '—'}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					) : (
						<p className="meta-strip text-[0.84rem] text-muted">No deaths in these runs.</p>
					)}
				</Panel>
			)}
		</div>
	)
}
