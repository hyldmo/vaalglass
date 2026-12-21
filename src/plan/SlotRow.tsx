import { ArrowDown, ArrowUp, ExternalLink, Pencil, RefreshCw, Trash2, X } from 'lucide-react'
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import type { NormalizedBuild } from '../../workers/src/build'
import { SLOTS } from '../../workers/src/build/slots'
import type { currencies } from '../../workers/src/companion/market'
import { statuses } from '../../workers/src/companion/price'
import { type WeightedSearch, weightedSearch, weightedShape } from '../../workers/src/companion/weighted-search'
import type { Calculator } from '../../workers/src/engine'
import type { PlanSearch, PlanSlot } from '../../workers/src/plan'
import { useCalculation } from '../combat/local'
import { DiffTable, statLabel } from '../combat/shared'
import { useBuild } from '../lib/build'
import { readDrop, slotLabel, type Trial, tryDrop } from '../mapping/loot'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Checkbox } from '../ui/checkbox'
import { Input } from '../ui/input'
import { Select } from '../ui/select'
import { Textarea } from '../ui/textarea'
import { Progress, settings } from './Progress'

/** An empty field clears the number. */
export const amount = (value: string) => (value === '' ? undefined : Number(value))

export const slotOptions = SLOTS.map(value => ({ value, label: slotLabel(value) }))
const statusLabels: Record<(typeof statuses)[number], string> = {
	securable: 'Instant buyout',
	available: 'Instant buyout or in person',
	online: 'In person, seller online',
	any: 'Any seller, also offline'
}
const statusOptions = statuses.map(value => ({ value, label: statusLabels[value] }))
const known = [
	'status',
	'max_price',
	'category',
	'base',
	'max_level',
	'stats',
	'any_of',
	'equipment',
	'exclude_corrupted',
	'weights',
	'derived'
]
const ROMAN = ['I', 'II', 'III']
const NAMES: Record<string, string> = {
	strength: 'Strength',
	dexterity: 'Dexterity',
	intelligence: 'Intelligence',
	all_attributes: 'to all Attributes',
	life: 'Life',
	fire_resistance: 'Fire Resistance',
	cold_resistance: 'Cold Resistance',
	lightning_resistance: 'Lightning Resistance',
	chaos_resistance: 'Chaos Resistance',
	str: 'Strength',
	dex: 'Dexterity',
	int: 'Intelligence',
	lvl: 'level'
}

function range({ min, max }: { min?: number; max?: number }) {
	if (min !== undefined && max !== undefined) return `${min} to ${max}`
	if (min !== undefined) return `at least ${min}`
	if (max !== undefined) return `at most ${max}`
	return 'any value'
}

function describeSearch(search: PlanSearch, unit: string) {
	return [
		search.status && statusLabels[search.status],
		search.max_price !== undefined && `pay at most ${search.max_price} ${unit}`,
		search.category && `category ${search.category}`,
		search.base && `base ${search.base}`,
		search.max_level !== undefined && `requires level ${search.max_level} or lower`,
		...Object.entries(search.stats ?? {}).map(([id, bound]) => `${bound.label || id} ${range(bound)}`),
		...(search.any_of ?? []).map(
			group => `${group.count} of ${group.stats.map(stat => stat.label || stat.stat).join(', ')}`
		),
		...Object.entries(search.equipment ?? {}).map(
			([key, bound]) => `${key.replaceAll('_', ' ')} ${range(bound ?? {})}`
		),
		search.exclude_corrupted && 'no corrupted items',
		search.weights &&
			`PoB goals ${Object.entries(search.weights)
				.map(([stat, weight]) => `${statLabel(stat)} ${weight}`)
				.join(', ')}`,
		...Object.keys(search)
			.filter(key => !known.includes(key))
			.map(key => `keeps ${key.replaceAll('_', ' ')}`)
	]
		.filter(Boolean)
		.join(' · ')
}

/** The item name of a target: a unique name, or the name line of a pasted item text. */
function itemName(target: string) {
	const lines = target.split('\n').map(line => line.trim())
	return lines[lines.findIndex(line => line.startsWith('Rarity:')) + 1] || lines[0]
}

/** A target without a Rarity line is a unique's name. */
const uniqueTarget = (target = '') => target !== '' && (!/^Rarity:/m.test(target) || /^Rarity: Unique$/m.test(target))

