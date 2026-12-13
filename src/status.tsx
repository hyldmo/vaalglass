import { Check, Copy, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { trpc } from './lib/trpc'

export function meta() {
	return [{ title: 'Service status · Vaalglass' }]
}

export default function Status() {
	const { data, error, refetch, isFetching } = trpc.status.health.useQuery()
	const draft = trpc.status.draft.useMutation()
	const [copied, setCopied] = useState(false)
	return (
		<main className="page">
			<h1>Service status</h1>
			<div className="actions">
				<button type="button" className="outline-button" disabled={isFetching} onClick={() => refetch()}>
					<RefreshCw size={15} aria-hidden="true" /> {isFetching ? 'Checking…' : 'Refresh'}
				</button>
				<Link to="/changelog">Versions & fixes →</Link>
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
							<dl className="kv-dl">
								<dt className="muted">Filter studio</dt>
								<dd>{data.filters}</dd>
								<dt className="muted">Remote PoB</dt>
								<dd>{data.engine}</dd>
								<dt className="muted">
									<Link to="/combat">Browser calculator</Link>
								</dt>
								<dd>{data.browser}</dd>
							</dl>
							<p className="meta-strip">
								{data.accounts} · {data.listings}
							</p>
						</section>
						<section className="panel">
							<div className="table-head">
								<h2>Catalog</h2>
								<span className="badge">{data.catalog}</span>
							</div>
							{data.snapshot && (
								<p>
									{data.snapshot.revision} · PoE2 {data.snapshot.game} · Tree {data.snapshot.tree}
								</p>
							)}
							<div className="chip-row">
								{Object.entries(data.counts).map(([kind, count]) => (
									<span key={kind} className="badge num">
										{kind} · {count}
									</span>
								))}
							</div>
						</section>
					</div>
					<section className="panel">
						<div className="table-head">
							<h2>Upstream</h2>
							<span className="meta-strip">{new Date(data.observed.checked).toLocaleString()}</span>
						</div>
						<p>
							Live {data.observed.live} · Export {data.observed.game} · Tree {data.observed.tree} · PoB{' '}
							{data.observed.pob}
						</p>
						{(data.updates.engine || data.updates.tree || data.updates.exportPending) && (
							<div className="chip-row">
								{data.updates.engine && <span className="badge badge-gold">New PoB release</span>}
								{data.updates.tree && <span className="badge badge-gold">Tree update available</span>}
								{data.updates.exportPending && <span className="badge">Export pending</span>}
							</div>
						)}
					</section>
				</>
			) : (
				!error && <p className="muted">Checking services…</p>
			)}
			<section className="panel">
				<h2>Report an issue</h2>
				<form
					className="actions items-end"
					onSubmit={event => {
						event.preventDefault()
						setCopied(false)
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
					<button type="submit" className="outline-button" disabled={draft.isPending}>
						Generate draft
					</button>
				</form>
				{draft.error && (
					<p role="alert" className="error">
						{draft.error.message}
					</p>
				)}
				{draft.data && (
					<>
						<textarea
							aria-label="Issue draft"
							key={draft.data.body}
							rows={7}
							defaultValue={draft.data.body}
						/>
						<div className="actions">
							<button
								type="button"
								className="outline-button"
								onClick={async () => {
									await navigator.clipboard.writeText(draft.data?.body ?? '')
									setCopied(true)
								}}
							>
								{copied ? (
									<>
										<Check size={15} aria-hidden="true" /> Copied
									</>
								) : (
									<>
										<Copy size={15} aria-hidden="true" /> Copy draft
									</>
								)}
							</button>
							<a
								href="https://github.com/hyldmo/vaalglass/issues/new"
								target="_blank"
								rel="noreferrer"
								className="primary-button"
							>
								Open GitHub issue ↗
							</a>
						</div>
					</>
				)}
			</section>
		</main>
	)
}
