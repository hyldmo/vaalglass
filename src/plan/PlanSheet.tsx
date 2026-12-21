import { useMutation, useQuery } from '@tanstack/react-query'
import { ExternalLink, FolderOpen, Plus, Save, Trash2, Undo2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useBlocker, useNavigate } from 'react-router'
import { type NormalizedBuild, parseBuild } from '../../workers/src/build/model'
import { SLOTS } from '../../workers/src/build/slots'
import { currencies } from '../../workers/src/companion/market'
import { type PlanDocument, type PlanSlot, planDocument } from '../../workers/src/plan'
import { describeBuild } from '../combat/shared'
import { useBuild } from '../lib/build'
import { trpc, trpcClient } from '../lib/trpc'
import { Badge } from '../ui/badge'
import { Button, buttonClass } from '../ui/button'
import { Input } from '../ui/input'
import { Panel } from '../ui/panel'
import { Select } from '../ui/select'
import { Textarea } from '../ui/textarea'
import { callout } from './Progress'
import { Requirements } from './Requirements'
import { amount, SlotRow, slotOptions } from './SlotRow'

type Currency = (typeof currencies)[number]
type Saved = { version: string; plan: PlanDocument }

const units: Record<Currency, string> = { exalted: 'ex', divine: 'div', chaos: 'chaos' }
const orbs: Record<Currency, string> = { exalted: 'Exalted Orb', divine: 'Divine Orb', chaos: 'Chaos Orb' }
const currencyOptions = currencies.map(value => ({ value, label: `${orbs[value]}s` }))
const NONE = 'none'
const format = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 2 })
const sum = (values: (number | undefined)[]) => values.reduce<number>((total, value) => total + (value ?? 0), 0)

/** The tRPC error code, such as CONFLICT. */
const errorCode = (error: unknown) => (error as { data?: { code?: string } } | null)?.data?.code

/** Loads one saved plan of the signed-in player and opens it for editing. */
export function PlanSheet({ id, owner }: { id: string; owner: string }) {
	const loaded = useQuery({
		queryKey: ['plan', owner, id],
		queryFn: () => trpcClient.plans.get.query({ id }),
		gcTime: 0,
		staleTime: Number.POSITIVE_INFINITY,
		retry: false
	})
	if (loaded.error)
		return (
			<Panel>
				<p role="alert" className="error text-[#ffb0a7]">
					{errorCode(loaded.error) === 'NOT_FOUND'
						? 'This plan is not on your account. It may have been deleted.'
						: loaded.error.message}
				</p>
				<Link to="/plan">All plans</Link>
			</Panel>
		)
	if (!loaded.data)
		return (
			<p role="status" className="muted text-muted">
				Loading plan…
			</p>
		)
	return <Sheet id={id} owner={owner} initial={loaded.data} />
}

