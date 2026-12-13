import { useState } from 'react'
import { Link } from 'react-router'
import type { NormalizedBuild } from '../../workers/src/build'
import { engineOptions } from '../../workers/src/combat/service'
import { compareUpgrade, valueBuild } from '../../workers/src/companion/economy'
import { categories, currencies } from '../../workers/src/companion/market'
import type { Calculator } from '../../workers/src/engine'
import { useCalculation } from '../combat/local'
import { useBuild } from '../lib/build'
import { trpc, trpcClient } from '../lib/trpc'

const quotes = (league: string, category: Category, currency: Currency) =>
	trpcClient.companion.prices.query({ league, category, currency })
type Prices = { league: string; currency: Currency }
async function priceUpgrade(
	{
		league,
		currency,
		cost,
		baseline,
		candidate
	}: Prices & { baseline: NormalizedBuild; candidate: NormalizedBuild; cost?: number },
	calculate: Calculator
) {
	const pair = await calculate(
		[baseline, candidate].map(b => engineOptions(b, { build: b.xml, clean: false }))
	).catch((e: unknown) => {
		if (e instanceof Error && e.name === 'AbortError') throw e
		return e instanceof Error ? e.message : 'Calculator unavailable.'
	})
	if (typeof pair === 'string') {
		const result = await compareUpgrade(baseline, candidate, league, currency, cost, quotes)
		return { ...result, stats_source: `${pair} ${result.stats_source}` }
	}
	const [before, after] = pair
	const result = await compareUpgrade(
		{ ...baseline, stats: before.stats },
		{ ...candidate, stats: after.stats },
		league,
		currency,
		cost,
		quotes
	)
	return {
		...result,
		stats_source: `Browser PoB2 · ${before.version.revision} · ${before.skill} (set ${before.weaponSet}) → ${after.skill} (set ${after.weaponSet})`
	}
}
type Category = (typeof categories)[number]
type Currency = (typeof currencies)[number]
const currencyNames: Record<Currency, string> = { exalted: 'Exalted Orbs', divine: 'Divine Orbs', chaos: 'Chaos Orbs' }
// Inline, because the page rule for buttons would override Tailwind utilities.
const linkButton = { background: 'none', border: 0, padding: 0, color: 'var(--accent)', textAlign: 'left' } as const
const format = (value: number) => value.toLocaleString(undefined, { maximumSignificantDigits: 4 })

function Source({ result }: { result: { source: string; league: string; observed_at: string; stale: boolean } }) {
	return (
		<p className="muted">
			{result.source} · {result.league} · Checked {new Date(result.observed_at).toLocaleString()}
			{result.stale && ' · poe.ninja is unavailable, so this is the last stored copy'}
		</p>
	)
}

function Unpriced({ items }: { items: { slot: string; name: string; reason: string }[] }) {
	if (!items.length) return null
	return (
		<details>
			<summary>{items.length} items without a price</summary>
			<ul>
				{items.map(item => (
					<li key={item.slot}>
						{item.slot} · {item.name}: <span className="muted">{item.reason}</span>
					</li>
				))}
			</ul>
		</details>
	)
}

export function meta() {
	return [{ title: 'Market · Vaalglass' }]
}