/** The weighted search inputs of a slot, without the build. Labels and derived constraints are output only. */
function searchInput(slot: PlanSlot, league: string, currency: (typeof currencies)[number]) {
	const { search } = slot
	return {
		league,
		currency,
		budget: search.max_price || slot.expected_price,
		slot: slot.slot,
		base: search.base,
		category: search.category,
		maximum_requirements: search.max_level === undefined ? undefined : { lvl: search.max_level },
		status: search.status ?? 'available',
		weights: search.weights,
		exclude_corrupted: search.exclude_corrupted,
		stats: Object.entries(search.stats ?? {}).map(([stat, { min, max }]) => ({ stat, min, max })),
		any_of: search.any_of?.map(({ count, stats }) => ({
			count,
			stats: stats.map(({ label: _, ...stat }) => stat)
		})),
		equipment: search.equipment
	}
}

async function regenerate(
	{ build, ...input }: ReturnType<typeof searchInput> & { build: string },
	calculate: Calculator
) {
	if (!input.budget) throw new Error('Set Pay at most for this slot first.')
	const raw: Record<string, unknown> = { ...input, build }
	// Each field's schema fills in its default, as the MCP tool does.
	const parsed: Record<string, unknown> = {}
	for (const [key, schema] of Object.entries(weightedShape)) {
		const field = schema.safeParse(raw[key])
		if (!field.success) throw new Error(`${key.replaceAll('_', ' ')}: ${field.error.issues[0]?.message}`)
		parsed[key] = field.data
	}
	return weightedSearch(parsed as WeightedSearch, calculate)
}

type Derived = NonNullable<PlanSearch['derived']>[number]
function words({ constraint, value, weapon_set }: Derived) {
	const [kind, key = ''] = constraint.split('.')
	const set = `weapon set ${ROMAN[weapon_set - 1]}`
	const name = NAMES[key] ?? key
	if (kind === 'maximum_requirements') return `Item requirement at most ${value} ${name}, so ${set} can use it`
	if (key.endsWith('_resistance')) return `Needs ${value}% ${name} to keep it capped on ${set}`
	return `Needs ${value} ${name} to keep the requirement on ${set}`
}

const VERDICTS: Record<Trial['verdict'], [string, string]> = {
	upgrade: ['Upgrade', 'badge-pos'],
	downgrade: ['Downgrade', 'badge-neg'],
	tradeoff: ['Trade-off', 'badge-gold'],
	same: ['No tracked change', ''],
	blocked: ['Cannot equip as is', 'badge-neg'],
	unverified: ['No verdict', '']
}
const names = (stats: string[]) => stats.map(statLabel).join(', ')

function BoughtCheck({ trial, label, onEquip }: { trial: Trial; label: string; onEquip: () => void }) {
	const [title, tone] = VERDICTS[trial.verdict]
	return (
		<div className="panel grid gap-3">
			<p className="actions">
				<Badge className={tone}>{title}</Badge>
				<span className="meta-strip text-[0.84rem] text-muted">
					{trial.drop.name} in {label} · {trial.skill}
				</span>
			</p>
			{trial.verdict === 'unverified' ? (
				<p>PoB gives the same result with {label} empty. It may not know this base or its modifiers yet.</p>
			) : (
				(trial.gains.length > 0 || trial.losses.length > 0) && (
					<p>
						{trial.gains.length > 0 && `Gains ${names(trial.gains)}. `}
						{trial.losses.length > 0 && `Loses ${names(trial.losses)}.`}
					</p>
				)
			)}
			{trial.blockers.length > 0 && (
				<ul className="delta-neg list-disc pl-5 text-[#ff9f96]">
					{trial.blockers.map(line => (
						<li key={line}>{line}</li>
					))}
				</ul>
			)}
			{trial.skipped.length > 0 && (
				<ul className="muted list-disc pl-5 text-muted">
					{trial.skipped.map(line => (
						<li key={line}>Not checked. {line}</li>
					))}
				</ul>
			)}
			{trial.verified && <DiffTable baselineLabel="Now" candidateLabel="With item" rows={trial.rows} />}
			<div className="actions">
				<Button type="button" variant="outline" onClick={onEquip}>
					Equip in build
				</Button>
				<span className="meta-strip text-[0.84rem] text-muted">Also ticks {label} as bought.</span>
			</div>
		</div>
	)
}

