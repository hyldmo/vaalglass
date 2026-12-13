import { Link } from 'react-router'
import { trpc } from './lib/trpc'

export function meta() {
	return [{ title: 'Service status · Vaalglass' }]
}

export default function Status() {
	const { data, error, refetch } = trpc.status.health.useQuery()
	const draft = trpc.status.draft.useMutation()
	return (
		<main className="page">
			<h1>Service status</h1>
			<div className="actions">
				<button type="button" onClick={() => refetch()}>
					Check again
				</button>
				<Link to="/changelog">Versions and fixes →</Link>
			</div>
			{error && (
				<p role="alert" className="error">
					{error.message}
				</p>
			)}
			{data ? (
				<>
					<div className="grid">
						<section className="panel">
							<h2>Availability</h2>
							<p>Filter studio · {data.filters}</p>
							<p>Remote PoB · {data.engine}</p>
							<p>
								<Link to="/combat">Browser calculator</Link> · {data.browser}
							</p>
							<p>{data.accounts}</p>
							<p>{data.listings}</p>
						</section>
						<section className="panel">
							<h2>Catalog · {data.catalog}</h2>
							{data.catalog === 'fixtures' && (
								<p className="muted">Example records only. Game coverage is incomplete.</p>
							)}
							{data.snapshot && (
								<p>
									{data.snapshot.revision} · Game {data.snapshot.game} · Tree {data.snapshot.tree}
								</p>
							)}
							<div className="actions">
								{Object.entries(data.counts).map(([kind, count]) => (
									<span key={kind}>
										{kind} · {count}
									</span>
								))}
							</div>
						</section>
					</div>
					<section className="panel">
						<h2>Upstream check</h2>
						<p>{new Date(data.observed.checked).toLocaleString()}</p>
						<p>
							Live game {data.observed.live} · Export {data.observed.game} · Tree {data.observed.tree} ·
							PoB {data.observed.pob}
						</p>
						<p>
							{data.updates.engine ? 'A different PoB release is available. ' : ''}
							{data.updates.tree ? 'The published tree differs from upstream. ' : ''}
							{data.updates.exportPending ? 'The game data export is pending. ' : ''}
						</p>
					</section>
				</>
			) : (
				!error && <p>Checking services…</p>
			)}
			<section className="panel">
				<h2>Prepare an issue</h2>
				<p className="muted">Only the category and versions go into this draft. Review it before sharing.</p>
				<form
					className="actions"
					onSubmit={event => {
						event.preventDefault()
						const { area, symptom } = event.currentTarget
						draft.mutate({ area: area.value, symptom: symptom.value })
					}}
				>
					<label>
						Area
						<select name="area">
							{['filters', 'catalog', 'build', 'calculation', 'market', 'game', 'other'].map(area => (
								<option key={area}>{area}</option>
							))}
						</select>
					</label>
					<label>
						Problem
						<select name="symptom">
							{['wrong result', 'missing data', 'unavailable', 'invalid output', 'other'].map(value => (
								<option key={value}>{value}</option>
							))}
						</select>
					</label>
					<button type="submit">Create draft</button>
				</form>
				{draft.error && <p role="alert">{draft.error.message}</p>}
				{draft.data && (
					<>
						<textarea
							aria-label="Issue draft"
							key={draft.data.body}
							rows={7}
							defaultValue={draft.data.body}
						/>
						<a href="https://github.com/hyldmo/vaalglass/issues/new" target="_blank" rel="noreferrer">
							Open GitHub to paste your reviewed report ↗
						</a>
					</>
				)}
			</section>
		</main>
	)
}
