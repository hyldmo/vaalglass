import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import {
	ask,
	type Check,
	defaults,
	evaluate,
	type Filter,
	type Filters,
	type Listing,
	normal,
	type Stat,
	span,
	tradeLink,
	verified
} from '../../workers/src/companion/price'
import { useAccount } from '../lib/account'
import { trpc } from '../lib/trpc'

export function meta() {
	return [{ title: 'Price check · Vaalglass' }]
}

const INSPECTOR = 'price-inspector'

function age(iso: string) {
	const minutes = Math.max(0, (Date.now() - Date.parse(iso)) / 60_000)
	if (Number.isNaN(minutes)) return null
	const [value, unit] =
		minutes < 120 ? [minutes, 'minute'] : minutes < 2880 ? [minutes / 60, 'hour'] : [minutes / 1440, 'day']
	const whole = Math.floor(value)
	return `${whole} ${unit}${whole === 1 ? '' : 's'}`
}

const number = (value: number) => String(Number(value.toFixed(1)))
function show(stat: Stat, entry: Parameters<Stat['read']>[0]) {
	const value = stat.read(entry)
	return value === undefined ? '—' : number(value) + stat.unit
}

export default function Price() {
	const { user, button, form, error } = useAccount()
	return (
		<main className="page">
			<h1>Price check</h1>
			{user ? (
				<Latest />
			) : (
				<>
					<p>Sign in to see the rare items you price with F7 in Path of Exile 2.</p>
					<div className="actions">{button}</div>
					{error && (
						<p className="error" role="alert">
							{error}
						</p>
					)}
					{form}
				</>
			)}
		</main>
	)
}

function Latest() {
	const latest = trpc.helper.itemCheck.useQuery(undefined, { refetchInterval: 3000 })
	if (latest.error)
		return (
			<p className="error" role="alert">
				{latest.error.message}
			</p>
		)
	if (latest.data === undefined) return null
	if (!latest.data)
		return (
			<section className="panel price">
				<p>
					Price checks are off until you turn on Price rares and check Waystones (F7) in the tray menu of the{' '}
					<Link to="/helper">desktop helper</Link>. Then hover a rare item in Path of Exile 2 and press F7.
					The check appears here.
				</p>
				<p className="muted">
					F7 copies the item with Ctrl+C, which replaces your clipboard. The item text goes through Vaalglass
					to StashSage. Vaalglass keeps only the parsed stats.
				</p>
			</section>
		)
	// A new check starts again from its suggested filters.
	return <Panel key={latest.data.checkedAt} check={latest.data} />
}

