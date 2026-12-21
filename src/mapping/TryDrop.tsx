import {
	createTooltipController,
	Tooltip,
	TooltipContent,
	type TooltipController,
	TooltipTrigger
} from '@ui-sdk/react/tooltip'
import { ChevronDown } from 'lucide-react'
import { useEffect, useEffectEvent, useId, useState } from 'react'
import { useLocation } from 'react-router'
import type { Item, NormalizedBuild } from '../../workers/src/build'
import { ItemTip, rarity } from '../build/ItemTip'
import { useCalculation } from '../combat/local'
import { DiffTable, describeBuild, format, Notes, statLabel } from '../combat/shared'
import { activeItems, type Drop, fits, readDrop, setLabel, slotLabel, type Trial, tryDrops } from './loot'
import type { DraftProps } from './Mapping'
import './try-drop.css'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Panel } from '../ui/panel'
import { Select } from '../ui/select'
import { Textarea } from '../ui/textarea'

type Entry = Awaited<ReturnType<typeof tryDrops>>[number]
const MAX = 20
/** The changes each ranked row shows. The row lists the other gains and losses by name. */
const MAIN = ['CombinedDPS', 'TotalEHP', 'Life']
const settings = {}
const names = (stats: string[]) => stats.map(statLabel).join(', ')
const asItem = (trial: Trial): Item => ({ ...trial.drop, slot: trial.slot, itemId: '' })
const VERDICTS: Record<Trial['verdict'], { title: string; tone: string; detail: (trial: Trial) => string }> = {
	upgrade: {
		title: 'Upgrade',
		tone: 'badge-pos',
		detail: trial => `Gains ${names(trial.gains)}. Nothing tracked drops.`
	},
	downgrade: { title: 'Downgrade', tone: 'badge-neg', detail: trial => `Loses ${names(trial.losses)}.` },
	tradeoff: {
		title: 'Trade-off',
		tone: 'badge-gold',
		detail: trial => `Gains ${names(trial.gains)}. Loses ${names(trial.losses)}.`
	},
	same: { title: 'No tracked change', tone: '', detail: () => 'PoB uses the item, but no stat below changes.' },
	blocked: { title: 'Cannot equip as is', tone: 'badge-neg', detail: () => 'Meet these requirements first.' },
	unverified: {
		title: 'No verdict',
		tone: '',
		detail: trial =>
			trial.calculation_error ??
			`PoB gives the same result with ${slotLabel(trial.slot)} empty. It may not know this base or its modifiers yet.`
	}
}

/** Each copied item starts with its item class line. */
const split = (text: string) =>
	text
		.replace(/\r/g, '')
		.split(/\n(?=[ \t]*Item Class: )/)
		.map(part => part.trim())
		.filter(Boolean)

/** The slot to try every item in: the choice, or the best fit of the first readable item. */
function choose(texts: string[], choice: string, build: NormalizedBuild) {
	if (texts.length > MAX) return { error: `Paste up to ${MAX} items at a time. This text has ${texts.length}.` }
	const drops = texts.map(readDrop)
	const drop = drops.find((entry): entry is Drop => !('error' in entry))
	const [failed] = drops
	if (!drop) return { error: failed && 'error' in failed ? failed.error : '' }
	const { slots, slot } = fits(drop, build)
	return { drop, slots, slot: slots.includes(choice) ? choice : slot }
}

function Blockers({ trial }: { trial: Trial }) {
	return (
		trial.blockers.length > 0 && (
			<ul className="delta-neg list-disc pl-5 text-[#ff9f96]">
				{trial.blockers.map(line => (
					<li key={line}>{line}</li>
				))}
			</ul>
		)
	)
}

function WeaponSets({ trial }: { trial: Trial }) {
	const checked = trial.weapon_sets.flatMap(check => ('error' in check ? [] : [check]))
	if (!(checked.length || trial.skipped.length)) return null
	const changes = checked.map(
		check =>
			[
				check.gains.length > 0 && `Gains ${names(check.gains)}.`,
				check.losses.length > 0 && `Loses ${names(check.losses)}.`
			]
				.filter(Boolean)
				.join(' ') || 'No tracked change.'
	)
	return (
		<div className="try-drop-sets">
			{checked.length > 0 && (
				<>
					<h4>Weapon sets checked</h4>
					<ul className="list-disc pl-5">
						{checked.map((check, index) => (
							<li key={check.weapon_set}>
								{setLabel(check.weapon_set)}
								{check.skill && ` · ${check.skill}`}:{' '}
								{index > 0 && changes[index] === changes[0]
									? `Same changes as ${setLabel(checked[0].weapon_set)}.`
									: changes[index]}
							</li>
						))}
					</ul>
				</>
			)}
			{trial.skipped.length > 0 && (
				<>
					<h4>Not checked</h4>
					<ul className="muted list-disc pl-5 text-muted">
						{trial.skipped.map(line => (
							<li key={line}>{line}</li>
						))}
					</ul>
				</>
			)}
		</div>
	)
}

