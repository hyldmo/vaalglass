import { Link } from 'react-router'
import { useBuild } from '../lib/build'
import { trpc } from '../lib/trpc'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Input } from '../ui/input'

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
		<Link
			to={to}
			aria-current={active ? 'true' : undefined}
			className={
				active
					? 'chip chip-active inline-block border border-outline border-solid bg-field px-[10px] py-1 text-[#d9cbb7] text-[0.8rem] no-underline [transition:border-color_140ms,color_140ms,background_140ms] hover:border-gold hover:text-ink hover:no-underline [&.chip-active]:border-gold [&.chip-active]:bg-[#26180f] [&.chip-active]:text-gold-hi'
					: 'chip inline-block border border-outline border-solid bg-field px-[10px] py-1 text-[#d9cbb7] text-[0.8rem] no-underline [transition:border-color_140ms,color_140ms,background_140ms] hover:border-gold hover:text-ink hover:no-underline [&.chip-active]:border-gold [&.chip-active]:bg-[#26180f] [&.chip-active]:text-gold-hi'
			}
		>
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
		<div className="catalog-bar flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
			<div className="chip-row flex flex-wrap items-center gap-1.5">
				{data && (
					<span className="meta-strip text-[0.84rem] text-muted">
						Catalog {data.revision} · PoE2 {data.game} · Tree {data.tree}
					</span>
				)}
				{sampleOnly && <Badge>Sample data</Badge>}
				{partial.length > 0 && (
					<Badge title={`Partial: ${partial.join(', ')}`}>
						{partial.length > 3 ? 'Partial coverage' : `Partial: ${partial.join(', ')}`}
					</Badge>
				)}
			</div>
			<details className="revision-switch text-[0.85rem] text-muted">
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
						<Input name="release" maxLength={64} defaultValue={revision} placeholder="active" />
					</label>
					<Button type="submit" variant="outline" className="self-end">
						Apply
					</Button>
				</form>
			</details>
			{error && (
				<p role="alert" className="error text-[#ffb0a7]">
					{error.message}
				</p>
			)}
		</div>
	)
}
