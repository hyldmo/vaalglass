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

export function Chip({ to, children }: { to: string; children: React.ReactNode }) {
	return (
		<Link
			to={to}
			className="inline-block rounded-full border border-[var(--outline)] px-2.5 py-0.5 text-[0.8rem] no-underline"
		>
			{children}
		</Link>
	)
}

export const catalogLink = (id: string) => `/catalog?id=${encodeURIComponent(id)}`

export function CatalogNotice() {
	const { revision, setRevision } = useBuild()
	const { data, error } = trpc.catalog.freshness.useQuery({ revision })
	return (
		<>
			<details>
				<summary>Catalog revision · {revision ?? 'active'}</summary>
				<form
					className="actions"
					onSubmit={e => {
						e.preventDefault()
						setRevision(String(new FormData(e.currentTarget).get('release')).trim() || undefined)
					}}
				>
					<label>
						Revision ID
						<input
							name="release"
							maxLength={64}
							defaultValue={revision}
							placeholder="Leave blank for active release"
						/>
					</label>
					<button type="submit">Use in this tab</button>
				</form>
			</details>
			{error && <p role="alert">{error.message}</p>}
			{data && <Coverage data={data} />}
		</>
	)
}
function Coverage({
	data
}: {
	data: {
		revision: string
		game: string
		tree: string
		coverage: Record<string, string>
		sources: { rights: string }[]
	}
}) {
	const partial = Object.entries(data.coverage)
		.filter(([, coverage]) => coverage !== 'complete')
		.map(([kind]) => kindLabels[kind as Kind]?.toLowerCase() ?? kind)
	return (
		<p className="muted">
			Catalog {data.revision} for game {data.game}, tree {data.tree}.{' '}
			{data.sources.every(source => source.rights === 'original') &&
				'It uses sample records written for Vaalglass, not game data. '}
			{partial.length > 0 && `Coverage is partial for ${partial.join(', ')}.`}
		</p>
	)
}