/** Everything below the verdict: what else the swap removes, the full table, each weapon set and Equip. */
function Details({ trial, onEquip }: { trial: Trial; onEquip: (trial: Trial) => void }) {
	return (
		<>
			{trial.freed.length > 0 && (
				<p className="meta-strip text-[0.84rem] text-muted">
					This weapon also removes {trial.freed[0].name} from {slotLabel(trial.freed[0].slot)}.
				</p>
			)}
			{trial.unsupported.length > 0 && (
				<div>
					<p className="delta-neg text-[#ff9f96]">
						PoB does not model {trial.unsupported.length === 1 ? 'this line' : 'these lines'} on the item.
						The numbers leave {trial.unsupported.length === 1 ? 'it' : 'them'} out.
					</p>
					<ul className="muted list-disc pl-5 text-muted text-sm">
						{trial.unsupported.map(line => (
							<li key={line}>{line}</li>
						))}
					</ul>
				</div>
			)}
			{trial.verified && trial.gaps.length > 0 && (
				<p className="map-callout">
					To cap resistances after this swap, add{' '}
					{trial.gaps.map(row => `+${format(row.gap)}% ${row.type}`).join(' · ')}.
				</p>
			)}
			{trial.verified && <DiffTable baselineLabel="Now" candidateLabel="With item" rows={trial.rows} />}
			<WeaponSets trial={trial} />
			<Notes title="Assumptions" items={trial.assumptions} />
			<div className="actions">
				<Button type="button" variant="outline" onClick={() => onEquip(trial)}>
					Equip in draft
				</Button>
				<span className="meta-strip text-[0.84rem] text-muted">
					Keeps your pinned baseline and other edits. You can undo it.
				</span>
			</div>
		</>
	)
}

function Result({ trial, onEquip }: { trial: Trial; onEquip: (trial: Trial) => void }) {
	const id = useId()
	const verdict = VERDICTS[trial.verdict]
	return (
		<Panel className="try-drop-result" aria-labelledby={id}>
			<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
				<h3 id={id}>
					<Badge className={verdict.tone}>
						{verdict.title}
						{trial.unsupported.length ? ' · partial calculation' : ''}
					</Badge>
				</h3>
				<span className="meta-strip text-[0.84rem] text-muted">
					{trial.drop.name} in {slotLabel(trial.slot)} · PoB2 {trial.version.revision} · {trial.skill} · set{' '}
					{trial.weaponSet}
				</span>
			</div>
			<p>{verdict.detail(trial)}</p>
			<Blockers trial={trial} />
			<Details trial={trial} onEquip={onEquip} />
		</Panel>
	)
}

/** Damage, effective health and life, then the other stats that decide the verdict. */
function Changes({ trial }: { trial: Trial }) {
	const rows = trial.rows.filter(row => MAIN.includes(row.stat) && row.difference)
	const gains = trial.gains.filter(stat => !MAIN.includes(stat))
	const losses = trial.losses.filter(stat => !MAIN.includes(stat))
	if (!(trial.verified && (rows.length || gains.length || losses.length))) return null
	const tone = (gain: boolean) => (gain ? 'delta-pos text-[#a9d494]' : 'delta-neg text-[#ff9f96]')
	return (
		<p className="try-drop-changes">
			{rows.map(row => {
				const sign = (row.difference ?? 0) > 0 ? '+' : ''
				return (
					<span key={row.stat} className={tone((row.difference ?? 0) > 0)}>
						{statLabel(row.stat)} {sign}
						{format(row.difference)}
						{row.percent !== null && ` (${sign}${format(row.percent)}%)`}
					</span>
				)
			})}
			{gains.length > 0 && <span className={tone(true)}>Gains {names(gains)}</span>}
			{losses.length > 0 && <span className={tone(false)}>Loses {names(losses)}</span>}
		</p>
	)
}

