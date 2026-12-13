import { Link } from 'react-router'
import { useBuild } from '../lib/build'
import { trpc } from '../lib/trpc'

export const kindLabels = {
	spell: 'Spells',
	support: 'Supports',
	keystone: 'Keystones',
	notable: 'Notables',
	node: 'Passive nodes',
	unique: 'Uniques',
	base: 'Base items',
	mod: 'Modifiers',
	effect: 'Mechanics'
} as const
export type Kind = keyof typeof kindLabels

export function Chip({ to, active, children }: { to: string; active?: boolean; children: React.ReactNode }) {
	return (
		<Link to={to} aria-current={active ? 'true' : undefined} className={active ? 'chip chip-active' : 'chip'}>
			{children}
		</Link>
	)
}

export const catalogLink = (id: string) => `/catalog?id=${encodeURIComponent(id)}`

export function CatalogNotice() {
	const { revision, setRevision } = useBuild()
	const { data, error } = trpc.catalog.freshness.useQuery({ revision })
	const sampleOnly = Boolean(data?.sources.every(source => source.rights === 'original'))
	const partial = data
		? Object.entries(data.coverage)
				.filter(([, coverage]) => coverage !== 'complete')
				.map(([kind]) => kindLabels[kind as Kind]?.toLowerCase() ?? kind)
		: []

	return (
		<div className="catalog-bar">
			<div className="chip-row">
				{data && (
					<span className="meta-strip">
						Catalog {data.revision} · PoE2 {data.game} · Tree {data.tree}
					</span>
				)}
				{sampleOnly && <span className="badge">Sample data</span>}
				{partial.length > 0 && (
					<span className="badge" title={`Partial: ${partial.join(', ')}`}>
						{partial.length > 3 ? 'Partial coverage' : `Partial: ${partial.join(', ')}`}
					</span>
				)}
			</div>
			<details className="revision-switch">
				<summary>Revision: {revision ?? 'active'}</summary>
				<form
					className="actions mt-2"
					onSubmit={e => {
						e.preventDefault()
						setRevision(String(new FormData(e.currentTarget).get('release')).trim() || undefined)
					}}
				>
					<label>
						Revision ID
						<input name="release" maxLength={64} defaultValue={revision} placeholder="active" />
					</label>
					<button type="submit" className="self-end outline-button">
						Apply
					</button>
				</form>
			</details>
			{error && (
				<p role="alert" className="error">
					{error.message}
				</p>
			)}
		</div>
	)
}
