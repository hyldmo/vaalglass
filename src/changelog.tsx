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
			<Link to="/status">← Service status</Link>
			{error && <p role="alert">{error.message}</p>}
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
							<p>No compatible release pair has been published here.</p>
						)}
						<a
							href={`https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/commit/${data.engineCommit}`}
						>
							Pinned PoB2 source · {data.engineCommit.slice(0, 10)} ↗
						</a>
						<h2>Vaalglass corrections</h2>

						{data.limitations.map(note => (
							<p key={note}>{note}</p>
						))}
						{fixes.length ? (
							<ul>
								{fixes.map(fix => (
									<li key={fix}>{fix}</li>
								))}
							</ul>
						) : (
							<p>No published corrections.</p>
						)}
					</section>
					<section className="panel">
						<h2>Latest observed sources</h2>
						<p>Checked {new Date(data.observed.checked).toLocaleString()}</p>
						<p>
							Game {data.observed.live} · Passive tree {data.observed.tree} · PoB2 {data.observed.pob}
						</p>
						<p>Exporter commit · {data.observed.exporter}</p>
						<p className="muted">
							New upstream releases stay separate until build comparisons and compatibility checks pass.
						</p>
					</section>
				</>
			) : (
				!error && <p>Loading versions…</p>
			)}
		</main>
	)
}