function Row({
	entry,
	rank,
	tip,
	onEquip
}: {
	entry: Entry
	rank: number
	tip: TooltipController<Item>
	onEquip: (trial: Trial) => void
}) {
	const id = useId()
	const [open, setOpen] = useState(false)
	if ('error' in entry) {
		const drop = readDrop(entry.text)
		return (
			<li className="try-drop-rank">
				<div className="try-drop-head">
					<span className="try-drop-place">{rank}.</span>
					<span className="try-drop-name">{'error' in drop ? entry.text.split('\n')[0] : drop.name}</span>
					<Badge className="badge-neg">Not tried</Badge>
				</div>
				<p className="error text-[#ffb0a7]">{entry.error}</p>
			</li>
		)
	}
	const verdict = VERDICTS[entry.verdict]
	return (
		<li className="try-drop-rank">
			<div className="try-drop-head">
				<span className="try-drop-place">{rank}.</span>
				<TooltipTrigger
					controller={tip}
					payload={asItem(entry)}
					className="try-drop-name try-drop-toggle"
					aria-expanded={open}
					aria-controls={id}
					onClick={() => setOpen(!open)}
				>
					{entry.drop.name}
					<ChevronDown size={16} aria-hidden="true" />
				</TooltipTrigger>
				<Badge className={verdict.tone}>
					{verdict.title}
					{entry.unsupported.length ? ' · partial' : ''}
				</Badge>
			</div>
			<Changes trial={entry} />
			<Blockers trial={entry} />
			<div id={id} className="try-drop-detail" hidden={!open}>
				<p>{verdict.detail(entry)}</p>
				<Details trial={entry} onEquip={onEquip} />
			</div>
		</li>
	)
}

/** Several items for one slot, best first. Each row opens to the full comparison. */
function Ranking({ results, onEquip }: { results: Entry[]; onEquip: (trial: Trial) => void }) {
	const id = useId()
	const [tip] = useState(() => createTooltipController<Item>())
	const first = results.find((entry): entry is Trial => !('error' in entry))
	return (
		<Panel className="try-drop-result" aria-labelledby={id}>
			<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
				<h3 id={id}>
					{results.length} items{first && ` in ${slotLabel(first.slot)}`}, best first
				</h3>
				{first && (
					<span className="meta-strip text-[0.84rem] text-muted">
						PoB2 {first.version.revision} · {first.skill} · set {first.weaponSet}
					</span>
				)}
			</div>
			<ol className="try-drop-list">
				{results.map((entry, index) => (
					<Row
						key={'error' in entry ? entry.text : entry.drop.text}
						entry={entry}
						rank={index + 1}
						tip={tip}
						onEquip={onEquip}
					/>
				))}
			</ol>
			<Tooltip controller={tip} delay={0}>
				<TooltipContent<Item>
					side="right"
					align="start"
					sideOffset={12}
					collisionPadding={8}
					className={state => `item-tip tip-${state.payload ? rarity(state.payload) : 'normal'}`}
				>
					{state => state.payload && <ItemTip item={state.payload} />}
				</TooltipContent>
			</Tooltip>
		</Panel>
	)
}

