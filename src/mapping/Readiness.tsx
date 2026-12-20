import { ExternalLink, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { editBuild, type NormalizedBuild } from '../../workers/src/build/model'
import { engineOptions } from '../../workers/src/combat/service'
import { elements, mappingPlan } from '../../workers/src/companion/mapping'
import { equipmentSearch } from '../../workers/src/companion/price'
import type { Calculation } from '../../workers/src/engine'
import { BuildImport } from '../build/Import'
import { browserCalculator } from '../combat/local'
import { describeBuild, format, Notes } from '../combat/shared'
import { useBuild } from '../lib/build'
import { trpc } from '../lib/trpc'
import { Autocomplete } from '../ui/autocomplete'
import { Button, buttonClass } from '../ui/button'
import { Checkbox } from '../ui/checkbox'
import { Input } from '../ui/input'
import { Panel } from '../ui/panel'
import { Select } from '../ui/select'
import { Waystones } from './Waystones'

type Plan = ReturnType<typeof mappingPlan>

function useDefences(build: NormalizedBuild | null, weaponSet?: number, slot = '') {
	const { revision } = useBuild()
	const [result, setResult] = useState<{
		build: NormalizedBuild
		revision?: string
		weaponSet?: number
		slot: string
		data?: Calculation
		error?: Error
	}>()
	const current =
		result?.build === build &&
		result.revision === revision &&
		result.slot === slot &&
		result.weaponSet === weaponSet
			? result
			: undefined
	useEffect(() => {
		if (!build || current) return
		const request = new AbortController()
		const source = { build, slot, revision, weaponSet }
		const calculate = browserCalculator(request.signal, revision)
		async function run(build: NormalizedBuild) {
			const current = slot
				? editBuild(build.xml, [{ op: 'item', set: build.active.items, slot, text: null }])
				: build
			return calculate([engineOptions(current, { build: current.xml, clean: false, weapon_set: weaponSet })])
		}
		run(build).then(
			([data]) => {
				if (!request.signal.aborted) setResult({ ...source, data })
			},
			error => {
				if (!request.signal.aborted) setResult({ ...source, error })
			}
		)
		return () => request.abort()
	}, [build, revision, slot, weaponSet, current])
	return { data: current?.data, error: current?.error, isPending: !!build && !current }
}

export function Readiness({ weaponSet }: { weaponSet?: number }) {
	const { build, setBuild } = useBuild()
	const [manualFor, setManualFor] = useState<NormalizedBuild>()
	const fromSheet = !build || manualFor === build
	const result = useDefences(fromSheet ? null : build, weaponSet)
	const [sheet, setSheet] = useState<Record<string, number>>({})
	// Saved stats can describe a different weapon set and always predate a gear trial.
	const stats = fromSheet ? sheet : (result.data?.stats ?? (weaponSet ? {} : build.stats))
	const plan = mappingPlan(stats, fromSheet ? undefined : build, result.data?.weaponSet ?? weaponSet)
	return (
		<div className="map-columns grid">
			<div className="map-stack">
				<Panel>
					<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
						<h2>
							<ShieldCheck aria-hidden="true" size={20} /> Defences
						</h2>
						{build && <Link to="/build">{describeBuild(build)}</Link>}
					</div>
					{build && (
						<div className="actions">
							<Button
								type="button"
								variant="quiet"
								className="compact-button min-h-8! px-[11px]! py-1! text-[0.86rem]!"
								onClick={() => setManualFor(fromSheet ? undefined : build)}
							>
								{fromSheet ? 'Use PoB values' : 'Enter character sheet values'}
							</Button>
						</div>
					)}
					{!fromSheet ? (
						<>
							<p className="meta-strip text-[0.84rem] text-muted" role="status">
								{result.data
									? `Calculated in PoB2 · ${result.data.skill} · Set ${result.data.weaponSet}`
									: weaponSet
										? result.isPending
											? `Calculating set ${weaponSet}…`
											: `No fresh stats for set ${weaponSet}.`
										: `${result.isPending ? 'Calculating… ' : ''}${Object.keys(stats).length ? 'Saved PoB values may predate edits.' : 'No saved stats in this build.'}`}
							</p>
							{result.error && (
								<details className="meta-strip text-[0.84rem] text-muted">
									<summary>Fresh calculation unavailable</summary>
									{result.error.message}
								</details>
							)}
							<Notes title="Unsupported details" items={result.data?.unsupported ?? build.warnings} />
						</>
					) : (
						<>
							{build ? (
								<p className="muted text-muted text-sm">
									Using character sheet resistances for this check. Your draft stays unchanged.
								</p>
							) : (
								<>
									<p className="muted text-muted text-sm">
										Import your build for a full check, or enter the resistances on your character
										sheet.
									</p>
									<BuildImport compact onImport={setBuild} />
								</>
							)}
							<div className="map-fields">
								{elements.map(type => {
									const key = `${type}Resist`
									return (
										<label key={type}>
											{type} %
											<Input
												type="number"
												min={-200}
												max={90}
												defaultValue={sheet[key]}
												placeholder="—"
												onChange={event => {
													const next = { ...sheet }
													if (event.target.validity.valid && event.target.value)
														next[key] = event.target.valueAsNumber
													else delete next[key]
													setSheet(next)
												}}
											/>
										</label>
									)
								})}
							</div>
						</>
					)}
					<DefenceReport plan={plan} />
				</Panel>
				{(plan.resists.length > 0 || result.data) && (
					<Shopping plan={plan} build={result.data ? build : null} weaponSet={result.data?.weaponSet} />
				)}
			</div>
			<div className="map-stack">
				<Waystones plan={plan} />
				{!fromSheet && <CombatReport stats={stats} plan={plan} />}
			</div>
		</div>
	)
}

function DefenceReport({ plan }: { plan: Plan }) {
	const { gaps, resists, requirements } = plan
	const top = gaps[0]
	const full = resists.filter(r => r.type !== 'Chaos').length === 3
	return (
		<>
			{requirements.length > 0 && (
				<div className="map-callout error text-[#ffb0a7]">
					Short by {requirements.map(r => `${format(r.gap)} ${r.type}`).join(' · ')}. Check your gear, gems
					and reservations.
				</div>
			)}
			{top ? (
				<div className="map-callout">
					<strong>
						Find +{format(top.gap)}% {top.type} resistance
					</strong>
					<p>
						At {format(top.cap)}% you’d take {format(top.lessDamage)}% less {top.type.toLowerCase()} damage
						from the same hit, all else equal.
					</p>
				</div>
			) : (
				full && <p className="delta-pos text-[#a9d494]">All three elemental targets met.</p>
			)}
			{resists.length > 0 && (
				<dl className="map-resists num tabular-nums">
					{resists.map(row => (
						<div key={row.type}>
							<dt>{row.type}</dt>
							<dd>
								<progress
									aria-label={`${row.type} resistance`}
									max={Math.max(1, row.cap)}
									value={Math.max(0, row.value)}
								/>
								<span>
									{format(row.value)} / {format(row.cap)}%
								</span>
								<span className={row.gap ? 'delta-neg text-[#ff9f96]' : 'delta-pos text-[#a9d494]'}>
									{row.gap
										? `+${format(row.gap)} needed`
										: row.over > 0
											? `+${format(row.over)} spare`
											: 'Met'}
								</span>
							</dd>
						</div>
					))}
				</dl>
			)}
			{resists.some(r => r.assumed) && (
				<p className="meta-strip text-[0.84rem] text-muted">
					Uses 75% or your higher displayed value when the actual cap is unknown.
				</p>
			)}
			{plan.chaosInoculation && (
				<p className="meta-strip text-[0.84rem] text-muted">
					Chaos Inoculation allocated. Chaos resistance excluded.
				</p>
			)}
		</>
	)
}

function CombatReport({ stats, plan }: { stats: Record<string, number>; plan: Plan }) {
	const { hits, mana } = plan
	if (!(hits.length || mana)) return null
	return (
		<Panel className="num tabular-nums">
			<h2>Hit limits & sustain</h2>
			{hits.length > 0 && (
				<>
					<p className="muted text-muted text-sm">
						Largest single hit by type in this configuration, weakest first.
					</p>
					<dl className="map-hits">
						{hits.map(({ type, value }) => (
							<div key={type}>
								<dt>{type}</dt>
								<dd>{format(value)}</dd>
							</div>
						))}
					</dl>
				</>
			)}
			{mana && (
				<div className="map-callout">
					<strong className={mana.balance < 0 ? 'delta-neg text-[#ff9f96]' : 'delta-pos text-[#a9d494]'}>
						{format(Math.abs(mana.balance))} mana/s {mana.balance < 0 ? 'short' : 'spare'} on regen alone
					</strong>
					<p>
						{format(mana.cost)} spent per second vs {format(mana.regen)} regenerated. Excludes leech, flasks
						and other skills.
					</p>
				</div>
			)}
			<div className="table-head meta-strip flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px] text-[0.84rem] text-muted">
				{stats.CombinedDPS !== undefined && <span>Main skill · {format(stats.CombinedDPS)} DPS</span>}
				<Link to="/combat">Inspect in Combat →</Link>
			</div>
		</Panel>
	)
}

function Shopping({ plan, build, weaponSet }: { plan: Plan; build: NormalizedBuild | null; weaponSet?: number }) {
	const [slot, select] = useState('')
	const worn =
		build?.items.filter(item => /^(?:Ring \d|Amulet|Belt|Helmet|Body Armour|Boots|Gloves)$/.test(item.slot)) ?? []
	const item = worn.find(i => i.slot === slot)
	const without = useDefences(item ? build : null, weaponSet, slot)
	const needs =
		item && without.data ? mappingPlan(without.data.stats, build ?? undefined, without.data.weaponSet) : plan
	const [league, setLeague] = useState<string>()
	const leagues = trpc.companion.leagues.useQuery(undefined, { retry: false })
	const chosen = league ?? leagues.data?.leagues[0]?.name ?? ''
	return (
		<Panel>
			<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
				<h2>Find gear</h2>
				<Link to="/trade#upgrades">Unique upgrades →</Link>
			</div>
			{worn.length > 0 && (
				<Select
					label="Plan a replacement"
					value={item?.slot ?? ''}
					onChange={select}
					options={[
						{ value: '', label: 'Current shortfalls' },
						...worn.map(i => ({ value: i.slot, label: `${i.slot} · ${i.name}` }))
					]}
				/>
			)}
			{item && !without.data ? (
				<p role="status">{without.error?.message ?? `Recalculating without ${item.name}…`}</p>
			) : (
				<>
					{item && (
						<>
							<p className="meta-strip text-[0.84rem] text-muted">
								PoB2 with {item.slot} empty. Check attributes, sockets and any lost maximum resistance
								before buying.
							</p>
							<Notes title="Unsupported details" items={without.data?.unsupported ?? []} />
							{needs.requirements.length > 0 && (
								<p className="delta-neg text-[#ff9f96]">
									Also need {needs.requirements.map(r => `${format(r.gap)} ${r.type}`).join(' · ')}
								</p>
							)}
						</>
					)}
					{needs.gaps.length ? (
						<>
							<p className="meta-strip text-[0.84rem] text-muted">
								{item
									? 'These gaps include the stats lost in the swap.'
									: 'These are net gains. Allow for stats you lose in a swap.'}{' '}
								Searches explicit rolls. Clear a field to skip it.
							</p>
							<Autocomplete
								label="Trade league"
								placeholder="Enter league"
								value={chosen}
								onChange={setLeague}
								options={leagues.data?.leagues.map(entry => entry.name) ?? []}
							/>
							<TradeSearch
								key={JSON.stringify([item?.slot, needs.gaps])}
								gaps={needs.gaps}
								base={item?.base}
								league={chosen.trim()}
							/>
						</>
					) : (
						<p className="muted text-muted text-sm">No shortfall in the reported resistances.</p>
					)}
				</>
			)}
		</Panel>
	)
}

function TradeSearch({ gaps, base, league }: { gaps: Plan['gaps']; base?: string; league: string }) {
	const fields = gaps.map(row => ({ key: `#% to ${row.type.toLowerCase()} resistance`, label: row.type }))
	const [pieces, setPieces] = useState('1')
	const [sameBase, setSameBase] = useState(true)
	const [minimums, setMinimums] = useState(() => gaps.map(row => String(Math.ceil(row.gap))))
	const filters = Object.fromEntries(
		fields.map(({ key }, i) => [key, { on: Number(minimums[i]) > 0, min: Number(minimums[i]) }])
	)
	const { url } = equipmentSearch(league, sameBase ? base : undefined, fields, filters)
	return (
		<>
			<div className="actions">
				<label>
					Split gaps across items
					<Input
						type="number"
						min={1}
						step={1}
						value={pieces}
						onChange={event => {
							const { value, valueAsNumber: count, validity } = event.target
							setPieces(value)
							if (validity.valid && count >= 1)
								setMinimums(gaps.map(row => String(Math.ceil(row.gap / count))))
						}}
					/>
				</label>
				{base && (
					<label className="inline">
						<Checkbox checked={sameBase} onChange={setSameBase} />
						Only {base}
					</label>
				)}
			</div>
			<h3>Minimum rolls per item</h3>
			<div className="map-fields">
				{fields.map(({ label }, i) => (
					<label key={label}>
						{label} %
						<Input
							type="number"
							min={0}
							value={minimums[i]}
							onChange={event => setMinimums(minimums.with(i, event.target.value))}
						/>
					</label>
				))}
			</div>
			<div className="actions">
				{url && minimums.some(v => Number(v) > 0) && (
					<a href={url} target="_blank" rel="noreferrer" className={buttonClass.outline}>
						Search trade <ExternalLink size={14} aria-hidden="true" />
					</a>
				)}
				<Link to="/mapping?tab=loot">Test a drop →</Link>
			</div>
		</>
	)
}
