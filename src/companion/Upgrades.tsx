import { useState } from 'react'
import type { UpgradePlan, UpgradeSearch } from '../../wasm/runtime'
import type { NormalizedBuild } from '../../workers/src/build'
import { engineOptions } from '../../workers/src/combat/service'
import type { currencies } from '../../workers/src/companion/market'
import type { Calculator } from '../../workers/src/engine'
import { BuildImport } from '../build/Import'
import { useCalculation } from '../combat/local'
import { describeBuild, format, Notes, statLabel } from '../combat/shared'
import { useBuild } from '../lib/build'
import { trpcClient } from '../lib/trpc'

const goals = { CombinedDPS: 'Main skill DPS', FullDPS: 'Full DPS', TotalEHP: 'Effective health' }
const checks = {
	keepLife: 'Keep maximum life',
	keepResists: 'Keep resistances',
	noLifeCost: 'No life cost for main skill',
	combine: 'Combine purchases'
} as const
type Market = { league?: string; currency: (typeof currencies)[number]; unit: string }
type Settings = Omit<UpgradeSearch, 'items' | 'budget'> & { budget: string }

// Subtract the displayed prices. The search still uses unrounded costs.
const displayed = (cost: number) => Number(cost.toPrecision(4))
const price = (cost: number, from = 0) =>
	(displayed(cost) - displayed(from)).toLocaleString(undefined, { maximumSignificantDigits: 10 })

async function search(
	{ build, league, currency, settings }: Omit<Market, 'unit'> & { build: NormalizedBuild; settings: Settings },
	calculate: Calculator
) {
	const budget = Number(settings.budget)
	if (!Number.isFinite(budget) || budget <= 0) throw new Error('Enter a budget above zero.')
	const market = await trpcClient.companion.upgradePrices.query({ league, currency })
	const items = market.items.filter(item => item.price <= budget)
	if (!items.length) throw new Error('No modeled uniques are priced within this budget.')
	const [result] = await calculate([
		{
			...engineOptions(build, { build: build.xml, clean: false }),
			upgrades: { ...settings, budget, items }
		}
	])
	if (!result.upgrades) throw new Error('This calculator release does not support upgrade searches yet.')
	if (!result.stats[settings.goal])
		throw new Error(
			`This build has no calculated ${goals[settings.goal]}. Choose another goal or check your skill setup.`
		)
	return { market, items, result, ...result.upgrades }
}

function Results({
	data,
	goal,
	unit,
	build
}: {
	data: Awaited<ReturnType<typeof search>>
	goal: UpgradeSearch['goal']
	unit: string
	build: NormalizedBuild
}) {
	const { market, items, result, singles, plans } = data
	const [selected, select] = useState<UpgradePlan>()
	const choices = plans.length ? plans : singles
	const best = choices.at(-1)
	const single = singles.at(-1)
	const singleStep =
		single &&
		choices.find(
			plan =>
				plan.cost === single.cost &&
				plan.stats[goal] === single.stats[goal] &&
				Object.keys(plan.swaps).length === 1
		)
	const current = selected ?? best
	const before = result.stats[goal]
	const currency = { exalted: 'ex', divine: 'div', chaos: 'chaos' }[market.currency]
	const metric = goal === 'TotalEHP' ? 'EHP' : 'DPS'
	const cheaperThan = (plan: UpgradePlan) => choices.findLast(p => displayed(p.cost) < displayed(plan.cost))
	const cheaper = current && cheaperThan(current)
	const gain = (plan: UpgradePlan, from = before) => {
		const delta = (plan.stats[goal] / from - 1) * 100
		return `${delta > 0 ? '+' : ''}${format(delta)}%`
	}
	function option(plan: UpgradePlan) {
		const lower = cheaperThan(plan)
		const label =
			plan === best
				? 'Best found'
				: plan === singleStep || plan === single
					? 'Best single item'
					: `${format(plan.stats[goal])} ${metric}`
		return (
			<button
				key={`${plan.cost}-${label}`}
				type="button"
				className={`result-row w-full ${current === plan ? 'result-row-active' : ''}`}
				aria-pressed={current === plan}
				onClick={() => select(plan)}
			>
				<span className="num w-full">
					<span className="flex flex-wrap justify-between gap-x-2">
						<span>{label}</span>
						<span>
							{price(plan.cost)} {currency} · <strong className="delta-pos">{gain(plan)}</strong> vs build
						</span>
					</span>
					{lower && (
						<span className="meta-strip mt-1 block">
							<strong className="text-[var(--ink)]">
								+{price(plan.cost, lower.cost)} {currency} for {gain(plan, lower.stats[goal])} {metric}
							</strong>{' '}
							vs {price(lower.cost)} {currency}
						</span>
					)}
				</span>
			</button>
		)
	}
	return (
		<>
			{current && best && single ? (
				<div className="grid">
					<div className="min-w-0">
						<h3>{goals[goal]} by spend</h3>
						<p className="meta-strip">Each step shows what you gain over the next cheaper setup.</p>
						<div className="mt-2 max-h-72 overflow-y-auto">{choices.toReversed().map(option)}</div>
						{!singleStep && <div className="mt-2 border-[var(--outline)] border-t">{option(single)}</div>}
					</div>
					<div className="min-w-0">
						<h3 className="num" aria-live="polite">
							{format(before)} → {format(current.stats[goal])} {goals[goal]}{' '}
							<span className="delta-pos">{gain(current)}</span>
						</h3>
						<p className="meta-strip">
							Estimated total of {price(current.cost)} {unit}
						</p>
						{cheaper && (
							<button
								type="button"
								className="table-link num mt-2 text-sm"
								onClick={() => select(cheaper)}
							>
								Save {price(current.cost, cheaper.cost)} {currency} · View {format(cheaper.stats[goal])}{' '}
								{metric} for {price(cheaper.cost)} {currency}
							</button>
						)}
						{Object.entries(current.swaps).map(([slot, index]) => {
							const item = items[index]
							return (
								<details key={`${slot}-${index}`} className="my-2">
									<summary>
										{slot} ·{' '}
										<strong>
											{item.name} {item.variant}
										</strong>{' '}
										· {item.base} · {price(item.price)} {currency}
									</summary>
									<p className="muted text-sm">
										Replaces {build.items.find(i => i.slot === slot)?.name || 'empty slot'} ·{' '}
										{item.count} listings in estimate
									</p>
									<pre className="mt-1 overflow-x-auto text-xs">{item.text}</pre>
								</details>
							)
						})}
						<div className="chip-row mt-3">
							{Object.entries(current.stats).map(([key, value]) => {
								const initial = result.stats[key] ?? 0
								if (key === goal || initial === value) return null
								const worse = key.endsWith('Cost') ? value > initial : value < initial
								return (
									<span className="badge" key={key}>
										{goals[key as UpgradeSearch['goal']] ?? statLabel(key)}{' '}
										<span className={worse ? 'delta-neg' : 'delta-pos'}>
											{format(initial)} → {format(value)}
										</span>
									</span>
								)
							})}
						</div>
					</div>
				</div>
			) : (
				<p>
					No eligible improvement found. Try adjusting the budget or constraints.
					{['Str', 'Dex', 'Int'].map(attr => {
						const required = result.stats[`Req${attr}`]
						return (
							required > result.stats[attr] && (
								<span key={attr} className="delta-neg block">
									Current build has {result.stats[attr]} {attr} and requires {required}.
								</span>
							)
						)
					})}
				</p>
			)}
			<p className="meta-strip">
				PoB2 · {result.skill} · Set {result.weaponSet} · {data.tested} setups checked · {data.skipped}{' '}
				unsupported items or failed checks · {market.source} · {market.league} ·{' '}
				{new Date(market.observed_at).toLocaleString()}
				{market.stale && ' · cached'}
			</p>
			<Notes title="Unsupported build details" items={result.unsupported} />
		</>
	)
}