type Props = {
	slot: PlanSlot
	index: number
	count: number
	/** The short name of the plan's currency, such as ex. */
	unit: string
	league: string
	currency: (typeof currencies)[number]
	/** Open the editor when the row first shows, for a slot the player just added. */
	editing?: boolean
	onChange: (slot: PlanSlot) => void
	onMove: (to: number) => void
	onRemove: () => void
	/** Makes a calculated build the active build. */
	onEquip: (next: NormalizedBuild, note: string) => void
}

/** One slot of a gear plan: what to buy, what it should cost and what was bought. */
export function SlotRow({
	slot,
	index,
	count,
	unit,
	league,
	currency,
	editing = false,
	onChange,
	onMove,
	onRemove,
	onEquip
}: Props) {
	const label = slotLabel(slot.slot)
	const set = (change: Partial<PlanSlot>) => onChange({ ...slot, ...change })
	const [open, setOpen] = useState(editing)
	const editor = useId()
	const moved = useRef<HTMLButtonElement | null>(null)
	// React moves the row's element, and the browser drops focus from a moved element.
	useEffect(() => {
		moved.current?.focus()
		moved.current = null
	})
	const move = (to: number) => (event: { currentTarget: HTMLButtonElement }) => {
		moved.current = event.currentTarget
		onMove(to)
	}
	const target = slot.target && itemName(slot.target)
	const search = describeSearch(slot.search, unit)
	const { build } = useBuild()
	const input = searchInput(slot, league, currency)
	const refresh = useCalculation(regenerate, settings, JSON.stringify(input))
	const store = useEffectEvent((result: Awaited<ReturnType<typeof weightedSearch>>) => {
		const labels = new Map(result.resolved_stats.map(entry => [entry.stat, entry.label]))
		const { stats, any_of } = slot.search
		set({
			trade_url: result.url ?? undefined,
			search: {
				...slot.search,
				...(stats && {
					stats: Object.fromEntries(
						Object.entries(stats).map(([id, bound]) => [
							id,
							{ ...bound, label: bound.label || labels.get(id) }
						])
					)
				}),
				...(any_of && {
					any_of: any_of.map(group => ({
						...group,
						stats: group.stats.map(stat => ({ ...stat, label: stat.label || labels.get(stat.stat) }))
					}))
				}),
				derived: (result.protect?.derived ?? []).map(({ constraint, value, weapon_set, reason }) => ({
					constraint,
					value,
					weapon_set,
					reason
				}))
			}
		})
	})
	useEffect(() => {
		if (refresh.data) store(refresh.data)
	}, [refresh.data])
	const derived = slot.search.derived ?? []
	const bought = slot.bought_item ? readDrop(slot.bought_item) : undefined
	const check = useCalculation(tryDrop, settings, `${slot.slot}\n${slot.bought_item}`)
	const [equipped, setEquipped] = useState('')
	function equip({ candidate, drop }: Trial) {
		set({ bought: true })
		onEquip(candidate, `Equipped ${drop.name} in ${label} in your active build.`)
		setEquipped(`Equipped ${drop.name} and ticked ${label} as bought.`)
	}
	return (
		// Narrow: the price, spent, trade link and Edit go on a second line, under the goal.
		<li className="grid @3xl:grid-cols-[auto_minmax(0,1fr)_auto] grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 border-outline border-t border-solid py-2.5 first:border-t-0">
			<label className="calc-check col-start-1 row-start-1 flex min-h-9 cursor-pointer items-center">
				<Checkbox checked={slot.bought} onChange={bought => set({ bought })} />
				<span className="sr-only">{label} bought</span>
			</label>
			<div className={`col-start-2 row-start-1 min-w-0 ${slot.bought ? 'text-muted' : ''}`}>
				<h3 className={`inline ${slot.bought ? 'text-muted' : ''}`}>{label}</h3> <span>{slot.goal}</span>
				{target && !slot.goal.includes(target) && (
					<span className={slot.bought ? '' : 'text-gold'}> · {target}</span>
				)}
				{search && <p className={`text-[0.84rem] text-muted ${open ? '' : '@max-3xl:hidden'}`}>{search}</p>}
			</div>
			<div className="actions @3xl:col-start-3 col-start-2 @3xl:row-start-1 row-start-2">
				{slot.expected_price !== undefined && (
					<span className="whitespace-nowrap text-[0.84rem] text-muted">
						Expected{' '}
						<strong className={`num tabular-nums ${slot.bought ? '' : 'text-ink'}`}>
							{slot.expected_price} {unit}
						</strong>
					</span>
				)}
				<label className="inline flex items-center gap-2 whitespace-nowrap text-[0.84rem] text-muted">
					Spent ({unit})
					<Input
						type="number"
						min="0"
						step="any"
						className="w-20"
						value={slot.spent ?? ''}
						onChange={event => set({ spent: amount(event.target.value) })}
					/>
				</label>
				{slot.trade_url && (
					<a href={slot.trade_url} target="_blank" rel="noreferrer">
						Open trade search <ExternalLink size={14} aria-hidden="true" />
					</a>
				)}
				{/* The weighted search finds rare items, so a unique keeps its stored search. */}
				{!uniqueTarget(slot.target) && (
					<Button
						type="button"
						variant="quiet"
						disabled={!build || refresh.isPending}
						onClick={() => build && refresh.mutate({ ...input, build: build.xml })}
					>
						<RefreshCw size={15} aria-hidden="true" />
						<span className="@max-3xl:sr-only">Refresh search</span>
					</Button>
				)}
				<Button
					type="button"
					variant="quiet"
					aria-expanded={open}
					aria-controls={editor}
					onClick={() => setOpen(!open)}
				>
					<Pencil size={15} aria-hidden="true" />
					<span className="@max-3xl:sr-only">Edit</span>
				</Button>
			</div>
			{(refresh.isPending || refresh.error || ((open || refresh.data) && derived.length > 0)) && (
				<div className="col-[2/-1] grid min-w-0 gap-1.5 text-[0.92rem]">
					<Progress
						calculation={refresh}
						working={`PoB is calculating a search for ${label}…`}
						feature="Refresh search"
					/>
					{(open || refresh.data) && derived.length > 0 && (
						<>
							<p className="text-muted">To keep your build working, the search also asks for:</p>
							<ul className="list-disc pl-5">
								{derived.map(row => (
									<li key={row.constraint}>
										{words(row)}. <span className="text-[0.84rem] text-muted">{row.reason}</span>
									</li>
								))}
							</ul>
						</>
					)}
				</div>
			)}
			{open && (
				<div
					id={editor}
					role="group"
					aria-label={`Edit ${label}`}
					className="col-span-full grid grid-cols-1 gap-[14px] pt-1.5 pb-2"
				>
					<div className="grid">
						<Select
							label="Slot"
							value={slot.slot}
							options={slotOptions}
							onChange={value => set({ slot: value })}
						/>
						<Input
							label="Goal"
							value={slot.goal}
							maxLength={500}
							onChange={event => set({ goal: event.target.value })}
						/>
						<Input
							label={`Expected price (${unit})`}
							type="number"
							min="0"
							step="any"
							value={slot.expected_price ?? ''}
							onChange={event => set({ expected_price: amount(event.target.value) })}
						/>
						<Input
							label="Trade search link"
							type="url"
							value={slot.trade_url ?? ''}
							onChange={event => set({ trade_url: event.target.value || undefined })}
						/>
					</div>
					<div className="grid">
						<Textarea
							label="Target item"
							rows={3}
							value={slot.target ?? ''}
							onChange={event => set({ target: event.target.value || undefined })}
						/>
						<div className="grid min-w-0 grid-cols-1 gap-2">
							<Textarea
								label="Bought item"
								rows={3}
								placeholder="Paste the item text from the game"
								value={slot.bought_item ?? ''}
								onChange={event => set({ bought_item: event.target.value || undefined })}
							/>
							{bought && !('error' in bought) && (
								<>
									<div className="actions">
										<Button
											type="button"
											variant="outline"
											disabled={!build || check.isPending}
											onClick={() => {
												setEquipped('')
												if (build) check.mutate({ build, text: bought.text, slot: slot.slot })
											}}
										>
											Compare with active build
										</Button>
									</div>
									<Progress
										calculation={check}
										working={`PoB is calculating your build with ${bought.name}…`}
										feature="Comparing a bought item"
									/>
									{check.data && (
										<BoughtCheck
											trial={check.data}
											label={label}
											onEquip={() => equip(check.data!)}
										/>
									)}
									{equipped && <p role="status">{equipped}</p>}
								</>
							)}
						</div>
						<Textarea
							label="Notes"
							rows={3}
							value={slot.notes ?? ''}
							onChange={event => set({ notes: event.target.value || undefined })}
						/>
					</div>
					<fieldset className="grid min-w-0 grid-cols-1 gap-[14px] border-0 p-0">
						<legend className="mb-3 text-[#d3c8b6] text-[0.92rem]">Search constraints</legend>
						<SearchFields search={slot.search} unit={unit} onChange={search => set({ search })} />
					</fieldset>
					<div className="actions">
						<Button type="button" variant="quiet" disabled={index === 0} onClick={move(index - 1)}>
							<ArrowUp size={15} aria-hidden="true" /> Move up
						</Button>
						<Button type="button" variant="quiet" disabled={index === count - 1} onClick={move(index + 1)}>
							<ArrowDown size={15} aria-hidden="true" /> Move down
						</Button>
						<Button type="button" variant="quiet" onClick={onRemove}>
							<Trash2 size={15} aria-hidden="true" /> Remove {label}
						</Button>
					</div>
				</div>
			)}
		</li>
	)
}