function Sheet({ id, owner, initial }: { id: string; owner: string; initial: Saved }) {
	const navigate = useNavigate()
	const { build, setBuild, dirty: draftDirty } = useBuild()
	const [last, setLast] = useState<{
		previous: NormalizedBuild
		next: NormalizedBuild
		dirty: boolean
		note: string
	}>()
	const [saved, setSaved] = useState(initial)
	const [plan, setPlan] = useState(initial.plan)
	const [invalid, setInvalid] = useState('')
	const [added, setAdded] = useState<PlanSlot['slot']>(SLOTS[0])
	// Slots have no IDs. Each row keeps its key, so focus and open details follow it when it moves.
	const counter = useRef(0)
	const fresh = (count: number) => Array.from({ length: count }, () => counter.current++)
	const [keys, setKeys] = useState(() => fresh(initial.plan.slots.length))
	const [newKey, setNewKey] = useState<number>()
	const dirty = JSON.stringify(plan) !== JSON.stringify(saved.plan)

	useEffect(() => {
		if (!dirty) return
		const warn = (event: BeforeUnloadEvent) => event.preventDefault()
		window.addEventListener('beforeunload', warn)
		return () => window.removeEventListener('beforeunload', warn)
	}, [dirty])
	// A move to another page inside the app unloads nothing, so ask here. A deleted plan has nothing to save.
	const gone = useRef(false)
	const blocker = useBlocker(() => dirty && !gone.current)
	useEffect(() => {
		if (blocker.state !== 'blocked') return
		if (window.confirm('Leave this plan? Your unsaved changes will be lost.')) blocker.proceed()
		else blocker.reset()
	}, [blocker])

	const builds = useQuery({
		queryKey: ['savedBuilds', owner],
		queryFn: () => trpcClient.savedBuilds.list.query(),
		gcTime: 0,
		retry: false
	})
	const rates = trpc.companion.prices.useQuery(
		{ league: saved.plan.league, category: 'Currency', currency: saved.plan.currency },
		{ retry: false }
	)
	const action = useMutation({
		networkMode: 'always',
		gcTime: 0,
		mutationFn: (task: () => Promise<void>) => task()
	})
	const conflict = errorCode(action.error) === 'CONFLICT'

	const update = (change: Partial<PlanDocument>) => setPlan(current => ({ ...current, ...change }))
	const reorder = <T,>(list: T[], from: number, to: number) => {
		const copy = [...list]
		copy.splice(to, 0, ...copy.splice(from, 1))
		return copy
	}
	function load(next: Saved) {
		setSaved(next)
		setPlan(next.plan)
		setKeys(fresh(next.plan.slots.length))
	}

	function save() {
		const parsed = planDocument.safeParse(plan)
		if (!parsed.success)
			return setInvalid(
				parsed.error.issues
					.map(
						issue =>
							`${issue.path.map(part => (typeof part === 'number' ? part + 1 : String(part).replaceAll('_', ' '))).join(' ')}: ${issue.message}`
					)
					.join(' ')
			)
		setInvalid('')
		action.mutate(async () => {
			const { version } = await trpcClient.plans.save.mutate({ id, version: saved.version, plan: parsed.data })
			setSaved({ version, plan: parsed.data })
			setPlan(parsed.data)
		})
	}
	function remove() {
		if (!window.confirm(`Delete “${saved.plan.name}” from your account?`)) return
		action.mutate(async () => {
			await trpcClient.plans.remove.mutate({ id, version: saved.version })
			gone.current = true
			navigate('/plan')
		})
	}
	function openBuild(buildId: string, name: string) {
		if (build && !window.confirm(`Replace the active draft with “${name}”?`)) return
		action.mutate(async () => {
			const linked = await trpcClient.savedBuilds.get.query({ id: buildId })
			setBuild(await parseBuild(linked.xml))
			navigate('/build')
		})
	}
	function apply(next: NormalizedBuild, note: string) {
		if (!build) return
		setLast({ previous: build, next, dirty: draftDirty, note })
		setBuild(next, true)
	}
	function setReference(change: Partial<NonNullable<PlanDocument['reference']>>) {
		const next = { label: '', url: '', ...plan.reference, ...change }
		update({ reference: next.label || next.url ? next : undefined })
	}

	const unit = units[plan.currency]
	const linked = builds.data?.find(entry => entry.id === plan.build_id)
	const buildOptions = useMemo(() => {
		const list = builds.data ?? []
		return [
			{ value: NONE, label: 'None' },
			...list.map(entry => ({ value: entry.id, label: entry.name })),
			...(plan.build_id && !list.some(entry => entry.id === plan.build_id)
				? [{ value: plan.build_id, label: 'Saved build' }]
				: [])
		]
	}, [builds.data, plan.build_id])
	const spent = sum(plan.slots.map(slot => slot.spent))
	const open = sum(plan.slots.filter(slot => !slot.bought).map(slot => slot.expected_price))
	const left = plan.budget === undefined ? undefined : plan.budget - spent
	const quotes = currencies.flatMap(currency => {
		const price =
			currency !== saved.plan.currency && rates.data?.prices.find(entry => entry.name === orbs[currency])
		return price
			? [
					`1 ${orbs[currency]} = ${price.value.toLocaleString(undefined, { maximumSignificantDigits: 4 })} ${units[saved.plan.currency]}`
				]
			: []
	})

	return (
		<fieldset disabled={action.isPending} className="grid min-w-0 grid-cols-1 gap-[18px] border-0 p-0">
			<Panel>
				<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
					<h2>{saved.plan.name}</h2>
					<div className="actions">
						{dirty && <Badge>Unsaved changes</Badge>}
						<Button type="button" variant="primary" disabled={!dirty} onClick={save}>
							<Save size={15} aria-hidden="true" /> Save
						</Button>
						<Button type="button" variant="quiet" onClick={remove}>
							<Trash2 size={15} aria-hidden="true" /> Delete
						</Button>
						<Link to="/plan" className={buttonClass.quiet}>
							All plans
						</Link>
					</div>
				</div>
				{action.isPending && (
					<p role="status" className="muted text-muted">
						Working…
					</p>
				)}
				{conflict ? (
					<div role="alert" className={`${callout} actions`}>
						This plan changed somewhere else, for example in an MCP client. Load the new version to go on.
						Your unsaved changes will be lost.
						<Button
							type="button"
							variant="outline"
							onClick={() => action.mutate(async () => load(await trpcClient.plans.get.query({ id })))}
						>
							Load the new version
						</Button>
					</div>
				) : (
					(action.error || invalid) && (
						<p role="alert" className="error text-[#ffb0a7]">
							{invalid || action.error?.message}
						</p>
					)
				)}
				<div className="actions gap-x-5 text-[0.92rem] text-muted">
					<span>
						League <span className="text-ink">{plan.league}</span>
					</span>
					{plan.budget === undefined ? (
						<span>No budget</span>
					) : (
						<span>
							Budget{' '}
							<strong className="num text-ink tabular-nums">
								{format(plan.budget)} {unit}
							</strong>
						</span>
					)}
					{plan.reference?.url && (
						<a href={plan.reference.url} target="_blank" rel="noreferrer">
							{plan.reference.label || plan.reference.url} <ExternalLink size={14} aria-hidden="true" />
						</a>
					)}
					{plan.build_id && (
						<Button
							type="button"
							variant="outline"
							className="max-w-full"
							onClick={() =>
								plan.build_id && openBuild(plan.build_id, linked?.name ?? 'the linked build')
							}
						>
							<FolderOpen size={15} aria-hidden="true" />
							<span className="whitespace-normal">
								Open {linked ? `“${linked.name}”` : 'linked build'} as active build
							</span>
						</Button>
					)}
				</div>
				<p className="text-[0.92rem] text-muted">
					{build ? (
						<>
							The checks on this page calculate with your active build:{' '}
							<span className="text-ink">{describeBuild(build)}</span>.
						</>
					) : plan.build_id ? (
						'The checks on this page need an active build. Open the linked build with the button above.'
					) : (
						<>
							The checks on this page need an active build. <Link to="/build">Open a build</Link> first.
						</>
					)}
				</p>
				{last?.next === build && (
					<div role="status" className={`${callout} actions`}>
						{last.note}
						<Button
							type="button"
							variant="outline"
							onClick={() => {
								setBuild(last.previous, last.dirty)
								setLast(undefined)
							}}
						>
							<Undo2 size={15} aria-hidden="true" /> Undo
						</Button>
					</div>
				)}
				{plan.notes && <p className="whitespace-pre-line">{plan.notes}</p>}
				<details>
					<summary>Plan settings</summary>
					<div className="mt-3 grid grid-cols-1 gap-4">
						<div className="grid">
							<Input
								label="Name"
								required
								maxLength={100}
								value={plan.name}
								onChange={event => update({ name: event.target.value })}
							/>
							<Input
								label="League"
								required
								maxLength={80}
								value={plan.league}
								onChange={event => update({ league: event.target.value })}
							/>
							<Select
								label="Currency"
								value={plan.currency}
								options={currencyOptions}
								onChange={currency => update({ currency })}
							/>
							<Input
								label={`Budget (${unit})`}
								type="number"
								min="0"
								step="any"
								value={plan.budget ?? ''}
								onChange={event => update({ budget: amount(event.target.value) })}
							/>
							<Input
								label="Reference label"
								maxLength={200}
								value={plan.reference?.label ?? ''}
								onChange={event => setReference({ label: event.target.value })}
							/>
							<Input
								label="Reference link"
								type="url"
								value={plan.reference?.url ?? ''}
								onChange={event => setReference({ url: event.target.value })}
							/>
							<Select
								label="Linked build"
								value={plan.build_id ?? NONE}
								options={buildOptions}
								onChange={value => update({ build_id: value === NONE ? undefined : value })}
							/>
						</div>
						<Textarea
							label="Plan notes"
							rows={4}
							maxLength={5000}
							value={plan.notes ?? ''}
							onChange={event => update({ notes: event.target.value || undefined })}
						/>
					</div>
				</details>
			</Panel>

			<Panel>
				<h2>Totals</h2>
				<dl className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-1.5">
					{(
						[
							['Spent', spent],
							['Open slots, expected', open],
							['Budget left', left]
						] as const
					).map(([name, value]) => (
						<div
							key={name}
							className="grid gap-1 border border-outline border-solid bg-field px-3 py-[10px]"
						>
							<dt className="muted text-muted text-xs">{name}</dt>
							<dd>
								<strong
									className={`num text-lg tabular-nums ${value !== undefined && value < 0 ? 'delta-neg text-[#ff9f96]' : 'text-gold-hi'}`}
								>
									{value === undefined ? 'No budget' : `${format(value)} ${unit}`}
								</strong>
							</dd>
						</div>
					))}
				</dl>
				{left !== undefined && open > left && (
					<p className={callout}>
						The open slots are expected to cost {format(open - left)} {unit} more than the budget left.
					</p>
				)}
				{quotes.length > 0 && rates.data && (
					<p className="meta-strip text-[0.84rem] text-muted">
						{quotes.join(' · ')} · {rates.data.source} · {rates.data.league} ·{' '}
						{new Date(rates.data.observed_at).toLocaleString()}
					</p>
				)}
			</Panel>

			<Panel>
				<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
					<h2>Slots</h2>
					<span className="meta-strip text-[0.84rem] text-muted">
						{plan.slots.filter(slot => slot.bought).length} of {plan.slots.length} bought
					</span>
				</div>
				{plan.slots.length ? (
					<ol className="@container grid grid-cols-1">
						{plan.slots.map((slot, index) => (
							<SlotRow
								key={keys[index]}
								slot={slot}
								index={index}
								count={plan.slots.length}
								unit={unit}
								league={plan.league}
								currency={plan.currency}
								onEquip={apply}
								editing={keys[index] === newKey}
								onChange={next => update({ slots: plan.slots.with(index, next) })}
								onMove={to => {
									update({ slots: reorder(plan.slots, index, to) })
									setKeys(current => reorder(current, index, to))
								}}
								onRemove={() => {
									update({ slots: plan.slots.toSpliced(index, 1) })
									setKeys(current => current.toSpliced(index, 1))
								}}
							/>
						))}
					</ol>
				) : (
					<p className="muted text-muted">No slots yet.</p>
				)}
				<div className="actions items-end">
					<Select label="New slot" value={added} options={slotOptions} onChange={setAdded} />
					<Button
						type="button"
						variant="outline"
						disabled={plan.slots.length >= 40}
						onClick={() => {
							const key = counter.current++
							update({ slots: [...plan.slots, { slot: added, goal: '', search: {}, bought: false }] })
							setKeys(current => [...current, key])
							setNewKey(key)
						}}
					>
						<Plus size={15} aria-hidden="true" /> Add slot
					</Button>
				</div>
			</Panel>

			<Requirements onApply={apply} />
		</fieldset>
	)
}
