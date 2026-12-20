import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { formulas } from '../../workers/src/combat/formulas'
import { useBuild } from '../lib/build'
import { trpc } from '../lib/trpc'
import { Autocomplete } from '../ui/autocomplete'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Page } from '../ui/page'
import { Panel } from '../ui/panel'
import { CatalogNotice, Chip, catalogLink, type Kind, kindLabels } from './shared'

export function meta() {
	return [
		{ title: 'Vaalglass · Mechanics' },
		{
			name: 'description',
			content: 'Plain explanations of Path of Exile 2 mechanics, and every record that grants a stat.'
		}
	]
}

type Source = { id: string; name: string; kind: Kind; note?: string; match?: string }

function Sources({ items }: { items: Source[] }) {
	return (
		<ul className="grid gap-1.5">
			{items.map(item => (
				<li key={item.id} className="grid gap-0.5">
					<span className="flex flex-wrap items-baseline justify-between gap-2">
						<Link to={catalogLink(item.id)}>{item.name}</Link>
						<span className="muted text-[0.8rem] text-muted">
							{kindLabels[item.kind]}
							{item.match && ` · ${item.match}`}
						</span>
					</span>
					{item.note && <span className="muted text-[0.85rem] text-muted">{item.note}</span>}
				</li>
			))}
		</ul>
	)
}

