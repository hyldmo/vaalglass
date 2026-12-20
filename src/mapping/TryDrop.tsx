import { useEffect, useEffectEvent, useId, useState } from 'react'
import { useLocation } from 'react-router'
import type { NormalizedBuild } from '../../workers/src/build'
import { ItemTip, rarity } from '../build/ItemTip'
import { useCalculation } from '../combat/local'
import { DiffTable, describeBuild, format, Notes, statLabel } from '../combat/shared'
import { activeItems, fits, readDrop, slotLabel, type Trial, tryDrop } from './loot'
import type { DraftProps } from './Mapping'
import './try-drop.css'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Panel } from '../ui/panel'
import { Select } from '../ui/select'
import { Textarea } from '../ui/textarea'

const settings = {}
const names = (stats: string[]) => stats.map(statLabel).join(', ')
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
			`PoB gives the same result with ${slotLabel(trial.slot)} empty. It may not know this base or its modifiers yet.`
	}
}

function choose(text: string, choice: string, build: NormalizedBuild) {
	const drop = readDrop(text)
	if ('error' in drop) return drop
	const { slots, slot } = fits(drop, build)
	return { drop, slots, slot: slots.includes(choice) ? choice : slot }
}

function Result({ trial, onEquip }: { trial: Trial; onEquip: (trial: Trial) => void }) {
	const id = useId()
	const verdict = VERDICTS[trial.verdict]
	return (
		<Panel className="try-drop-result" aria-labelledby={id}>
			<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
				<h3 id={id}>
					<span
						className={`badge inline-flex items-center gap-1.5 whitespace-nowrap border border-outline border-solid bg-[#19130f] px-[9px] py-[3px] text-[0.78rem] text-muted leading-[1.3] [&.badge-gold]:border-gold-dim [&.badge-gold]:bg-[#21160d] [&.badge-gold]:text-gold-hi [&.badge-neg]:border-[#7d3127] [&.badge-neg]:bg-[#24100d] [&.badge-neg]:text-[#ffb0a7] [&.badge-pos]:border-[#3f5e39] [&.badge-pos]:bg-[#121c11] [&.badge-pos]:text-[#b7dfa3] ${verdict.tone}`}
					>
						{verdict.title}
						{trial.unsupported.length ? ' · partial calculation' : ''}
					</span>
				</h3>
				<span className="meta-strip text-[0.84rem] text-muted">
					{trial.drop.name} in {slotLabel(trial.slot)} · PoB2 {trial.version.revision} · {trial.skill} · set{' '}
					{trial.weaponSet}
				</span>
			</div>
			<p>{verdict.detail(trial)}</p>
			{trial.blockers.length > 0 && (
				<ul className="delta-neg list-disc pl-5 text-[#ff9f96]">
					{trial.blockers.map(line => (
						<li key={line}>{line}</li>
					))}
				</ul>
			)}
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
			<Notes title="Assumptions" items={trial.assumptions} />
			<div className="actions">
				<Button type="button" variant="outline" onClick={() => onEquip(trial)}>
					Equip in draft
				</Button>
				<span className="meta-strip text-[0.84rem] text-muted">
					Keeps your pinned baseline and other edits. You can undo it.
				</span>
			</div>
		</Panel>
	)
}

/** Paste a copied item and see what it changes on the build, calculated by PoB in this browser. */
export function TryDrop({ build, apply }: DraftProps) {
	const { state } = useLocation()
	const [text, setText] = useState<string>(() => state?.text ?? '')
	const [choice, setChoice] = useState<string>(() => state?.slot ?? '')
	const trial = useCalculation(tryDrop, settings, build.xml)
	const plan = choose(text, choice, build)
	const worn = activeItems(build)
	const replaced = 'error' in plan ? undefined : worn.get(plan.slot)
	const hint = useId()

	function start(nextText: string, nextChoice: string) {
		trial.reset()
		const next = choose(nextText, nextChoice, build)
		if (!('error' in next)) trial.mutate({ build, text: nextText, slot: next.slot })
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
				Hover an item in game or on the trade site, press Ctrl+C and paste it here. PoB calculates your build
				with and without it in this browser. Your draft stays the same until you choose Equip.
			</p>
			<form
				className="try-drop-form"
				onSubmit={event => {
					event.preventDefault()
					start(text, choice)
				}}
			>
				<label>
					Copied item
					<Textarea
						value={text}
						rows={8}
						maxLength={20_000}
						spellCheck={false}
						aria-describedby={hint}
						placeholder={'Item Class: Rings\nRarity: Rare\n...'}
						onChange={event => {
							setText(event.target.value)
							trial.reset()
						}}
						onPaste={event => {
							const pasted = event.clipboardData.getData('text')
							if (!pasted.trim()) return
							// One paste replaces the last item and starts the comparison.
							event.preventDefault()
							setText(pasted)
							setChoice('')
							start(pasted, '')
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
					<figure>
						<figcaption>Copied item</figcaption>
						<div className={`item-tip tip-${rarity(plan.drop)}`}>
							<ItemTip item={{ ...plan.drop, slot: plan.slot, itemId: '' }} />
						</div>
					</figure>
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
				<p role="status">PoB is calculating your build with and without {plan.drop.name}…</p>
			)}
			{trial.error && (
				<p role="alert" className="error text-[#ffb0a7]">
					No result. {trial.error.message} Vaalglass gives no verdict without a PoB calculation.
				</p>
			)}
			{trial.data?.source === build.xml && <Result trial={trial.data} onEquip={equip} />}
		</Panel>
	)
}
