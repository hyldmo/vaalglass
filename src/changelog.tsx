import { Link } from 'react-router'
import { trpc } from './lib/trpc'
import { Page } from './ui/page'
import { Panel } from './ui/panel'

export function meta() {
	return [{ title: 'Versions and fixes · Vaalglass' }]
}

export default function Changelog() {
	const { data, error } = trpc.status.health.useQuery()
	const fixes = data?.release?.fixes ?? []
	return (
		<Page>
			<h1>Versions and fixes</h1>
			<div>
				<Link to="/status">← Service status</Link>
			</div>
			{error && (
				<p role="alert" className="error text-[#ffb0a7]">
					{error.message}
				</p>
			)}
			{data ? (
				<>
					<Panel>
						<h2>Current release</h2>
						{data.release ? (
							<p>
								{data.release.revision} · {new Date(data.release.published).toLocaleString()} ·
								Vaalglass {data.release.patchRevision}
							</p>
						) : (
							<p className="muted text-muted">No published release pair.</p>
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
						{fixes.length ? (
							<ul className="list-disc pl-5">
								{fixes.map(fix => (
									<li key={fix}>{fix}</li>
								))}
							</ul>
						) : (
							<p className="muted text-muted">None</p>
						)}
					</Panel>
					<Panel>
						<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
							<h2>Observed upstream</h2>
							<span className="meta-strip text-[0.84rem] text-muted">
								{new Date(data.observed.checked).toLocaleString()}
							</span>
						</div>
						<p>
							PoE2 {data.observed.live} · Tree {data.observed.tree} · PoB2 {data.observed.pob}
						</p>
						<p className="meta-strip text-[0.84rem] text-muted">Exporter {data.observed.exporter}</p>
					</Panel>
				</>
			) : (
				!error && <p className="muted text-muted">Loading versions…</p>
			)}
		</Page>
	)
}