export default function Mechanics() {
	const [params, setParams] = useSearchParams()
	const { revision } = useBuild()
	const topic = params.get('topic') ?? ''
	const stat = params.get('stat') ?? ''
	const mechanics = trpc.catalog.search.useQuery({ revision, kinds: ['effect'], limit: 200 })
	const activeTopic = topic || mechanics.data?.results[0]?.name || ''
	const explanation = trpc.catalog.explain.useQuery(
		{ revision, topic: activeTopic },
		{ enabled: Boolean(activeTopic), retry: false }
	)
	const lookup = trpc.catalog.statSources.useQuery({ revision, stat }, { enabled: Boolean(stat), retry: false })
	const href = (key: 'topic' | 'stat', value: string) => {
		const next = new URLSearchParams(params)
		next.set(key, value)
		return `?${next}`
	}
	const submit = (key: 'topic' | 'stat') => (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault()
		const value = String(new FormData(event.currentTarget).get(key) ?? '').trim()
		setParams(previous => {
			const next = new URLSearchParams(previous)
			if (value) next.set(key, value)
			else next.delete(key)
			return next
		})
	}
	const result = explanation.data
	const formula = formulas.find(entry => entry.id === result?.formula)

	return (
		<Page>
			<header>
				<h1>Mechanics</h1>
				<CatalogNotice />
			</header>
			<div className="grid">
				<Panel aria-labelledby="explain-heading">
					<h2 id="explain-heading">Mechanics</h2>
					<form className="actions items-end" onSubmit={submit('topic')}>
						<Autocomplete
							className="flex-1"
							label="Topic"
							key={topic}
							name="topic"
							defaultValue={topic}
							placeholder="Ignite, Freeze, Armour…"
							options={mechanics.data?.results.map(item => item.name) ?? []}
							required
						/>
						<Button type="submit" variant="outline">
							Explain
						</Button>
					</form>

					{mechanics.data && (
						<div className="chip-row flex flex-wrap items-center gap-1.5">
							{mechanics.data.results.map(item => (
								<Chip
									key={item.id}
									to={href('topic', item.name)}
									active={item.name.toLowerCase() === activeTopic.toLowerCase()}
								>
									{item.name}
								</Chip>
							))}
						</div>
					)}
					<div aria-live="polite" className="grid gap-3.5">
						{explanation.error && (
							<p className="error text-[#ffb0a7]" role="alert">
								{explanation.error.message}
							</p>
						)}
						{result?.match && (
							<article className="grid gap-3">
								<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
									<h3>{result.match.name}</h3>
									<span
										className={
											result.verified
												? 'badge badge-pos inline-flex items-center gap-1.5 whitespace-nowrap border border-outline border-solid bg-[#19130f] px-[9px] py-[3px] text-[0.78rem] text-muted leading-[1.3] [&.badge-gold]:border-gold-dim [&.badge-gold]:bg-[#21160d] [&.badge-gold]:text-gold-hi [&.badge-neg]:border-[#7d3127] [&.badge-neg]:bg-[#24100d] [&.badge-neg]:text-[#ffb0a7] [&.badge-pos]:border-[#3f5e39] [&.badge-pos]:bg-[#121c11] [&.badge-pos]:text-[#b7dfa3]'
												: 'badge inline-flex items-center gap-1.5 whitespace-nowrap border border-outline border-solid bg-[#19130f] px-[9px] py-[3px] text-[0.78rem] text-muted leading-[1.3] [&.badge-gold]:border-gold-dim [&.badge-gold]:bg-[#21160d] [&.badge-gold]:text-gold-hi [&.badge-neg]:border-[#7d3127] [&.badge-neg]:bg-[#24100d] [&.badge-neg]:text-[#ffb0a7] [&.badge-pos]:border-[#3f5e39] [&.badge-pos]:bg-[#121c11] [&.badge-pos]:text-[#b7dfa3]'
										}
									>
										{result.verified
											? 'Verified'
											: formula
												? 'Based on Path of Building'
												: 'Unverified'}
									</span>
								</div>
								<p>{result.explanation}</p>
								{result.interpretation && (
									<div className="grid gap-1">
										<h4 className="font-semibold">Interpretation</h4>
										<p>{result.interpretation}</p>
									</div>
								)}
								{formula && (
									<p>
										<Link to={`/combat#${encodeURIComponent(formula.id)}`}>
											Open {result.match.name.toLowerCase()} formula →
										</Link>
									</p>
								)}
							</article>
						)}
						{result && !result.match && (
							<p className="muted text-muted">No exact mechanic · records matching “{result.query}”</p>
						)}
						{result && result.stats.length > 0 && (
							<div className="grid gap-1.5">
								<h4 className="font-semibold">{result.match ? 'Stat IDs' : 'Related stat IDs'}</h4>
								<div className="chip-row flex flex-wrap items-center gap-1.5">
									{result.stats.map(item => (
										<Chip key={item} to={href('stat', item)} active={item === stat}>
											{item}
										</Chip>
									))}
								</div>
							</div>
						)}
						{result && result.gems.length > 0 && (
							<div className="grid gap-1.5">
								<h4 className="font-semibold">Gems</h4>
								<Sources items={result.gems} />
							</div>
						)}
						{result && result.sources.length > 0 && (
							<div className="grid gap-1.5">
								<h4 className="font-semibold">Stat sources</h4>
								<Sources items={result.sources} />
							</div>
						)}
					</div>
				</Panel>
				<Panel aria-labelledby="stat-heading">
					<h2 id="stat-heading">Stat sources</h2>
					<form className="actions items-end" onSubmit={submit('stat')}>
						<label className="flex-1">
							Stat ID or text
							<Input
								key={stat}
								name="stat"
								defaultValue={stat}
								placeholder="fire_damage_+% or fire resistance"
								required
							/>
						</label>
						<Button type="submit" variant="outline">
							Find
						</Button>
					</form>
					<div aria-live="polite" className="grid gap-3.5">
						{lookup.error && (
							<p className="error text-[#ffb0a7]" role="alert">
								{lookup.error.message}
							</p>
						)}
						{lookup.data && (
							<>
								<p className="meta-strip text-[0.84rem] text-muted">
									{lookup.data.sources.length === 0
										? `No sources for “${lookup.data.stat}”`
										: `${lookup.data.exact} exact · ${lookup.data.sources.length - lookup.data.exact} text matches`}
								</p>
								<Sources items={lookup.data.sources} />
								{lookup.data.related.length > 0 && (
									<div className="grid gap-1.5">
										<h3>Related stat IDs</h3>
										<div className="chip-row flex flex-wrap items-center gap-1.5">
											{lookup.data.related.map(item => (
												<Chip key={item} to={href('stat', item)}>
													{item}
												</Chip>
											))}
										</div>
									</div>
								)}
							</>
						)}
					</div>
				</Panel>
			</div>
		</Page>
	)
}