/** Paste copied items and see what each changes on the build, calculated by PoB in this browser. */
export function TryDrop({ build, apply }: DraftProps) {
	const { state } = useLocation()
	const [text, setText] = useState<string>(() => state?.text ?? '')
	const [choice, setChoice] = useState<string>(() => state?.slot ?? '')
	const trial = useCalculation(tryDrops, settings, build.xml)
	const texts = split(text)
	const plan = choose(texts, choice, build)
	const worn = activeItems(build)
	const replaced = 'error' in plan ? undefined : worn.get(plan.slot)
	const results = trial.data?.every(entry => 'error' in entry || entry.source === build.xml) ? trial.data : undefined
	const hint = useId()

	function start(nextText: string, nextChoice: string) {
		trial.reset()
		const nextTexts = split(nextText)
		const next = choose(nextTexts, nextChoice, build)
		if (!('error' in next)) trial.mutate({ build, texts: nextTexts, slot: next.slot })
	}

	const compareFromEditor = useEffectEvent(() => {
		if (text) start(text, choice)
	})
	useEffect(() => {
		compareFromEditor()
	}, [])

	function equip(result: Trial) {
		apply(
			result.candidate,
			`Equipped ${result.drop.name} in ${slotLabel(result.slot)} in your draft.`,
			result.weaponSet
		)
		setText('')
		setChoice('')
	}

	return (
		<Panel className="try-drop" aria-labelledby={`${hint}-title`}>
			<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
				<h2 id={`${hint}-title`}>Try loot on your character</h2>
				<Badge className="badge-gold">{describeBuild(build)}</Badge>
			</div>
			<p id={hint} className="muted text-muted">
				Hover an item in game or on the trade site, press Ctrl+C and paste it here. Paste more items after it to
				rank up to {MAX} for one slot. PoB calculates your build with and without each item in this browser.
				Your draft stays the same until you choose Equip.
			</p>
			<form
				className="try-drop-form"
				onSubmit={event => {
					event.preventDefault()
					start(text, choice)
				}}
			>
				<label>
					Copied items
					<Textarea
						value={text}
						rows={8}
						maxLength={20_000 * MAX}
						spellCheck={false}
						aria-describedby={hint}
						placeholder={'Item Class: Rings\nRarity: Rare\n...'}
						onChange={event => {
							setText(event.target.value)
							trial.reset()
						}}
						onPaste={event => {
							const pasted = event.clipboardData.getData('text').trim()
							if (!pasted) return
							// A paste over all the text starts again. A paste after other items adds one to the ranking.
							event.preventDefault()
							const { value, selectionStart, selectionEnd } = event.currentTarget
							const kept = value.slice(0, selectionStart).trim()
							const rest = value.slice(selectionEnd).trim()
							const next = [kept, pasted, rest].filter(Boolean).join('\n')
							const nextChoice = kept || rest ? choice : ''
							setText(next)
							setChoice(nextChoice)
							start(next, nextChoice)
						}}
					/>
				</label>
				{'error' in plan ? (
					plan.error && (
						<p role="alert" className="error text-[#ffb0a7]">
							{plan.error}
						</p>
					)
				) : (
					<Select
						className="try-drop-slot"
						label={choice ? 'Slot' : 'Slot · detected'}
						value={plan.slot}
						onChange={slot => {
							setChoice(slot)
							start(text, slot)
						}}
						options={plan.slots.map(slot => ({
							value: slot,
							label: `${slotLabel(slot)} · ${worn.get(slot)?.name || 'empty'}`
						}))}
					/>
				)}
				{texts.length > 1 && !('error' in plan) && (
					<p className="meta-strip text-[0.84rem] text-muted">
						{texts.length} items. Vaalglass tries each one in this slot.
					</p>
				)}
				<div className="actions">
					<Button type="submit" variant="primary" disabled={'error' in plan || trial.isPending}>
						Compare
					</Button>
					{trial.isPending && (
						<Button type="button" variant="outline" onClick={trial.reset}>
							Cancel
						</Button>
					)}
					{text && (
						<Button
							type="button"
							variant="quiet"
							onClick={() => {
								setText('')
								setChoice('')
								trial.reset()
							}}
						>
							Clear
						</Button>
					)}
				</div>
			</form>

			{!('error' in plan) && (
				<div className="try-drop-items">
					{texts.length === 1 && (
						<figure>
							<figcaption>Copied item</figcaption>
							<div className={`item-tip tip-${rarity(plan.drop)}`}>
								<ItemTip item={{ ...plan.drop, slot: plan.slot, itemId: '' }} />
							</div>
						</figure>
					)}
					{replaced && (
						<figure>
							<figcaption>Now in {slotLabel(plan.slot)}</figcaption>
							<div className={`item-tip tip-${rarity(replaced)}`}>
								<ItemTip item={replaced} />
							</div>
						</figure>
					)}
				</div>
			)}

			{trial.isPending && !('error' in plan) && (
				<p role="status">
					{texts.length === 1
						? `PoB is calculating your build with and without ${plan.drop.name}…`
						: `PoB is calculating your build with each of the ${texts.length} items…`}
				</p>
			)}
			{trial.error && (
				<p role="alert" className="error text-[#ffb0a7]">
					No result. {trial.error.message} Vaalglass gives no verdict without a PoB calculation.
				</p>
			)}
			{results?.length === 1 &&
				('error' in results[0] ? (
					<p role="alert" className="error text-[#ffb0a7]">
						No result. {results[0].error} Vaalglass gives no verdict without a PoB calculation.
					</p>
				) : (
					<Result trial={results[0]} onEquip={equip} />
				))}
			{results && results.length > 1 && <Ranking results={results} onEquip={equip} />}
		</Panel>
	)
}