function Panel({ check }: { check: Check }) {
	const [suggested] = useState(() => defaults(check))
	const [filters, setFilters] = useState<Filters>(suggested)
	const [more, setMore] = useState(false)
	const [shown, setShown] = useState<{ listing: Listing; held: boolean } | null>(null)
	const rows = useRef<HTMLDivElement>(null)
	const { stats, matches, range, reason, invalid } = evaluate(check, filters)
	const { url, manual } = tradeLink(check, filters)
	// Suggested stats first, in the order of the suggestions.
	const rank = (stat: Stat) => (Object.keys(suggested).indexOf(stat.key) + stats.length + 1) % (stats.length + 1)
	const ordered = [...stats].sort((a, b) => rank(a) - rank(b))
	const visible = ordered.filter(stat => more || filters[stat.key]?.on || stat.key in suggested)
	const columns = Object.keys(suggested)
		.slice(0, 2)
		.flatMap(key => stats.filter(stat => stat.key === key))
	const grid = { gridTemplateColumns: `repeat(${columns.length}, 4.25rem) minmax(0, 1fr) auto` }
	const asOf = check.asOf && age(check.asOf)

	useEffect(() => {
		const release = (event: KeyboardEvent) => event.key === 'Escape' && setShown(null)
		document.addEventListener('keydown', release)
		return () => document.removeEventListener('keydown', release)
	}, [])

	function update(key: string, change: Partial<Filter>) {
		setFilters(current => ({ ...current, [key]: { ...(current[key] ?? { on: false }), ...change } }))
		setShown(null)
	}
	const bound = (input: HTMLInputElement) => (input.value === '' ? undefined : input.valueAsNumber)
	const extra = (listing: Listing) =>
		(listing.mods ?? [])
			.filter(mod => !check.item.mods.some(own => normal(own.pattern) === normal(mod.pattern)))
			.slice(0, 2)
			.map(mod => mod.display)
			.join(' · ')

	return (
		<section className="panel price">
			<header className="price-head">
				<strong>
					<kbd>F7</kbd> Vaalglass
				</strong>
				<span>
					Rare {check.item.itemClass} · {check.league || 'League unknown'}
				</span>
			</header>
			<h2>
				{check.item.name} · {check.item.base}
			</h2>
			<div aria-live="polite">
				<div className="price-summary">
					<span className={range ? 'price-estimate' : 'price-estimate plain'}>
						{range ? span(range) : reason}
					</span>
					<span className="muted">
						{range ? 'Typical asking range' : check.error || invalid ? '' : 'No range'}
					</span>
				</div>
				{check.error ? (
					<p className="error">{check.error}</p>
				) : (
					<p className="meta-strip">StashSage · {asOf ? `Snapshot ${asOf} old` : 'Age unknown'}</p>
				)}
			</div>

			<form className="price-filters" onSubmit={event => event.preventDefault()}>
				<div className="table-head">
					<h3>Match on</h3>
					<button
						type="button"
						className="table-link"
						onClick={() => {
							setFilters(suggested)
							setMore(false)
							setShown(null)
						}}
					>
						Reset to defaults
					</button>
				</div>
				<div id="price-fields" className="price-fields">
					<div className="price-filter price-filter-head">
						<span>Stat</span>
						<span>Yours</span>
						<span>Min</span>
						<span>Max</span>
					</div>
					{visible.map(stat => {
						const { on, min, max } = filters[stat.key] ?? { on: false }
						const wrong = on && min !== undefined && max !== undefined && min > max
						// An unchecked stat offers your own value as its minimum, as the wireframe does.
						const own = stat.read(check.item)
						const preset = own ? Number(own.toFixed(2)) : undefined
						return (
							<div key={stat.key} className="price-filter">
								<label className="inline">
									<input
										type="checkbox"
										checked={on}
										onChange={event =>
											update(stat.key, { on: event.currentTarget.checked, min: min ?? preset })
										}
									/>
									{stat.label}
								</label>
								<span>{show(stat, check.item)}</span>
								<input
									type="number"
									step="any"
									placeholder="Any"
									aria-label={`${stat.label} minimum`}
									aria-invalid={wrong}
									disabled={!on}
									value={min ?? (on ? '' : (preset ?? ''))}
									onChange={event => update(stat.key, { min: bound(event.currentTarget) })}
								/>
								<input
									type="number"
									step="any"
									placeholder="Any"
									aria-label={`${stat.label} maximum`}
									aria-invalid={wrong}
									disabled={!on}
									value={max ?? ''}
									onChange={event => update(stat.key, { max: bound(event.currentTarget) })}
								/>
							</div>
						)
					})}
				</div>
				<div className="table-head">
					<button
						type="button"
						className="table-link"
						aria-expanded={more}
						aria-controls="price-fields"
						onClick={() => setMore(!more)}
					>
						{more
							? '− Fewer stats'
							: `+ More stats (${stats.length - stats.filter(s => filters[s.key]?.on || s.key in suggested).length})`}
					</button>
					<small className="muted">Filter saved matches</small>
				</div>
			</form>

			<div
				className="price-results"
				onPointerLeave={() => {
					if (!(shown?.held || rows.current?.matches(':focus-within'))) setShown(null)
				}}
			>
				<div className="table-head">
					<h3>
						{check.error
							? 'Trade filters ready'
							: `${matches.length} of ${check.listings.length} saved items match`}
					</h3>
					<small className="muted">{check.item.base}</small>
				</div>
				{matches.length > 0 && (
					<div className="price-list-head" style={grid}>
						{columns.map(stat => (
							<span key={stat.key}>{stat.label}</span>
						))}
						<span>Other rolls</span>
						<span>Ask</span>
					</div>
				)}
				<div ref={rows}>
					{matches.map(listing => {
						const rolls = extra(listing)
						const unconfirmed = !verified(check.item, listing)
						return (
							<button
								key={check.listings.indexOf(listing)}
								type="button"
								className={
									shown?.held && shown.listing === listing ? 'price-offer held' : 'price-offer'
								}
								style={grid}
								aria-label={[
									listing.name,
									ask(listing.price),
									unconfirmed && 'Base not confirmed',
									rolls,
									'Compare'
								]
									.filter(Boolean)
									.join(' · ')}
								aria-controls={INSPECTOR}
								aria-expanded={shown?.listing === listing}
								onPointerEnter={event => {
									if (event.pointerType !== 'touch')
										setShown(s => (s?.held ? s : { listing, held: false }))
								}}
								onFocus={event => {
									if (event.currentTarget.matches(':focus-visible'))
										setShown({ listing, held: false })
								}}
								onBlur={() => setShown(s => (s?.listing === listing ? null : s))}
								onClick={() =>
									setShown(s => (s?.held && s.listing === listing ? null : { listing, held: true }))
								}
							>
								{columns.map(stat => (
									<span key={stat.key}>{show(stat, listing)}</span>
								))}
								<span className="muted">
									{unconfirmed && <em className="price-flag">Base not confirmed</em>}
									{unconfirmed && rolls && ' · '}
									{rolls || (unconfirmed ? '' : '—')}
								</span>
								<strong>{ask(listing.price)}</strong>
							</button>
						)
					})}
				</div>
				<p className="meta-strip">
					{check.error
						? 'The filters still work for a trade search.'
						: invalid
							? 'Each minimum must be at or below its maximum.'
							: !matches.length
								? 'Widen a limit or uncheck a stat to see more items.'
								: 'Hover or focus to compare. Click or tap to keep open.'}
				</p>
				<footer className="price-footer">
					<button
						type="button"
						className="outline-button"
						disabled={invalid || !url}
						onClick={() => url && window.open(url, '_blank', 'noopener')}
					>
						Open live trade ↗
					</button>
				</footer>
				{!url ? (
					<p className="meta-strip">Live trade needs a league, and Vaalglass found no supported league.</p>
				) : invalid ? (
					<p className="meta-strip">Fix the limits before opening trade.</p>
				) : (
					manual.length > 0 && <p className="meta-strip">Enter by hand: {manual.join(' · ')}</p>
				)}
				<aside
					id={INSPECTOR}
					className="panel price-inspector"
					aria-label="Item comparison"
					aria-live="polite"
					hidden={!shown}
				>
					{shown && (
						<>
							<div className="table-head">
								<h3>{shown.listing.name}</h3>
								<strong>{ask(shown.listing.price)}</strong>
							</div>
							{!verified(check.item, shown.listing) && (
								<p className="meta-strip">Base not confirmed · Not used for the range</p>
							)}
							<table>
								<thead>
									<tr>
										<th>Stat</th>
										<th>Yours</th>
										<th>Listing</th>
										<th>Change</th>
									</tr>
								</thead>
								<tbody>
									{ordered.map(stat => {
										const yours = stat.read(check.item)
										const theirs = stat.read(shown.listing)
										const diff =
											yours === undefined || theirs === undefined
												? 0
												: Number((theirs - yours).toFixed(1))
										return (
											<tr
												key={stat.key}
												className={diff && !filters[stat.key]?.on ? 'emphasis' : undefined}
											>
												<td>{stat.label}</td>
												<td>{show(stat, check.item)}</td>
												<td>{show(stat, shown.listing)}</td>
												<td>
													{diff
														? `${diff > 0 ? '+' : '−'}${Math.abs(diff)}${stat.unit === '%' ? ' pp' : ''}`
														: '—'}
												</td>
											</tr>
										)
									})}
								</tbody>
							</table>
							<p className="meta-strip">
								pp = percentage points ·{' '}
								{shown.held ? 'Click again or press Esc to release' : 'Click to keep open'}
							</p>
						</>
					)}
				</aside>
			</div>
		</section>
	)
}
