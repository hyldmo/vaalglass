import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import {
	age,
	ask,
	type Check,
	card,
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
import { Button } from '../ui/button'
import { Checkbox } from '../ui/checkbox'
import { cn } from '../ui/cn'
import { Input } from '../ui/input'
import { Page } from '../ui/page'
import { Panel, panelClass } from '../ui/panel'

export function meta() {
	return [{ title: 'Price check · Vaalglass' }]
}

const INSPECTOR = 'price-inspector'

const number = (value: number) => String(Number(value.toFixed(1)))
function show(stat: Stat, entry: Parameters<Stat['read']>[0]) {
	const value = stat.read(entry)
	return value === undefined ? '—' : number(value) + stat.unit
}

export default function Price() {
	const { user, button, form, error } = useAccount()
	return (
		<Page>
			<h1>Price check</h1>
			{user ? (
				<Latest />
			) : (
				<>
					<p>Sign in to see the rare items you price with F7 in Path of Exile 2.</p>
					<div className="actions">{button}</div>
					{error && (
						<p className="error text-[#ffb0a7]" role="alert">
							{error}
						</p>
					)}
					{form}
				</>
			)}
		</Page>
	)
}

function Latest() {
	const latest = trpc.helper.itemCheck.useQuery(undefined, { refetchInterval: 3000 })
	if (latest.error)
		return (
			<p className="error text-[#ffb0a7]" role="alert">
				{latest.error.message}
			</p>
		)
	if (latest.data === undefined) return null
	if (!latest.data)
		return (
			<Panel className="price w-[min(100%,30rem)] tabular-nums [&_kbd]:border [&_kbd]:border-gold-dim [&_kbd]:border-solid [&_kbd]:px-[6px] [&_kbd]:py-px [&_kbd]:text-gold-hi [&_kbd]:shadow-[0_1px_var(--color-gold-dim)] [&_kbd]:[font:600_0.78rem_var(--font-sans)]">
				<p>
					Price checks are off until you turn on Price rares and check Waystones (F7) in the tray menu of the{' '}
					<Link to="/helper">desktop helper</Link>. Then hover a rare item in Path of Exile 2 and press F7.
					The check appears here.
				</p>
				<p className="muted text-muted">
					F7 copies the item with Ctrl+C, which replaces your clipboard. The helper searches the official
					trade site for items that are at least as good. If none is listed, StashSage's price models on your
					PC estimate the price. If they have no model for the item, its text goes through Vaalglass to
					StashSage. Vaalglass keeps only the parsed stats and the listings.
				</p>
			</Panel>
		)
	// A new check starts again from its suggested filters.
	return <Result key={latest.data.checkedAt} check={latest.data} />
}

function Result({ check }: { check: Check }) {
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
	// The trade site's listings price the item as on the in-game card: each is at least as good, so the lowest ask leads.
	const live = check.total ? card(check) : undefined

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
		<Panel className="price w-[min(100%,30rem)] tabular-nums [&_kbd]:border [&_kbd]:border-gold-dim [&_kbd]:border-solid [&_kbd]:px-[6px] [&_kbd]:py-px [&_kbd]:text-gold-hi [&_kbd]:shadow-[0_1px_var(--color-gold-dim)] [&_kbd]:[font:600_0.78rem_var(--font-sans)]">
			<header className="price-head flex flex-wrap items-center justify-between gap-1.5 border-b border-b-outline border-solid pb-[10px] text-[0.86rem] text-muted [&>:first-child]:text-ink">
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
				<div className="price-summary mb-[2px] flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
					<span
						className={
							range || live || check.estimate
								? 'price-estimate text-gold-hi [font:600_1.9rem/1.25_var(--font-display)] [&.plain]:text-[1.3rem]'
								: 'price-estimate plain text-gold-hi [font:600_1.9rem/1.25_var(--font-display)] [&.plain]:text-[1.3rem]'
						}
					>
						{live ? live.price : range ? span(range) : check.estimate ? `~${ask(check.estimate)}` : reason}
					</span>
					<span className="muted text-muted">
						{live
							? live.source
							: range
								? 'Typical asking range'
								: check.error || invalid
									? ''
									: check.estimate
										? `StashSage estimate · ${reason}`
										: 'No range'}
					</span>
				</div>
				{check.error ? (
					<p className="error text-[#ffb0a7]">{check.error}</p>
				) : (
					<p className="meta-strip text-[0.84rem] text-muted">
						{check.total
							? 'Live from the official trade site'
							: `StashSage · ${asOf ? `Snapshot ${asOf} old` : 'Age unknown'}${check.total === 0 ? ' · None as good listed on trade' : ''}`}
					</p>
				)}
			</div>

			<form
				className="price-filters grid gap-2 border-outline border-y border-dashed px-0 py-[10px]"
				onSubmit={event => event.preventDefault()}
			>
				<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
					<h3>Match on</h3>
					<button
						type="button"
						className="table-link border-0 bg-transparent p-0 text-left font-normal text-gold-hi hover:underline"
						onClick={() => {
							setFilters(suggested)
							setMore(false)
							setShown(null)
						}}
					>
						Reset to defaults
					</button>
				</div>
				<div id="price-fields" className="price-fields grid gap-1.5">
					<div className="price-filter price-filter-head grid grid-cols-[minmax(0,1fr)_15%_17%_17%] items-center gap-x-1.5 text-[0.78rem] text-[0.88rem] text-muted max-[390px]:gap-x-1 max-[390px]:text-[0.8rem] [&:has(:checked)_label]:font-semibold [&:has(:checked)_label]:text-gold-hi [&>span:first-child]:text-left [&>span:nth-last-child(-n+2)]:pr-[7px] [&>span]:text-right [&_input::-webkit-inner-spin-button]:appearance-none [&_input[type=number]]:h-[30px] [&_input[type=number]]:px-[6px] [&_input[type=number]]:py-[2px] [&_input[type=number]]:text-right [&_input[type=number]]:[appearance:textfield] [&_label]:flex [&_label]:min-h-[30px] [&_label]:items-center [&_label]:gap-2 [&_label]:leading-[1.2]">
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
							<div
								key={stat.key}
								className="price-filter grid grid-cols-[minmax(0,1fr)_15%_17%_17%] items-center gap-x-1.5 text-[0.88rem] max-[390px]:gap-x-1 max-[390px]:text-[0.8rem] [&:has(:checked)_label]:font-semibold [&:has(:checked)_label]:text-gold-hi [&>span]:text-right [&_input::-webkit-inner-spin-button]:appearance-none [&_input[type=number]]:h-[30px] [&_input[type=number]]:px-[6px] [&_input[type=number]]:py-[2px] [&_input[type=number]]:text-right [&_input[type=number]]:[appearance:textfield] [&_label]:flex [&_label]:min-h-[30px] [&_label]:items-center [&_label]:gap-2 [&_label]:leading-[1.2]"
							>
								<label className="inline">
									<Checkbox
										checked={on}
										onChange={next => update(stat.key, { on: next, min: min ?? preset })}
									/>
									{stat.label}
								</label>
								<span>{show(stat, check.item)}</span>
								<Input
									type="number"
									step="any"
									placeholder="Any"
									aria-label={`${stat.label} minimum`}
									aria-invalid={wrong}
									disabled={!on}
									value={min ?? (on ? '' : (preset ?? ''))}
									onChange={event => update(stat.key, { min: bound(event.currentTarget) })}
								/>
								<Input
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
				<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
					<button
						type="button"
						className="table-link border-0 bg-transparent p-0 text-left font-normal text-gold-hi hover:underline"
						aria-expanded={more}
						aria-controls="price-fields"
						onClick={() => setMore(!more)}
					>
						{more
							? '− Fewer stats'
							: `+ More stats (${stats.length - stats.filter(s => filters[s.key]?.on || s.key in suggested).length})`}
					</button>
					<small className="muted text-muted">Filter saved matches</small>
				</div>
			</form>

			<div
				className="price-results relative grid gap-2"
				onPointerLeave={() => {
					if (!(shown?.held || rows.current?.matches(':focus-within'))) setShown(null)
				}}
			>
				<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
					<h3>
						{check.error
							? 'Trade filters ready'
							: `${matches.length} of ${check.listings.length} saved items match`}
					</h3>
					<small className="muted text-muted">{check.item.base}</small>
				</div>
				{matches.length > 0 && (
					<div
						className="price-list-head grid items-center gap-x-1.5 px-[6px] py-0 text-left text-[0.78rem] text-muted leading-[1.2] [overflow-wrap:normal] max-[390px]:px-1"
						style={grid}
					>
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
									shown?.held && shown.listing === listing
										? 'price-offer held [&.price-offer.held]:bg-[#23170f]! [&.price-offer.held]:[box-shadow:inset_3px_0_var(--color-gold),inset_0_0_0_1px_var(--color-gold-dim)]! [&.price-offer:focus-visible]:bg-[#1d140e] [&.price-offer:focus-visible]:[box-shadow:inset_3px_0_var(--color-gold)] [&.price-offer:hover]:bg-[#1d140e] [&.price-offer:hover]:[box-shadow:inset_3px_0_var(--color-gold)] [&.price-offer[aria-expanded=true]]:bg-[#1d140e] [&.price-offer[aria-expanded=true]]:[box-shadow:inset_3px_0_var(--color-gold)] [&.price-offer]:grid [&.price-offer]:min-h-9 [&.price-offer]:w-full [&.price-offer]:items-center [&.price-offer]:gap-x-1.5 [&.price-offer]:border-outline [&.price-offer]:border-solid [&.price-offer]:bg-transparent [&.price-offer]:p-1.5 [&.price-offer]:text-left [&.price-offer]:font-normal [&.price-offer]:text-[0.88rem] [&.price-offer]:text-ink [&.price-offer]:[border-width:1px_0_0] max-[390px]:[&.price-offer]:px-1 max-[390px]:[&.price-offer]:text-[0.8rem] [&_span:nth-last-child(2)]:text-[0.8rem] max-[390px]:[&_span:nth-last-child(2)]:text-[0.74rem] [&_strong]:whitespace-nowrap [&_strong]:text-gold-hi'
										: 'price-offer [&.price-offer.held]:bg-[#23170f]! [&.price-offer.held]:[box-shadow:inset_3px_0_var(--color-gold),inset_0_0_0_1px_var(--color-gold-dim)]! [&.price-offer:focus-visible]:bg-[#1d140e] [&.price-offer:focus-visible]:[box-shadow:inset_3px_0_var(--color-gold)] [&.price-offer:hover]:bg-[#1d140e] [&.price-offer:hover]:[box-shadow:inset_3px_0_var(--color-gold)] [&.price-offer[aria-expanded=true]]:bg-[#1d140e] [&.price-offer[aria-expanded=true]]:[box-shadow:inset_3px_0_var(--color-gold)] [&.price-offer]:grid [&.price-offer]:min-h-9 [&.price-offer]:w-full [&.price-offer]:items-center [&.price-offer]:gap-x-1.5 [&.price-offer]:border-outline [&.price-offer]:border-solid [&.price-offer]:bg-transparent [&.price-offer]:p-1.5 [&.price-offer]:text-left [&.price-offer]:font-normal [&.price-offer]:text-[0.88rem] [&.price-offer]:text-ink [&.price-offer]:[border-width:1px_0_0] max-[390px]:[&.price-offer]:px-1 max-[390px]:[&.price-offer]:text-[0.8rem] [&_span:nth-last-child(2)]:text-[0.8rem] max-[390px]:[&_span:nth-last-child(2)]:text-[0.74rem] [&_strong]:whitespace-nowrap [&_strong]:text-gold-hi'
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
								<span className="muted text-muted">
									{unconfirmed && (
										<em className="price-flag text-[#ffb0a7] not-italic">Base not confirmed</em>
									)}
									{unconfirmed && rolls && ' · '}
									{rolls || (unconfirmed ? '' : '—')}
								</span>
								<strong>{ask(listing.price)}</strong>
							</button>
						)
					})}
				</div>
				<p className="meta-strip text-[0.84rem] text-muted">
					{check.error
						? 'The filters still work for a trade search.'
						: invalid
							? 'Each minimum must be at or below its maximum.'
							: !matches.length
								? 'Widen a limit or uncheck a stat to see more items.'
								: 'Hover or focus to compare. Click or tap to keep open.'}
				</p>
				<footer className="price-footer border-t border-t-outline border-solid pt-[10px]">
					<Button
						type="button"
						variant="outline"
						disabled={invalid || !url}
						onClick={() => url && window.open(url, '_blank', 'noopener')}
					>
						Open live trade ↗
					</Button>
				</footer>
				{!url ? (
					<p className="meta-strip text-[0.84rem] text-muted">
						Live trade needs a league, and Vaalglass found no supported league.
					</p>
				) : invalid ? (
					<p className="meta-strip text-[0.84rem] text-muted">Fix the limits before opening trade.</p>
				) : (
					manual.length > 0 && (
						<p className="meta-strip text-[0.84rem] text-muted">Enter by hand: {manual.join(' · ')}</p>
					)
				)}
				<aside
					id={INSPECTOR}
					className={cn(
						panelClass,
						'price-inspector [&.price-inspector]:mt-1 [&.price-inspector]:gap-2 [&.price-inspector]:shadow-[0_6px_18px_#0008] min-[1180px]:[&.price-inspector]:absolute min-[1180px]:[&.price-inspector]:top-0 min-[1180px]:[&.price-inspector]:left-[calc(100%_+_52px)] min-[1180px]:[&.price-inspector]:m-0 min-[1180px]:[&.price-inspector]:w-[21rem] [&_:is(td,th):first-child]:text-left [&_:is(td,th)]:px-[6px] [&_:is(td,th)]:py-1 [&_:is(td,th)]:text-right [&_table]:text-[0.86rem] [&_td:not(:first-child)]:whitespace-nowrap [&_tr.emphasis]:bg-[#23170f] [&_tr.emphasis]:font-semibold [&_tr.emphasis]:text-gold-hi'
					)}
					aria-label="Item comparison"
					aria-live="polite"
					hidden={!shown}
				>
					{shown && (
						<>
							<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
								<h3>{shown.listing.name}</h3>
								<strong>{ask(shown.listing.price)}</strong>
							</div>
							{!verified(check.item, shown.listing) && (
								<p className="meta-strip text-[0.84rem] text-muted">
									Base not confirmed · Not used for the range
								</p>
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
							<p className="meta-strip text-[0.84rem] text-muted">
								pp = percentage points ·{' '}
								{shown.held ? 'Click again or press Esc to release' : 'Click to keep open'}
							</p>
						</>
					)}
				</aside>
			</div>
		</Panel>
	)
}
