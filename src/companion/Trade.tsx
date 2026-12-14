import { ArrowLeftRight, Pin } from 'lucide-react'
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
import { Upgrades } from './Upgrades'

const sources = {
	quotes: (league: string, category: Category, currency: Currency) =>
		trpcClient.companion.prices.query({ league, category, currency }),
	gems: (league: string, names: string[]) => trpcClient.companion.quotes.mutate({ league, names })
}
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
		const result = await compareUpgrade(baseline, candidate, league, currency, cost, sources)
		return { ...result, stats_source: `${pair} ${result.stats_source}` }
	}
	const [before, after] = pair
	const result = await compareUpgrade(
		{ ...baseline, stats: before.stats },
		{ ...candidate, stats: after.stats },
		league,
		currency,
		cost,
		sources
	)
	return {
		...result,
		stats_source: `PoB2 · ${before.version.revision} · ${before.skill} (Set ${before.weaponSet}) → ${after.skill} (Set ${after.weaponSet})`
	}
}
type Category = (typeof categories)[number]
type Currency = (typeof currencies)[number]
const currencyNames: Record<Currency, string> = { exalted: 'Exalted Orbs', divine: 'Divine Orbs', chaos: 'Chaos Orbs' }
const format = (value: number) => value.toLocaleString(undefined, { maximumSignificantDigits: 4 })

function Source({ result }: { result: { source: string; league: string; observed_at: string; stale: boolean } }) {
	return (
		<p className="meta-strip">
			{result.source} · {result.league} · {new Date(result.observed_at).toLocaleString()}
			{result.stale && ' · cached'}
		</p>
	)
}

