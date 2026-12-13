import { keepPreviousData } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useBuild } from '../lib/build'
import { trpc } from '../lib/trpc'
import { Findings } from '../rules/shared'
import { CatalogNotice, Chip, type Kind, kindLabels } from './shared'

const groupLabels: Record<string, string> = {
	effects: 'Effects it applies',
	supports: 'Compatible supports',
	spells: 'Spells it can support',
	conflicts: 'Same-family supports',
	uniques: 'Uniques',
	base: 'Base item',
	grants: 'Granted skills',
	implicits: 'Implicit modifiers',
	prefixes: 'Prefixes it can roll',
	suffixes: 'Suffixes it can roll',
	tiers: 'Tiers',
	bases: 'Bases it can roll on',
	neighbors: 'Connected nodes',
	gems: 'Gems',
	sources: 'Records with these stats'
}
// These fields are shown as linked records instead.
const linkedFields = new Set(['neighbors', 'effects', 'grants', 'base', 'implicits', 'mods'])

export function meta() {
	return [
		{ title: 'Vaalglass · Catalog' },
		{ name: 'description', content: 'Search Path of Exile 2 gems, passives, items and modifiers.' }
	]
}

function format(value: unknown): string {
	if (Array.isArray(value)) return value.map(format).join(', ')
	if (value && typeof value === 'object') {
		return Object.entries(value)
			.map(([key, item]) => `${key} ${format(item)}`)
			.join(', ')
	}
	return value === null || value === undefined ? '—' : String(value)
}