function SearchFields({
	search,
	unit,
	onChange
}: {
	search: PlanSearch
	unit: string
	onChange: (search: PlanSearch) => void
}) {
	const [stat, setStat] = useState('')
	const set = (change: Partial<PlanSearch>) => onChange({ ...search, ...change })
	const stats = search.stats ?? {}
	const bound = (id: string, key: 'min' | 'max', value: string) =>
		set({ stats: { ...stats, [id]: { ...stats[id], [key]: amount(value) } } })
	return (
		<>
			<div className="grid">
				<Select
					label="Listing status"
					value={search.status ?? 'available'}
					options={statusOptions}
					onChange={status => set({ status })}
				/>
				<Input
					label={`Pay at most (${unit})`}
					type="number"
					min="0"
					step="any"
					value={search.max_price ?? ''}
					onChange={event => set({ max_price: amount(event.target.value) })}
				/>
				<Input
					label="Trade category"
					placeholder="weapon.onesword"
					value={search.category ?? ''}
					onChange={event => set({ category: event.target.value || undefined })}
				/>
				<Input
					label="Base type"
					value={search.base ?? ''}
					onChange={event => set({ base: event.target.value || undefined })}
				/>
				<Input
					label="Required level at most"
					type="number"
					min="1"
					max="100"
					step="1"
					value={search.max_level ?? ''}
					onChange={event => set({ max_level: amount(event.target.value) })}
				/>
			</div>
			{Object.entries(stats).map(([id, value]) => (
				<fieldset key={id} className="actions items-end border-0 p-0">
					<legend className="mb-1.5 text-[#d3c8b6] text-[0.92rem]" title={id}>
						{value.label || id}
					</legend>
					<Input
						label="At least"
						type="number"
						step="any"
						value={value.min ?? ''}
						onChange={event => bound(id, 'min', event.target.value)}
					/>
					<Input
						label="At most"
						type="number"
						step="any"
						value={value.max ?? ''}
						onChange={event => bound(id, 'max', event.target.value)}
					/>
					<Button
						type="button"
						variant="quiet"
						aria-label={`Remove ${value.label || id}`}
						onClick={() =>
							set({ stats: Object.fromEntries(Object.entries(stats).filter(([key]) => key !== id)) })
						}
					>
						<X size={15} aria-hidden="true" />
					</Button>
				</fieldset>
			))}
			<div className="actions items-end">
				<Input
					label="Trade stat ID"
					placeholder="explicit.stat_3299347043"
					value={stat}
					maxLength={100}
					onChange={event => setStat(event.target.value)}
				/>
				<Button
					type="button"
					variant="outline"
					disabled={!stat.trim() || stat.trim() in stats}
					onClick={() => {
						set({ stats: { ...stats, [stat.trim()]: {} } })
						setStat('')
					}}
				>
					Add stat
				</Button>
			</div>
		</>
	)
}