function Unpriced({ items }: { items: { slot: string; name: string; reason: string }[] }) {
	if (!items.length) return null
	return (
		<details>
			<summary>{items.length} unpriced</summary>
			<ul className="mt-2 grid gap-1 text-sm">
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
			<div className="actions items-end">
				<label>
					Completed hour (UTC)
					<input type="datetime-local" step="3600" value={hour} onChange={e => setHour(e.target.value)} />
				</label>
				<button
					type="button"
					className="outline-button"
					disabled={!hour || read.isFetching}
					onClick={() => read.refetch()}
				>
					{read.isFetching ? 'Loading…' : 'Load hour'}
				</button>
			</div>
			{read.error && (
				<p role="alert" className="error">
					{read.error.message}
				</p>
			)}
			{read.data && (
				<>
					<div className="table-head">
						<a href={read.data.source}>GGG · {new Date(read.data.hour * 1000).toUTCString()}</a>
						<span className="meta-strip">{pairs?.length} pairs</span>
					</div>
					<label>
						Filter currency
						<input
							type="search"
							value={query}
							placeholder="divine, exalted…"
							onChange={e => setQuery(e.target.value)}
						/>
					</label>
					<div className="max-h-80 overflow-auto">
						<table className="data-table">
							<thead>
								<tr>
									<th>Currency A · volume</th>
									<th>Currency B · volume</th>
								</tr>
							</thead>
							<tbody>
								{pairs?.map(m => (
									<tr key={m.market_pair.join('|')}>
										{m.market_pair.map(id => (
											<td key={id} title={id} className="num">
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
	const { build, baseline, setBaseline } = useBuild()
	const [league, setLeague] = useState<string>()
	const [currency, setCurrency] = useState<Currency>('exalted')
	const [category, setCategory] = useState<Category>('Currency')
	const [query, setQuery] = useState('')
	const [item, setItem] = useState('')
	const [cost, setCost] = useState('')
	const leagues = trpc.companion.leagues.useQuery()
	const prices = trpc.companion.prices.useQuery({ league, category, currency })
	const activeLeague = league ?? leagues.data?.leagues[0]?.id
	const value = useCalculation(
		({ build, league, currency }: Prices & { build: NormalizedBuild }) =>
			valueBuild(build, league, currency, sources),
		currencyNames,
		activeLeague,
		currency
	)
	const upgrade = useCalculation(priceUpgrade, currencyNames, activeLeague, currency + cost)
	const unit = currencyNames[currency]
	const shown = prices.data?.prices.filter(price => price.name.toLowerCase().includes(query.toLowerCase())) ?? []
	const history = shown.find(price => price.id === item) ?? shown[0]

	return (
		<main className="page">
			<h1>Market</h1>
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
					Currency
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
			<Upgrades league={activeLeague} currency={currency} unit={unit} />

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
						<label className="flex-1">
							Search
							<input
								type="search"
								value={query}
								placeholder="Filter items…"
								onChange={event => setQuery(event.target.value)}
							/>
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
								<table className="data-table">
									<thead>
										<tr>
											<th>Item</th>
											<th className="num">{unit}</th>
											<th className="num">7d</th>
										</tr>
									</thead>
									<tbody>
										{shown.map(price => {
											const active = history?.id === price.id
											const changeTone =
												price.change_7d_percent === null || price.change_7d_percent === 0
													? 'muted'
													: price.change_7d_percent > 0
														? 'delta-pos'
														: 'delta-neg'
											return (
												<tr key={price.id} className={active ? 'row-active' : undefined}>
													<td>
														<button
															type="button"
															className="table-link"
															aria-pressed={active}
															onClick={() => setItem(price.id)}
														>
															{price.name} {price.variant}
															{price.corrupted ? ' · Corrupted' : ''}
														</button>
													</td>
													<td className="num">{format(price.value)}</td>
													<td className={`num ${changeTone}`}>
														{price.change_7d_percent === null
															? '—'
															: `${price.change_7d_percent > 0 ? '+' : ''}${format(price.change_7d_percent)}%`}
													</td>
												</tr>
											)
										})}
									</tbody>
								</table>
							</div>
						</>
					) : (
						!prices.error && <p className="muted">Loading prices…</p>
					)}
				</section>

				<section className="panel" aria-live="polite">
					<h2>Price history</h2>
					{history ? (
						<>
							<div className="table-head">
								<div>
									<h3>
										{history.name} {history.variant} {history.corrupted ? '· Corrupted' : ''}
									</h3>
									{(history.base || history.listing_count !== null) && (
										<p className="meta-strip">
											{history.base}
											{history.base && history.listing_count !== null ? ' · ' : ''}
											{history.listing_count !== null ? `${history.listing_count} listings` : ''}
										</p>
									)}
								</div>
								<strong className="num text-[var(--gold-hi)] text-lg">
									{format(history.value)} {unit}
								</strong>
							</div>
							<ol className="trend-grid" aria-label="7-day trend">
								{history.trend_7d.map((point, index) => {
									const tone =
										point === null || point === 0 ? 'muted' : point > 0 ? 'delta-pos' : 'delta-neg'
									return (
										<li
											// biome-ignore lint/suspicious/noArrayIndexKey: Each position represents a fixed day in the series.
											key={history.trend_7d.length - index}
											className="trend-cell"
										>
											<span className="muted text-xs">D{index + 1}</span>
											<strong className={`num ${tone}`}>
												{point === null ? '—' : `${point > 0 ? '+' : ''}${format(point)}%`}
											</strong>
										</li>
									)
								})}
							</ol>
						</>
					) : (
						<p className="muted">No items</p>
					)}
				</section>
			</div>

			<div className="grid">
				<section className="panel" aria-live="polite">
					<h2>Build value</h2>
					{build ? (
						<div className="actions">
							<button
								type="button"
								className="primary-button"
								disabled={value.isPending}
								onClick={() => activeLeague && value.mutate({ league: activeLeague, currency, build })}
							>
								{value.isPending ? 'Estimating…' : 'Estimate value'}
							</button>
						</div>
					) : (
						<a href="#upgrades">Import a build to estimate its value</a>
					)}
					{value.error && (
						<p role="alert" className="error">
							{value.error.message}
						</p>
					)}
					{value.data && (
						<>
							<div className="table-head">
								<strong>
									{format(value.data.total)} {currencyNames[value.data.currency]}
								</strong>
								<Source result={value.data} />
							</div>
							{value.data.components.length > 0 && (
								<div className="overflow-x-auto">
									<table className="data-table">
										<thead>
											<tr>
												<th>Slot</th>
												<th>Item</th>
												<th className="num">{currencyNames[value.data.currency]}</th>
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
													<td className="num">{format(component.value)}</td>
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
							className="actions items-end"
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
								Cost ({unit})
								<input
									type="number"
									min="0"
									step="any"
									value={cost}
									placeholder="Auto-estimate"
									onChange={event => setCost(event.target.value)}
								/>
							</label>
							<button type="submit" className="primary-button" disabled={upgrade.isPending}>
								{upgrade.isPending ? 'Comparing…' : 'Compare upgrade'}
							</button>
							{upgrade.isPending && (
								<button type="button" className="outline-button" onClick={upgrade.reset}>
									Cancel
								</button>
							)}
						</form>
					) : build ? (
						<div className="actions">
							<button type="button" className="outline-button" onClick={() => setBaseline(build)}>
								<Pin size={15} aria-hidden="true" /> Pin active as baseline
							</button>
							<Link to="/compare" className="quiet-button">
								<ArrowLeftRight size={15} aria-hidden="true" /> Open Compare
							</Link>
						</div>
					) : (
						<div className="actions">
							<Link to="/compare" className="outline-button">
								<ArrowLeftRight size={15} aria-hidden="true" /> Set builds in Compare
							</Link>
						</div>
					)}
					{upgrade.error && (
						<p role="alert" className="error">
							{upgrade.error.message}
						</p>
					)}
					{upgrade.data && (
						<>
							<div className="table-head">
								<strong>
									{format(upgrade.data.cost.value)} {currencyNames[upgrade.data.currency]}
									{upgrade.data.cost.estimated && (
										<span className="muted font-normal"> (estimated)</span>
									)}
								</strong>
								<Source result={upgrade.data} />
							</div>
							{upgrade.data.changed_items.length > 0 && (
								<div className="chip-row">
									{upgrade.data.changed_items.map(change => (
										<span key={change.slot} className="badge">
											{change.slot}: {change.from ?? 'empty'} → {change.to ?? 'empty'}
										</span>
									))}
								</div>
							)}
							{upgrade.data.stats.length ? (
								<div className="overflow-x-auto">
									<table className="data-table">
										<thead>
											<tr>
												<th>Stat</th>
												<th className="num">Change</th>
												<th className="num">
													Per {currencyNames[upgrade.data.currency].replace(/s$/, '')}
												</th>
											</tr>
										</thead>
										<tbody>
											{upgrade.data.stats.map(stat => (
												<tr key={stat.stat}>
													<td>{stat.stat}</td>
													<td className="num">
														{format(stat.baseline)} → {format(stat.candidate)}
														{stat.change_percent !== null && (
															<span
																className={
																	stat.change_percent > 0
																		? 'delta-pos'
																		: stat.change_percent < 0
																			? 'delta-neg'
																			: 'muted'
																}
															>
																{' '}
																({stat.change_percent > 0 ? '+' : ''}
																{format(stat.change_percent)}%)
															</span>
														)}
													</td>
													<td className="num">
														{stat.per_currency === null ? '—' : format(stat.per_currency)}
													</td>
												</tr>
											))}
										</tbody>
									</table>
								</div>
							) : (
								<p className="muted">No stat changes</p>
							)}
							<p className="meta-strip">{upgrade.data.stats_source}</p>
							<Unpriced items={upgrade.data.unpriced} />
						</>
					)}
				</section>
			</div>
			{activeLeague && <Exchange league={activeLeague} />}
		</main>
	)
}
