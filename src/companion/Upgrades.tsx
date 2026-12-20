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
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Checkbox } from '../ui/checkbox'
import { Input } from '../ui/input'
import { Panel } from '../ui/panel'
import { Select } from '../ui/select'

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
				className={`result-row flex w-full items-baseline justify-between gap-3 border border-transparent border-solid bg-transparent px-[10px] py-[7px] text-left text-ink no-underline [transition:background_140ms,border-color_140ms] hover:border-outline hover:bg-[#1a130e] hover:no-underline [&.result-row-active]:border-gold-dim [&.result-row-active]:bg-[#23170f] [&.result-row-active]:text-gold-hi ${current === plan ? 'result-row-active' : ''}`}
				aria-pressed={current === plan}
				onClick={() => select(plan)}
			>
				<span className="num w-full tabular-nums">
					<span className="flex flex-wrap justify-between gap-x-2">
						<span>{label}</span>
						<span>
							{price(plan.cost)} {currency} ·{' '}
							<strong className="delta-pos text-[#a9d494]">{gain(plan)}</strong> vs build
						</span>
					</span>
					{lower && (
						<span className="meta-strip mt-1 block text-[0.84rem] text-muted">
							<strong className="text-ink">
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
						<p className="meta-strip text-[0.84rem] text-muted">
							Each step shows what you gain over the next cheaper setup.
						</p>
						<div className="mt-2 max-h-72 overflow-y-auto">{choices.toReversed().map(option)}</div>
						{!singleStep && <div className="mt-2 border-outline border-t">{option(single)}</div>}
					</div>
					<div className="min-w-0">
						<h3 className="num tabular-nums" aria-live="polite">
							{format(before)} → {format(current.stats[goal])} {goals[goal]}{' '}
							<span className="delta-pos text-[#a9d494]">{gain(current)}</span>
						</h3>
						<p className="meta-strip text-[0.84rem] text-muted">
							Estimated total of {price(current.cost)} {unit}
						</p>
						{cheaper && (
							<button
								type="button"
								className="table-link num mt-2 border-0 bg-transparent p-0 text-left font-normal text-gold-hi text-sm tabular-nums hover:underline"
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
									<p className="muted text-muted text-sm">
										Replaces {build.items.find(i => i.slot === slot)?.name || 'empty slot'} ·{' '}
										{item.count} listings in estimate
									</p>
									<pre className="mt-1 overflow-x-auto text-xs">{item.text}</pre>
								</details>
							)
						})}
						<div className="chip-row mt-3 flex flex-wrap items-center gap-1.5">
							{Object.entries(current.stats).map(([key, value]) => {
								const initial = result.stats[key] ?? 0
								if (key === goal || initial === value) return null
								const worse = key.endsWith('Cost') ? value > initial : value < initial
								return (
									<Badge key={key}>
										{goals[key as UpgradeSearch['goal']] ?? statLabel(key)}{' '}
										<span
											className={worse ? 'delta-neg text-[#ff9f96]' : 'delta-pos text-[#a9d494]'}
										>
											{format(initial)} → {format(value)}
										</span>
									</Badge>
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
								<span key={attr} className="delta-neg block text-[#ff9f96]">
									Current build has {result.stats[attr]} {attr} and requires {required}.
								</span>
							)
						)
					})}
				</p>
			)}
			<p className="meta-strip text-[0.84rem] text-muted">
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
		<Panel id="upgrades">
			<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
				<h2>Find unique upgrades</h2>
				{build && <Badge className="badge-gold">{describeBuild(build)}</Badge>}
			</div>
			<p className="muted text-muted text-sm">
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
								<Input
									type="number"
									required
									min="0"
									step="any"
									value={settings.budget}
									onChange={e => update({ ...settings, budget: e.target.value })}
								/>
							</label>
							<Select
								label="Maximize"
								value={settings.goal}
								onChange={goal => update({ ...settings, goal })}
								options={(Object.keys(goals) as Settings['goal'][]).map(value => ({
									value,
									label: goals[value]
								}))}
							/>
							<Button
								type="submit"
								variant="primary"
								disabled={!league || request.isPending || Number(settings.budget) <= 0}
							>
								Find upgrades
							</Button>
							{request.isPending && (
								<Button variant="outline" type="button" onClick={request.reset}>
									Cancel
								</Button>
							)}
						</div>
						<div className="actions mt-2">
							{(Object.keys(checks) as (keyof typeof checks)[]).map(key => (
								<label
									className="calc-check flex min-h-10 cursor-pointer items-center gap-[10px] text-ink"
									key={key}
								>
									<Checkbox
										checked={settings[key]}
										onChange={checked => update({ ...settings, [key]: checked })}
									/>
									{checks[key]}
								</label>
							))}
						</div>
					</form>
					{settings.combine && (
						<p className="meta-strip text-[0.84rem] text-muted">
							Only promising individual upgrades are tested together. This can miss items that work best
							as a pair.
						</p>
					)}
					{request.error && (
						<p role="alert" className="error text-[#ffb0a7]">
							{request.error.message}
						</p>
					)}
					{request.isPending && <p role="status">Checking prices and recalculating equipment swaps…</p>}
					{request.data && <Results data={request.data} build={build} goal={settings.goal} unit={unit} />}
				</>
			)}
		</Panel>
	)
}
