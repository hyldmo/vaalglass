import type { Finding } from '../../workers/src/rules/validate'

const tone = {
	error: 'border-red-400/60 bg-red-950/30',
	warning: 'border-amber-400/60 bg-amber-950/30',
	info: 'border-sky-400/50 bg-sky-950/30'
}

export function Findings({ findings, skipped }: { findings: Finding[]; skipped: string[] }) {
	return (
		<div className="grid gap-3">
			{findings.length ? (
				<ul className="grid gap-2">
					{findings.map(finding => (
						<li
							key={`${finding.code}:${finding.message}`}
							className={`rounded-lg border px-3 py-2 ${tone[finding.severity]}`}
						>
							<strong className="mr-2 text-xs uppercase tracking-wider">{finding.severity}</strong>
							{finding.message}
							{finding.evidence.length > 0 && (
								<small className="muted block text-muted">
									Evidence: {finding.evidence.join(' · ')}
								</small>
							)}
						</li>
					))}
				</ul>
			) : (
				<p className="muted text-muted">No issues found</p>
			)}
			{skipped.length > 0 && (
				<details>
					<summary className="muted text-muted">
						{skipped.length} check{skipped.length === 1 ? '' : 's'} skipped for missing data
					</summary>
					<ul className="muted mt-2 list-disc pl-5 text-muted text-sm">
						{[...new Set(skipped)].map(line => (
							<li key={line}>{line}</li>
						))}
					</ul>
				</details>
			)}
		</div>
	)
}

export function Snapshot({ snapshot }: { snapshot?: { revision: string; game: string; tree: string } }) {
	return snapshot ? (
		<p className="muted text-muted text-sm">
			Catalog {snapshot.revision} · game {snapshot.game} · tree {snapshot.tree}
		</p>
	) : null
}
