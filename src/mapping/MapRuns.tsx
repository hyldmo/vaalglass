import { Radio, RefreshCw, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { gameState, readLogFile, syncedRuns } from '../../workers/src/companion/game'
import { explain, FileButton, open, type Source } from '../companion/Game'
import { hiddenCharacters } from '../lib/build'
import { trpc } from '../lib/trpc'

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
			<section className="panel">
				<div className="table-head">
					<h2>Map runs</h2>
					{log ? (
						<span className="badge">
							<ShieldCheck size={14} aria-hidden="true" /> {log.name} · {log.read.toLocaleTimeString()}
						</span>
					) : (
						live && (
							<span className="badge">
								<Radio size={14} aria-hidden="true" /> Vaalglass Helper · updated{' '}
								{new Date(live.updated_at).toLocaleString()}
							</span>
						)
					)}
				</div>
				<p className="muted text-sm">
					Each run is one map instance. Going back in through a portal adds to the same run, and abyssal
					depths or other areas opened from the map count toward it. Time in your hideout or town does not.
					Deaths count only characters Vaalglass knows are yours, after a checkpoint respawn. The log does not
					say whether you finished a map or what killed you.
				</p>
				{!game && <code className="file-hint">…/Path of Exile 2/logs/Client.txt</code>}
				<div className="actions">
					<FileButton
						label={log ? 'Switch Client.txt' : 'Choose Client.txt'}
						accept=".txt"
						onChoose={source => read(source, null)}
						onError={error => setError(explain(error))}
					/>
					{log && 'handle' in log.source && (
						<button type="button" className="quiet-button" onClick={() => read(log.source, log)}>
							<RefreshCw size={14} aria-hidden="true" /> Refresh
						</button>
					)}
					{log && live?.game && (
						<button
							type="button"
							className="quiet-button"
							onClick={() => {
								setLog(null)
								setError('')
							}}
						>
							Use helper
						</button>
					)}
					{dates.length > 1 && (
						<select aria-label="Date entered" value={filter} onChange={event => setDay(event.target.value)}>
							<option value="">All dates</option>
							{dates.map(date => (
								<option key={date}>{date}</option>
							))}
						</select>
					)}
				</div>
				{!(log || live) && (
					<p className="muted text-sm">
						Sign in and run the Vaalglass Helper to fill this in while you play. A file you choose here
						stays in this browser.
					</p>
				)}
				{error && (
					<p role="alert" className="error">
						{error}
					</p>
				)}
				{log?.rotated && <p className="meta-strip">Log rotated · rebuilt from start.</p>}
				{log && 'file' in log.source && <p className="meta-strip">Choose the file again to refresh it.</p>}
				{!log && game?.runs?.length === syncedRuns && (
					<p className="meta-strip">
						Showing the latest {syncedRuns} runs. Choose Client.txt for the full log.
					</p>
				)}
				{game && !runs && (
					<p className="meta-strip">
						Your Vaalglass Helper does not send map runs yet. Update it, or choose Client.txt here.
					</p>
				)}
				{runs && !runs.length && (
					<p className="meta-strip">No map runs in this log yet. A run starts when you enter a map.</p>
				)}
				{runs && runs.length > 0 && (
					<>
						<p className="stats" aria-live="polite">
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
							<table className="data-table">
								<thead>
									<tr>
										<th scope="col">Area</th>
										<th scope="col" className="num">
											Level
										</th>
										<th scope="col">Entered</th>
										<th scope="col" className="num">
											Time inside
										</th>
										<th scope="col" className="num">
											Entries
										</th>
										<th scope="col" className="num">
											Deaths
										</th>
									</tr>
								</thead>
								<tbody>
									{runs.map(run => (
										<tr key={`${run.code} ${run.started_at}`}>
											<th scope="row">
												{run.name ?? run.code}
												<span className="muted block text-xs">{run.code}</span>
											</th>
											<td className="num">{run.level}</td>
											<td className="num">{run.started_at.slice(0, 16)}</td>
											<td className="num">
												{run.ended_at
													? duration(run.seconds)
													: run.seconds
														? `${duration(run.seconds)} + no exit yet`
														: 'No exit yet'}
											</td>
											<td className="num">{run.entries}</td>
											<td className="num">{deathsIn(run) || '—'}</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					</>
				)}
			</section>

			{runs && runs.length > 0 && (
				<section className="panel">
					<h2>Problem areas</h2>
					<p className="muted text-sm">Areas where you died, most deaths per run first.</p>
					{problems.length ? (
						// biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users scroll the wide table.
						<div className="overflow-x-auto" role="region" aria-label="Problem areas" tabIndex={0}>
							<table className="data-table">
								<thead>
									<tr>
										<th scope="col">Area</th>
										<th scope="col" className="num">
											Runs
										</th>
										<th scope="col" className="num">
											Deaths
										</th>
										<th scope="col" className="num">
											Per run
										</th>
										<th scope="col" className="num">
											Average time
										</th>
									</tr>
								</thead>
								<tbody>
									{problems.map(area => (
										<tr key={area.code}>
											<th scope="row">
												{area.name}
												<span className="muted block text-xs">{area.code}</span>
											</th>
											<td className="num">{area.runs}</td>
											<td className="num">{area.deaths}</td>
											<td className="num">{(area.deaths / area.runs).toFixed(1)}</td>
											<td className="num">
												{area.left ? duration(Math.round(area.average)) : '—'}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					) : (
						<p className="meta-strip">No deaths in these runs.</p>
					)}
				</section>
			)}
		</div>
	)
}