function Exchange({ league }: { league: string }) {
	const [hour, setHour] = useState(() =>
		new Date(Math.floor(Date.now() / 3600000) * 3600000 - 7200000).toISOString().slice(0, 16)
	)
	const [query, setQuery] = useState('')
	const read = trpc.companion.hour.useQuery(
		{ league, hour: Date.parse(`${hour}Z`) / 1000 },
		{ enabled: false, retry: false }
	)
	const pairs = read.data?.markets.filter(m =>
		m.market_pair.some(id => id.toLowerCase().includes(query.toLowerCase()))
	)
	return (
		<section className="panel">
			<h2>GGG exchange archive</h2>
			<p className="muted">Hourly volume for {league}. GGG publishes completed hours only.</p>
			<div className="actions">
				<label>
					Hour (UTC)
					<input type="datetime-local" step="3600" value={hour} onChange={e => setHour(e.target.value)} />
				</label>
				<button type="button" disabled={!hour || read.isFetching} onClick={() => read.refetch()}>
					Read hour
				</button>
			</div>
			{read.error && <p role="alert">{read.error.message}</p>}
			{read.data && (
				<>
					<a href={read.data.source}>GGG · {new Date(read.data.hour * 1000).toUTCString()}</a>
					<label>
						Filter currency IDs
						<input type="search" value={query} onChange={e => setQuery(e.target.value)} />
					</label>
					<p>{pairs?.length} traded pairs</p>
					<div className="max-h-80 overflow-auto">
						<table>
							<thead>
								<tr>
									<th>First currency · volume</th>
									<th>Second currency · volume</th>
								</tr>
							</thead>
							<tbody>
								{pairs?.map(m => (
									<tr key={m.market_pair.join('|')}>
										{m.market_pair.map(id => (
											<td key={id} title={id}>
												{id.split('/').at(-1)} · {format(m.volume_traded[id])}
											</td>
										))}
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</>
			)}
		</section>
	)
}

export default function Trade() {
	const { build, baseline } = useBuild()
	const [league, setLeague] = useState<string>()
	const [currency, setCurrency] = useState<Currency>('exalted')
	const [category, setCategory] = useState<Category>('Currency')
	const [query, setQuery] = useState('')
	const [item, setItem] = useState('')
	const [cost, setCost] = useState('')
	const leagues = trpc.companion.leagues.useQuery()
	const prices = trpc.companion.prices.useQuery({ league, category, currency })
	const history = prices.data?.prices.find(price => price.id === item)
	const activeLeague = league ?? leagues.data?.leagues[0]?.id
	const value = useCalculation(
		({ build, league, currency }: Prices & { build: NormalizedBuild }) =>
			valueBuild(build, league, currency, quotes),
		currencyNames,
		activeLeague,
		currency
	)
	const upgrade = useCalculation(priceUpgrade, currencyNames, activeLeague, currency + cost)
	const unit = currencyNames[currency]
	const shown = prices.data?.prices.filter(price => price.name.toLowerCase().includes(query.toLowerCase())) ?? []

	return (
		<main className="page">
			<h1>Market</h1>
			<p className="muted">
				Exchange prices and unique estimates come from poe.ninja. Seller listings are unavailable, because no
				supported API grants PoE2 listing search.
			</p>
			<div className="actions">
				<label>
					League
					<select
						value={activeLeague ?? ''}
						onChange={event => {
							setLeague(event.target.value)
							value.reset()
							upgrade.reset()
							setItem('')
						}}
					>
						{leagues.data?.leagues.map(entry => (
							<option key={entry.id} value={entry.id}>
								{entry.name}
							</option>
						))}
					</select>
				</label>
				<label>
					Values in
					<select
						value={currency}
						onChange={event => {
							setCurrency(event.target.value as Currency)
							value.reset()
							upgrade.reset()
						}}
					>
						{currencies.map(entry => (
							<option key={entry} value={entry}>
								{currencyNames[entry]}
							</option>
						))}
					</select>
				</label>
			</div>
			{leagues.error && (
				<p role="alert" className="error">
					{leagues.error.message}
				</p>
			)}

			<div className="grid">
				<section className="panel">
					<h2>Market estimates</h2>
					<div className="actions">
						<label>
							Category
							<select
								value={category}
								onChange={event => {
									setCategory(event.target.value as Category)
									setItem('')
								}}
							>
								{categories.map(entry => (
									<option key={entry} value={entry}>
										{entry}
									</option>
								))}
							</select>
						</label>
						<label>
							Search
							<input type="search" value={query} onChange={event => setQuery(event.target.value)} />
						</label>
					</div>
					{prices.error && (
						<p role="alert" className="error">
							{prices.error.message}
						</p>
					)}
					{prices.data ? (
						<>
							<Source result={prices.data} />
							<div className="max-h-96 overflow-auto">
								<table>
									<thead>
										<tr>
											<th>Item</th>
											<th>{unit}</th>
											<th>7 days</th>
										</tr>
									</thead>
									<tbody>
										{shown.map(price => (
											<tr key={price.id}>
												<td>
													<button
														type="button"
														style={linkButton}
														aria-pressed={item === price.id}
														onClick={() => setItem(price.id)}
													>
														{price.name} {price.variant}{' '}
														{price.corrupted ? ' · Corrupted' : ''}
													</button>
												</td>
												<td>{format(price.value)}</td>
												<td>
													{price.change_7d_percent === null
														? '—'
														: `${price.change_7d_percent > 0 ? '+' : ''}${format(price.change_7d_percent)}%`}
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						</>
					) : (
						!prices.error && <p>Loading prices…</p>
					)}
				</section>

				<section className="panel" aria-live="polite">
					<h2>Price history</h2>
					{history ? (
						<>
							<h3>
								{history.name} {history.variant} {history.corrupted ? '· Corrupted' : ''}
							</h3>
							<p>
								{history.base}{' '}
								{history.listing_count !== null ? ` · ${history.listing_count} listings` : ''}
							</p>
							<p>
								{format(history.value)} {unit}
							</p>
							<p className="muted">Seven-day price trend. A dash indicates missing data.</p>
							<ol className="flex flex-wrap gap-2">
								{history.trend_7d.map((value, index) => (
									<li
										// biome-ignore lint/suspicious/noArrayIndexKey: Each position represents a fixed day in the series.
										key={history.trend_7d.length - index}
										className="rounded border border-white/10 p-2"
									>
										Day {index + 1} · {value === null ? '—' : `${format(value)}%`}
									</li>
								))}
							</ol>
						</>
					) : (
						<p>Select a row to see the seven-day price trend.</p>
					)}
				</section>
			</div>

			<div className="grid">
				<section className="panel" aria-live="polite">
					<h2>Build value</h2>
					{build ? (
						<>
							<p className="muted">
								Estimates exchange goods and matching unique variants. The subtotal excludes unpriced
								items.
							</p>
							<div className="actions">
								<button
									type="button"
									disabled={value.isPending}
									onClick={() =>
										activeLeague && value.mutate({ league: activeLeague, currency, build })
									}
								>
									Estimate value
								</button>
							</div>
						</>
					) : (
						<p className="muted">
							Import a build in the <Link to="/build">build editor</Link> to estimate its value.
						</p>
					)}
					{value.error && (
						<p role="alert" className="error">
							{value.error.message}
						</p>
					)}
					{value.data && (
						<>
							<p>
								Subtotal {format(value.data.total)} {currencyNames[value.data.currency]}
							</p>
							<Source result={value.data} />
							{value.data.components.length > 0 && (
								<div className="overflow-x-auto">
									<table>
										<thead>
											<tr>
												<th>Slot</th>
												<th>Part</th>
												<th>{currencyNames[value.data.currency]}</th>
											</tr>
										</thead>
										<tbody>
											{value.data.components.map(component => (
												<tr key={`${component.slot}-${component.name}`}>
													<td>{component.slot}</td>
													<td>
														{component.quantity > 1 && `${component.quantity} × `}
														{component.name}
													</td>
													<td>{format(component.value)}</td>
												</tr>
											))}
										</tbody>
									</table>
								</div>
							)}
							<Unpriced items={value.data.unpriced} />
						</>
					)}
				</section>

				<section className="panel" aria-live="polite">
					<h2>Upgrade value</h2>
					{build && baseline ? (
						<form
							className="actions"
							onSubmit={event => {
								event.preventDefault()
								if (activeLeague)
									upgrade.mutate({
										league: activeLeague,
										currency,
										baseline,
										candidate: build,
										cost: Number(cost) > 0 ? Number(cost) : undefined
									})
							}}
						>
							<label>
								Cost in {unit} (optional)
								<input
									type="number"
									min="0"
									step="any"
									value={cost}
									onChange={event => setCost(event.target.value)}
								/>
							</label>
							<button type="submit" disabled={upgrade.isPending}>
								{upgrade.isPending ? 'Comparing…' : 'Compare with baseline'}
							</button>
							{upgrade.isPending && (
								<button type="button" onClick={upgrade.reset}>
									Cancel
								</button>
							)}
						</form>
					) : (
						<p className="muted">
							Keep a baseline on the <Link to="/compare">Compare</Link> page, then edit the active build.
						</p>
					)}
					{upgrade.error && (
						<p role="alert" className="error">
							{upgrade.error.message}
						</p>
					)}
					{upgrade.data && (
						<>
							<p>
								Cost {format(upgrade.data.cost.value)} {currencyNames[upgrade.data.currency]}
								{upgrade.data.cost.estimated && ' (estimated from priced parts)'}
							</p>
							{upgrade.data.cost.value <= 0 && (
								<p className="muted">Enter the cost to rank gains per currency.</p>
							)}
							<Source result={upgrade.data} />
							{upgrade.data.changed_items.length > 0 && (
								<ul>
									{upgrade.data.changed_items.map(change => (
										<li key={change.slot}>
											{change.slot}: {change.from ?? 'empty'} → {change.to ?? 'empty'}
										</li>
									))}
								</ul>
							)}
							{upgrade.data.stats.length ? (
								<div className="overflow-x-auto">
									<table>
										<thead>
											<tr>
												<th>Stat</th>
												<th>Change</th>
												<th>Per {currencyNames[upgrade.data.currency].replace(/s$/, '')}</th>
											</tr>
										</thead>
										<tbody>
											{upgrade.data.stats.map(stat => (
												<tr key={stat.stat}>
													<td>{stat.stat}</td>
													<td>
														{format(stat.baseline)} → {format(stat.candidate)}
														{stat.change_percent !== null &&
															` (${format(stat.change_percent)}%)`}
													</td>
													<td>
														{stat.per_currency === null ? '—' : format(stat.per_currency)}
													</td>
												</tr>
											))}
										</tbody>
									</table>
								</div>
							) : (
								<p className="muted">No change in comparable stats.</p>
							)}
							<p className="muted">{upgrade.data.stats_source}</p>
							<Unpriced items={upgrade.data.unpriced} />
						</>
					)}
				</section>
			</div>
			{activeLeague && <Exchange league={activeLeague} />}
		</main>
	)
}
