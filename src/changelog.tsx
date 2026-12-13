import { Link } from 'react-router'
import { trpc } from './lib/trpc'

export function meta() {
	return [{ title: 'Versions and fixes · Vaalglass' }]
}

export default function Changelog() {
	const { data, error } = trpc.status.health.useQuery()
	const fixes = data?.release?.fixes ?? []
	return (
		<main className="page">
			<h1>Versions and fixes</h1>
			<div>
				<Link to="/status">← Service status</Link>
			</div>
			{error && (
				<p role="alert" className="error">
					{error.message}
				</p>
			)}
			{data ? (
				<>
					<section className="panel">
						<h2>Current release</h2>
						{data.release ? (
							<p>
								{data.release.revision} · {new Date(data.release.published).toLocaleString()} ·
								Vaalglass {data.release.patchRevision}
							</p>
						) : (
							<p className="muted">No published release pair.</p>
						)}
						<div>
							<a
								href={`https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/commit/${data.engineCommit}`}
								target="_blank"
								rel="noreferrer"
							>
								Pinned PoB2 · {data.engineCommit.slice(0, 10)} ↗
							</a>
						</div>
						<h3>Vaalglass fixes</h3>
						{data.limitations.map(note => (
							<p key={note} className="muted">
								{note}
							</p>
						))}
						{fixes.length ? (
							<ul className="list-disc pl-5">
								{fixes.map(fix => (
									<li key={fix}>{fix}</li>
								))}
							</ul>
						) : (
							<p className="muted">None</p>
						)}
					</section>
					<section className="panel">
						<div className="table-head">
							<h2>Observed upstream</h2>
							<span className="meta-strip">{new Date(data.observed.checked).toLocaleString()}</span>
						</div>
						<p>
							PoE2 {data.observed.live} · Tree {data.observed.tree} · PoB2 {data.observed.pob}
						</p>
						<p className="meta-strip">Exporter {data.observed.exporter}</p>
					</section>
				</>
			) : (
				!error && <p className="muted">Loading versions…</p>
			)}
		</main>
	)
}
