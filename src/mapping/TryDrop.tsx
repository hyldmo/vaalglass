import { Undo2 } from 'lucide-react'
import { useEffect, useEffectEvent, useId, useState } from 'react'
import { useLocation } from 'react-router'
import type { NormalizedBuild } from '../../workers/src/build'
import { ItemTip, rarity } from '../build/ItemTip'
import { useCalculation } from '../combat/local'
import { DiffTable, describeBuild, format, Notes, statLabel } from '../combat/shared'
import { useBuild } from '../lib/build'
import { activeItems, fits, readDrop, slotLabel, type Trial, tryDrop } from './loot'
import './try-drop.css'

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

function Result({ trial, onEquip }: { trial: Trial; onEquip?: (trial: Trial) => void }) {
	const id = useId()
	const verdict = VERDICTS[trial.verdict]
	return (
		<section className="panel try-drop-result" aria-labelledby={id}>
			<div className="table-head">
				<h3 id={id}>
					<span className={`badge ${verdict.tone}`}>
						{verdict.title}
						{trial.unsupported.length ? ' · partial calculation' : ''}
					</span>
				</h3>
				<span className="meta-strip">
					{trial.drop.name} in {slotLabel(trial.slot)} · PoB2 {trial.version.revision} · {trial.skill} · set{' '}
					{trial.weaponSet}
				</span>
			</div>
			<p>{verdict.detail(trial)}</p>
			{trial.blockers.length > 0 && (
				<ul className="delta-neg list-disc pl-5">
					{trial.blockers.map(line => (
						<li key={line}>{line}</li>
					))}
				</ul>
			)}
			{trial.freed.length > 0 && (
				<p className="meta-strip">
					This weapon also removes {trial.freed[0].name} from {slotLabel(trial.freed[0].slot)}.
				</p>
			)}
			{trial.unsupported.length > 0 && (
				<div>
					<p className="delta-neg">
						PoB does not model {trial.unsupported.length === 1 ? 'this line' : 'these lines'} on the item.
						The numbers leave {trial.unsupported.length === 1 ? 'it' : 'them'} out.
					</p>
					<ul className="muted list-disc pl-5 text-sm">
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
				{onEquip ? (
					<>
						<button type="button" className="outline-button" onClick={() => onEquip(trial)}>
							Equip in draft
						</button>
						<span className="meta-strip">Keeps your pinned baseline and other edits. You can undo it.</span>
					</>
				) : (
					<span className="meta-strip">Open this build as your draft to equip the item.</span>
				)}
			</div>
		</section>
	)
}

/** Paste a copied item and see what it changes on the build, calculated by PoB in this browser. */
export function TryDrop({ build }: { build: NormalizedBuild }) {
	const { build: draft, setBuild, dirty } = useBuild()
	const { state } = useLocation()
	const [text, setText] = useState<string>(() => state?.text ?? '')
	const [choice, setChoice] = useState<string>(() => state?.slot ?? '')
	const [undo, setUndo] = useState<{ previous: NormalizedBuild; dirty: boolean; xml: string; note: string }>()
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
		if (!draft) return
		setUndo({
			previous: draft,
			dirty,
			xml: result.candidate.xml,
			note: `${result.drop.name} is in ${slotLabel(result.slot)} in your draft.`
		})
		setBuild(result.candidate, true)
		setText('')
		setChoice('')
	}

	return (
		<section className="panel try-drop" aria-labelledby={`${hint}-title`}>
			<div className="table-head">
				<h2 id={`${hint}-title`}>Try loot on your character</h2>
				<span className="badge badge-gold">{describeBuild(build)}</span>
			</div>
			<p id={hint} className="muted">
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
					<textarea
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
						<p role="alert" className="error">
							{plan.error}
						</p>
					)
				) : (
					<label className="try-drop-slot">
						{choice ? 'Slot' : 'Slot · detected'}
						<select
							value={plan.slot}
							onChange={event => {
								setChoice(event.target.value)
								start(text, event.target.value)
							}}
						>
							{plan.slots.map(slot => (
								<option key={slot} value={slot}>
									{slotLabel(slot)} · {worn.get(slot)?.name || 'empty'}
								</option>
							))}
						</select>
					</label>
				)}
				<div className="actions">
					<button type="submit" className="primary-button" disabled={'error' in plan || trial.isPending}>
						Compare
					</button>
					{trial.isPending && (
						<button type="button" className="outline-button" onClick={trial.reset}>
							Cancel
						</button>
					)}
					{text && (
						<button
							type="button"
							className="quiet-button"
							onClick={() => {
								setText('')
								setChoice('')
								trial.reset()
							}}
						>
							Clear
						</button>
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
				<p role="alert" className="error">
					No result. {trial.error.message} Vaalglass gives no verdict without a PoB calculation.
				</p>
			)}
			{undo && draft?.xml === undo.xml && (
				<p role="status" className="try-drop-undo">
					{undo.note}
					<button
						type="button"
						className="quiet-button"
						onClick={() => {
							setBuild(undo.previous, undo.dirty)
							setUndo(undefined)
						}}
					>
						<Undo2 size={15} aria-hidden="true" /> Undo
					</button>
				</p>
			)}
			{trial.data && <Result trial={trial.data} onEquip={draft?.xml === trial.data.source ? equip : undefined} />}
		</section>
	)
}
