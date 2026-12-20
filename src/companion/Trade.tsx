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
import { Badge } from '../ui/badge'
import { Button, buttonClass } from '../ui/button'
import { Input } from '../ui/input'
import { Page } from '../ui/page'
import { Panel } from '../ui/panel'
import { Select } from '../ui/select'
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
		<p className="meta-strip text-[0.84rem] text-muted">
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
						{item.slot} · {item.name}: <span className="muted text-muted">{item.reason}</span>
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
		<Panel>
			<h2>GGG exchange archive</h2>
			<div className="actions items-end">
				<label>
					Completed hour (UTC)
					<Input type="datetime-local" step="3600" value={hour} onChange={e => setHour(e.target.value)} />
				</label>
				<Button
					type="button"
					variant="outline"
					disabled={!hour || read.isFetching}
					onClick={() => read.refetch()}
				>
					{read.isFetching ? 'Loading…' : 'Load hour'}
				</Button>
			</div>
			{read.error && (
				<p role="alert" className="error text-[#ffb0a7]">
					{read.error.message}
				</p>
			)}
			{read.data && (
				<>
					<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
						<a href={read.data.source}>GGG · {new Date(read.data.hour * 1000).toUTCString()}</a>
						<span className="meta-strip text-[0.84rem] text-muted">{pairs?.length} pairs</span>
					</div>
					<label>
						Filter currency
						<Input
							type="search"
							value={query}
							placeholder="divine, exalted…"
							onChange={e => setQuery(e.target.value)}
						/>
					</label>
					<div className="max-h-80 overflow-auto">
						<table className="data-table [&_td.num]:whitespace-nowrap [&_td.num]:text-right [&_th.num]:whitespace-nowrap [&_th.num]:text-right [&_th[scope=row]]:whitespace-nowrap [&_th[scope=row]]:[overflow-wrap:normal]">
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
											<td key={id} title={id} className="num tabular-nums">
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
		</Panel>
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
		<Page>
			<h1>Market</h1>
			<div className="actions">
				<Select
					label="League"
					value={activeLeague ?? ''}
					onChange={next => {
						setLeague(next)
						value.reset()
						upgrade.reset()
						setItem('')
					}}
					options={leagues.data?.leagues.map(entry => ({ value: entry.id, label: entry.name })) ?? []}
				/>
				<Select
					label="Currency"
					value={currency}
					onChange={next => {
						setCurrency(next)
						value.reset()
						upgrade.reset()
					}}
					options={currencies.map(entry => ({ value: entry, label: currencyNames[entry] }))}
				/>
			</div>
			{leagues.error && (
				<p role="alert" className="error text-[#ffb0a7]">
					{leagues.error.message}
				</p>
			)}
			<Upgrades league={activeLeague} currency={currency} unit={unit} />

			<div className="grid">
				<Panel>
					<h2>Market estimates</h2>
					<div className="actions">
						<Select
							label="Category"
							value={category}
							onChange={next => {
								setCategory(next)
								setItem('')
							}}
							options={categories}
						/>
						<label className="flex-1">
							Search
							<Input
								type="search"
								value={query}
								placeholder="Filter items…"
								onChange={event => setQuery(event.target.value)}
							/>
						</label>
					</div>
					{prices.error && (
						<p role="alert" className="error text-[#ffb0a7]">
							{prices.error.message}
						</p>
					)}
					{prices.data ? (
						<>
							<Source result={prices.data} />
							<div className="max-h-96 overflow-auto">
								<table className="data-table [&_td.num]:whitespace-nowrap [&_td.num]:text-right [&_th.num]:whitespace-nowrap [&_th.num]:text-right [&_th[scope=row]]:whitespace-nowrap [&_th[scope=row]]:[overflow-wrap:normal]">
									<thead>
										<tr>
											<th>Item</th>
											<th className="num tabular-nums">{unit}</th>
											<th className="num tabular-nums">7d</th>
										</tr>
									</thead>
									<tbody>
										{shown.map(price => {
											const active = history?.id === price.id
											const changeTone =
												price.change_7d_percent === null || price.change_7d_percent === 0
													? 'muted text-muted'
													: price.change_7d_percent > 0
														? 'delta-pos text-[#a9d494]'
														: 'delta-neg text-[#ff9f96]'
											return (
												<tr
													key={price.id}
													className={active ? 'row-active bg-[#221710]' : undefined}
												>
													<td>
														<button
															type="button"
															className="table-link border-0 bg-transparent p-0 text-left font-normal text-gold-hi hover:underline"
															aria-pressed={active}
															onClick={() => setItem(price.id)}
														>
															{price.name} {price.variant}
															{price.corrupted ? ' · Corrupted' : ''}
														</button>
													</td>
													<td className="num tabular-nums">{format(price.value)}</td>
													<td className={`num tabular-nums ${changeTone}`}>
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
						!prices.error && <p className="muted text-muted">Loading prices…</p>
					)}
				</Panel>

				<Panel aria-live="polite">
					<h2>Price history</h2>
					{history ? (
						<>
							<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
								<div>
									<h3>
										{history.name} {history.variant} {history.corrupted ? '· Corrupted' : ''}
									</h3>
									{(history.base || history.listing_count !== null) && (
										<p className="meta-strip text-[0.84rem] text-muted">
											{history.base}
											{history.base && history.listing_count !== null ? ' · ' : ''}
											{history.listing_count !== null ? `${history.listing_count} listings` : ''}
										</p>
									)}
								</div>
								<strong className="num text-gold-hi text-lg tabular-nums">
									{format(history.value)} {unit}
								</strong>
							</div>
							<ol
								className="trend-grid grid grid-cols-[repeat(7,minmax(0,1fr))] gap-1.5 max-[760px]:grid-cols-[repeat(auto-fit,minmax(72px,1fr))]"
								aria-label="7-day trend"
							>
								{history.trend_7d.map((point, index) => {
									const tone =
										point === null || point === 0
											? 'muted text-muted'
											: point > 0
												? 'delta-pos text-[#a9d494]'
												: 'delta-neg text-[#ff9f96]'
									return (
										<li
											// biome-ignore lint/suspicious/noArrayIndexKey: Each position represents a fixed day in the series.
											key={history.trend_7d.length - index}
											className="trend-cell grid gap-1 border border-outline border-solid bg-field px-[6px] py-[10px] text-center"
										>
											<span className="muted text-muted text-xs">D{index + 1}</span>
											<strong className={`num tabular-nums ${tone}`}>
												{point === null ? '—' : `${point > 0 ? '+' : ''}${format(point)}%`}
											</strong>
										</li>
									)
								})}
							</ol>
						</>
					) : (
						<p className="muted text-muted">No items</p>
					)}
				</Panel>
			</div>

			<div className="grid">
				<Panel aria-live="polite">
					<h2>Build value</h2>
					{build ? (
						<div className="actions">
							<Button
								type="button"
								variant="primary"
								disabled={value.isPending}
								onClick={() => activeLeague && value.mutate({ league: activeLeague, currency, build })}
							>
								{value.isPending ? 'Estimating…' : 'Estimate value'}
							</Button>
						</div>
					) : (
						<a href="#upgrades">Import a build to estimate its value</a>
					)}
					{value.error && (
						<p role="alert" className="error text-[#ffb0a7]">
							{value.error.message}
						</p>
					)}
					{value.data && (
						<>
							<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
								<strong>
									{format(value.data.total)} {currencyNames[value.data.currency]}
								</strong>
								<Source result={value.data} />
							</div>
							{value.data.components.length > 0 && (
								<div className="overflow-x-auto">
									<table className="data-table [&_td.num]:whitespace-nowrap [&_td.num]:text-right [&_th.num]:whitespace-nowrap [&_th.num]:text-right [&_th[scope=row]]:whitespace-nowrap [&_th[scope=row]]:[overflow-wrap:normal]">
										<thead>
											<tr>
												<th>Slot</th>
												<th>Item</th>
												<th className="num tabular-nums">
													{currencyNames[value.data.currency]}
												</th>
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
													<td className="num tabular-nums">{format(component.value)}</td>
												</tr>
											))}
										</tbody>
									</table>
								</div>
							)}
							<Unpriced items={value.data.unpriced} />
						</>
					)}
				</Panel>

				<Panel aria-live="polite">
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
								<Input
									type="number"
									min="0"
									step="any"
									value={cost}
									placeholder="Auto-estimate"
									onChange={event => setCost(event.target.value)}
								/>
							</label>
							<Button type="submit" variant="primary" disabled={upgrade.isPending}>
								{upgrade.isPending ? 'Comparing…' : 'Compare upgrade'}
							</Button>
							{upgrade.isPending && (
								<Button type="button" variant="outline" onClick={upgrade.reset}>
									Cancel
								</Button>
							)}
						</form>
					) : build ? (
						<div className="actions">
							<Button type="button" variant="outline" onClick={() => setBaseline(build)}>
								<Pin size={15} aria-hidden="true" /> Pin active as baseline
							</Button>
							<Link to="/compare" className={buttonClass.quiet}>
								<ArrowLeftRight size={15} aria-hidden="true" /> Open Compare
							</Link>
						</div>
					) : (
						<div className="actions">
							<Link to="/compare" className={buttonClass.outline}>
								<ArrowLeftRight size={15} aria-hidden="true" /> Set builds in Compare
							</Link>
						</div>
					)}
					{upgrade.error && (
						<p role="alert" className="error text-[#ffb0a7]">
							{upgrade.error.message}
						</p>
					)}
					{upgrade.data && (
						<>
							<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
								<strong>
									{format(upgrade.data.cost.value)} {currencyNames[upgrade.data.currency]}
									{upgrade.data.cost.estimated && (
										<span className="muted font-normal text-muted"> (estimated)</span>
									)}
								</strong>
								<Source result={upgrade.data} />
							</div>
							{upgrade.data.changed_items.length > 0 && (
								<div className="chip-row flex flex-wrap items-center gap-1.5">
									{upgrade.data.changed_items.map(change => (
										<Badge key={change.slot}>
											{change.slot}: {change.from ?? 'empty'} → {change.to ?? 'empty'}
										</Badge>
									))}
								</div>
							)}
							{upgrade.data.stats.length ? (
								<div className="overflow-x-auto">
									<table className="data-table [&_td.num]:whitespace-nowrap [&_td.num]:text-right [&_th.num]:whitespace-nowrap [&_th.num]:text-right [&_th[scope=row]]:whitespace-nowrap [&_th[scope=row]]:[overflow-wrap:normal]">
										<thead>
											<tr>
												<th>Stat</th>
												<th className="num tabular-nums">Change</th>
												<th className="num tabular-nums">
													Per {currencyNames[upgrade.data.currency].replace(/s$/, '')}
												</th>
											</tr>
										</thead>
										<tbody>
											{upgrade.data.stats.map(stat => (
												<tr key={stat.stat}>
													<td>{stat.stat}</td>
													<td className="num tabular-nums">
														{format(stat.baseline)} → {format(stat.candidate)}
														{stat.change_percent !== null && (
															<span
																className={
																	stat.change_percent > 0
																		? 'delta-pos text-[#a9d494]'
																		: stat.change_percent < 0
																			? 'delta-neg text-[#ff9f96]'
																			: 'muted text-muted'
																}
															>
																{' '}
																({stat.change_percent > 0 ? '+' : ''}
																{format(stat.change_percent)}%)
															</span>
														)}
													</td>
													<td className="num tabular-nums">
														{stat.per_currency === null ? '—' : format(stat.per_currency)}
													</td>
												</tr>
											))}
										</tbody>
									</table>
								</div>
							) : (
								<p className="muted text-muted">No stat changes</p>
							)}
							<p className="meta-strip text-[0.84rem] text-muted">{upgrade.data.stats_source}</p>
							<Unpriced items={upgrade.data.unpriced} />
						</>
					)}
				</Panel>
			</div>
			{activeLeague && <Exchange league={activeLeague} />}
		</Page>
	)
}