function FieldValue({ value }: { value: unknown }) {
	const rows = Array.isArray(value) ? value : []
	if (rows.length && rows.every(row => row && typeof row === 'object' && !Array.isArray(row))) {
		const columns = [...new Set(rows.flatMap(row => Object.keys(row)))]
		return (
			<table>
				<thead>
					<tr>
						{columns.map(column => (
							<th key={column} scope="col">
								{column}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{rows.map(row => (
						<tr key={JSON.stringify(row)}>
							{columns.map(column => (
								<td key={column}>{format(row[column])}</td>
							))}
						</tr>
					))}
				</tbody>
			</table>
		)
	}
	return <>{format(value)}</>
}

export default function Catalog() {
	const [params, setParams] = useSearchParams()
	const { revision } = useBuild()
	const offset = Math.max(0, Number.parseInt(params.get('offset') ?? '0', 10) || 0)
	const query = params.get('q') ?? ''
	const kindParam = params.get('kind') ?? ''
	const kind = kindParam in kindLabels ? (kindParam as Kind) : undefined
	const id = params.get('id')
	const [text, setText] = useState(query)

	useEffect(() => {
		if (text === query) return
		const timer = setTimeout(
			() =>
				setParams(
					previous => {
						const next = new URLSearchParams(previous)
						next.delete('offset')
						if (text) next.set('q', text)
						else next.delete('q')
						return next
					},
					{ replace: true }
				),
			250
		)
		return () => clearTimeout(timer)
	}, [text, query, setParams])

	const results = trpc.catalog.search.useQuery(
		{ query, revision, offset, kinds: kind ? [kind] : undefined, limit: 100 },
		{ placeholderData: keepPreviousData }
	)
	const detail = trpc.catalog.get.useQuery({ revision, id: id ?? '' }, { enabled: Boolean(id), retry: false })
	const href = (changes: Record<string, string | null>) => {
		const next = new URLSearchParams(params)
		for (const [key, value] of Object.entries(changes)) {
			if (value) next.set(key, value)
			else next.delete(key)
		}
		return `?${next}`
	}
	const entry = detail.data?.entry
	const groups = Object.entries(detail.data?.related ?? {}).filter(([, items]) => items.length > 0)

	return (
		<main className="page">
			<header>
				<h1>Catalog</h1>
				<CatalogNotice />
			</header>
			<form role="search" className="actions" onSubmit={event => event.preventDefault()}>
				<label className="min-w-[min(100%,320px)] flex-1">
					Search
					<input
						type="search"
						value={text}
						onChange={event => setText(event.target.value)}
						placeholder="Name, text, tag or stat ID"
					/>
				</label>
				<label>
					Kind
					<select
						value={kind ?? ''}
						onChange={event =>
							setParams(previous => {
								const next = new URLSearchParams(previous)
								next.delete('offset')
								if (event.target.value) next.set('kind', event.target.value)
								else next.delete('kind')
								return next
							})
						}
					>
						<option value="">All kinds</option>
						{Object.entries(kindLabels).map(([value, label]) => (
							<option key={value} value={value}>
								{label}
							</option>
						))}
					</select>
				</label>
			</form>
			<div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
				<section className="panel" aria-labelledby="catalog-results">
					<h2 id="catalog-results">Results</h2>
					{results.error && (
						<p className="error" role="alert">
							{results.error.message}
						</p>
					)}
					{results.data && (
						<p className="muted" aria-live="polite">
							{results.data.total === 1 ? '1 record' : `${results.data.total} records`}
							{results.data.total > results.data.results.length &&
								`, showing ${offset + 1}–${offset + results.data.results.length}`}
						</p>
					)}
					<div className="actions">
						{offset > 0 && <Link to={href({ offset: String(Math.max(0, offset - 100)) })}>← Previous</Link>}
						{results.data && offset + 100 < results.data.total && (
							<Link to={href({ offset: String(offset + 100) })}>Next →</Link>
						)}
					</div>
					<ul className="grid gap-1">
						{results.data?.results.map(result => (
							<li key={result.id} className="flex items-baseline justify-between gap-3">
								<Link to={href({ id: result.id })} aria-current={result.id === id ? 'true' : undefined}>
									{result.name}
								</Link>
								<span className="muted shrink-0 text-[0.8rem]">{kindLabels[result.kind]}</span>
							</li>
						))}
					</ul>
				</section>
				<section className="panel" aria-live="polite" aria-labelledby="catalog-detail">
					{!id && (
						<>
							<h2 id="catalog-detail">Record</h2>
							<p className="muted">Select a record to see its values and linked records.</p>
						</>
					)}
					{detail.error && (
						<p className="error" role="alert">
							{detail.error.message}
						</p>
					)}
					{entry && (
						<>
							<div>
								<p className="muted text-[0.8rem]">{kindLabels[entry.kind]}</p>
								<h2 id="catalog-detail">{entry.name}</h2>
								{entry.kind === 'base' && (
									<CheckMods
										key={entry.id}
										base={entry.id}
										revision={detail.data?.catalog.revision}
									/>
								)}
							</div>
							{entry.text && <p className="whitespace-pre-line">{entry.text}</p>}
							{entry.tags.length > 0 && (
								<p className="flex flex-wrap gap-1.5">
									{entry.tags.map(tag => (
										<Chip key={tag} to={`/catalog?q=${encodeURIComponent(tag)}`}>
											{tag}
										</Chip>
									))}
								</p>
							)}
							{entry.stats.length > 0 && (
								<div className="grid gap-1.5">
									<h3>Stat IDs</h3>
									<p className="flex flex-wrap gap-1.5">
										{entry.stats.map(stat => (
											<Chip key={stat} to={`/mechanics?stat=${encodeURIComponent(stat)}`}>
												{stat}
											</Chip>
										))}
									</p>
								</div>
							)}
							<table>
								<tbody>
									{Object.entries(entry.fields)
										.filter(([key]) => !linkedFields.has(key))
										.map(([key, value]) => (
											<tr key={key}>
												<th scope="row" className="align-top">
													{key}
												</th>
												<td>
													<FieldValue value={value} />
												</td>
											</tr>
										))}
									<tr>
										<th scope="row">source</th>
										<td>
											{entry.source} · ID {entry.id}
										</td>
									</tr>
								</tbody>
							</table>
							{groups.map(([group, items]) => (
								<div key={group} className="grid gap-1.5">
									<h3>{groupLabels[group] ?? group}</h3>
									<ul className="grid gap-1">
										{items.map(item => (
											<li key={item.id} className="flex items-baseline justify-between gap-3">
												<Link to={href({ id: item.id })}>{item.name}</Link>
												<span className="muted text-right text-[0.8rem]">
													{item.note ?? kindLabels[item.kind as Kind]}
												</span>
											</li>
										))}
									</ul>
								</div>
							))}
						</>
					)}
				</section>
			</div>
		</main>
	)
}

function CheckMods({ base, revision }: { base: string; revision?: string }) {
	const [input, setInput] = useState<{ mods: string[]; item_level?: number }>()
	const result = trpc.rules.mods.useQuery(
		{ base, revision, mods: input?.mods ?? [], item_level: input?.item_level },
		{ enabled: !!input }
	)
	return (
		<details>
			<summary>Check item modifiers</summary>
			<form
				className="actions"
				onSubmit={event => {
					event.preventDefault()
					const data = new FormData(event.currentTarget)
					setInput({
						mods: String(data.get('mods'))
							.split('\n')
							.map(line => line.trim())
							.filter(Boolean),
						item_level: Number(data.get('level')) || undefined
					})
				}}
			>
				<label>
					Modifier IDs or names, one per line
					<textarea name="mods" required />
				</label>
				<label>
					Item level
					<input name="level" type="number" min="1" max="100" />
				</label>
				<button type="submit">Check</button>
			</form>
			{result.error && <p role="alert">{result.error.message}</p>}
			{result.data && <Findings {...result.data} />}
		</details>
	)
}