export function Upgrades({ league, currency, unit }: Market) {
	const { build, setBuild } = useBuild()
	const [settings, update] = useState<Settings>({
		budget: '50',
		goal: 'CombinedDPS',
		keepLife: true,
		keepResists: true,
		noLifeCost: false,
		combine: true
	})
	const request = useCalculation(search, settings, league, currency)
	return (
		<section className="panel" id="upgrades">
			<div className="table-head">
				<h2>Find unique upgrades</h2>
				{build && <span className="badge badge-gold">{describeBuild(build)}</span>}
			</div>
			<p className="muted text-sm">
				Compare estimated prices and mid-range rolls on your build. Calculations run in your browser. Actual
				offers and rolls can differ.
			</p>
			{!build ? (
				<BuildImport compact onImport={setBuild} />
			) : (
				<>
					<form
						onSubmit={event => {
							event.preventDefault()
							request.mutate({ build, league, currency, settings })
						}}
					>
						<div className="actions items-end">
							<label>
								Budget ({unit})
								<input
									type="number"
									required
									min="0"
									step="any"
									value={settings.budget}
									onChange={e => update({ ...settings, budget: e.target.value })}
								/>
							</label>
							<label>
								Maximize
								<select
									value={settings.goal}
									onChange={e => update({ ...settings, goal: e.target.value as Settings['goal'] })}
								>
									{Object.entries(goals).map(([key, label]) => (
										<option key={key} value={key}>
											{label}
										</option>
									))}
								</select>
							</label>
							<button
								type="submit"
								className="primary-button"
								disabled={!league || request.isPending || Number(settings.budget) <= 0}
							>
								Find upgrades
							</button>
							{request.isPending && (
								<button className="outline-button" type="button" onClick={request.reset}>
									Cancel
								</button>
							)}
						</div>
						<div className="actions mt-2">
							{(Object.keys(checks) as (keyof typeof checks)[]).map(key => (
								<label className="calc-check" key={key}>
									<input
										type="checkbox"
										checked={settings[key]}
										onChange={e => update({ ...settings, [key]: e.target.checked })}
									/>
									{checks[key]}
								</label>
							))}
						</div>
					</form>
					{settings.combine && (
						<p className="meta-strip">
							Only promising individual upgrades are tested together. This can miss items that work best
							as a pair.
						</p>
					)}
					{request.error && (
						<p role="alert" className="error">
							{request.error.message}
						</p>
					)}
					{request.isPending && <p role="status">Checking prices and recalculating equipment swaps…</p>}
					{request.data && <Results data={request.data} build={build} goal={settings.goal} unit={unit} />}
				</>
			)}
		</section>
	)
}
