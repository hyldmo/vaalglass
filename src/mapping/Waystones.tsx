import { Gem, X } from 'lucide-react'
import { useState } from 'react'
import type { mappingPlan } from '../../workers/src/companion/mapping'
import { readWaystone } from '../../workers/src/companion/waystones'
import { format } from '../combat/shared'
import { Button } from '../ui/button'
import { Panel } from '../ui/panel'
import { Textarea } from '../ui/textarea'

const example = `Item Class: Waystones
Rarity: Rare
Example • Ember Road
Waystone (Tier 3)
--------
Monster Level: 67
Revives Available: 2
Item Rarity: +18%
Waystone Drop Chance: +48%
--------
Item Level: 68
--------
Monsters deal 15% of Damage as Extra Fire
-4% maximum Player Resistances
Area has patches of Ignited Ground`

type Stone = NonNullable<ReturnType<typeof readWaystone>>
function headline(stone: Stone) {
	if (stone.unidentified) return 'Unidentified'
	if (stone.incomplete) return 'Missing modifiers'
	if (stone.stacked) return 'Stacked threats'
	if (stone.warnings[0]?.high) return stone.warnings[0].tag
	if (stone.unknown.length) return 'Review unknowns'
	return stone.warnings[0]?.tag ?? 'No flags found'
}

export function Waystones({ plan }: { plan: ReturnType<typeof mappingPlan> }) {
	const [input, setInput] = useState('')
	const [copies, setCopies] = useState<string[]>([])
	const [selected, select] = useState('')
	const stones = copies.map(copy => ({ copy, stone: readWaystone(copy, plan)! }))
	const current = stones.find(entry => entry.copy === selected) ?? stones[0]
	const split = (value: string) =>
		value
			.trim()
			.replaceAll('\r', '')
			.split(/\n(?=Item Class: )/i)
			.map(part => part.trim())
	function check(value: string) {
		const blocks = split(value)
		if (!blocks.every(block => readWaystone(block))) return setInput(value)
		setCopies(previous => [...new Set([...blocks, ...previous])])
		select(blocks[0])
		setInput('')
	}
	return (
		<Panel>
			<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
				<h2>
					<Gem size={20} aria-hidden="true" />
					Waystones
				</h2>
				{copies.length ? (
					<Button
						variant="quiet"
						className="compact-button min-h-8! px-[11px]! py-1! text-[0.86rem]!"
						type="button"
						onClick={() => {
							setCopies([])
							select('')
							setInput('')
						}}
					>
						Clear all
					</Button>
				) : (
					<Button
						variant="quiet"
						className="compact-button min-h-8! px-[11px]! py-1! text-[0.86rem]!"
						type="button"
						onClick={() => check(example)}
					>
						Try an example
					</Button>
				)}
			</div>
			<label>
				{copies.length
					? 'Paste another Waystone to compare'
					: 'Hover a Waystone in game, press Ctrl+C and paste here'}
				<Textarea
					rows={copies.length ? 2 : 4}
					value={input}
					spellCheck={false}
					placeholder="Paste English item text…"
					onChange={event => setInput(event.target.value)}
					onPaste={event => {
						event.preventDefault()
						check(event.clipboardData.getData('text'))
					}}
				/>
			</label>
			{input.trim() &&
				(split(input).every(block => readWaystone(block)) ? (
					<Button variant="outline" type="button" onClick={() => check(input)}>
						Check Waystone
					</Button>
				) : (
					<p className="error text-[#ffb0a7]" role="alert">
						Copy the full English Waystone, including its item level and modifiers.
					</p>
				))}
			{!current ? (
				<p className="meta-strip text-[0.84rem] text-muted">
					Compare threats, revives and rewards. Copies stay in this tab. Add your resistances for hit
					estimates.
				</p>
			) : (
				<>
					{stones.length > 1 && (
						<div className="map-picks">
							{stones.map(({ copy, stone }) => (
								<div className="map-pick" key={copy}>
									<button
										type="button"
										className={
											copy === current.copy
												? 'result-row result-row-active flex items-baseline justify-between gap-3 border border-transparent border-solid bg-transparent px-[10px] py-[7px] text-left text-ink no-underline [transition:background_140ms,border-color_140ms] hover:border-outline hover:bg-[#1a130e] hover:no-underline [&.result-row-active]:border-gold-dim [&.result-row-active]:bg-[#23170f] [&.result-row-active]:text-gold-hi'
												: 'result-row flex items-baseline justify-between gap-3 border border-transparent border-solid bg-transparent px-[10px] py-[7px] text-left text-ink no-underline [transition:background_140ms,border-color_140ms] hover:border-outline hover:bg-[#1a130e] hover:no-underline [&.result-row-active]:border-gold-dim [&.result-row-active]:bg-[#23170f] [&.result-row-active]:text-gold-hi'
										}
										aria-pressed={copy === current.copy}
										onClick={() => select(copy)}
									>
										<span className="map-pick-name">
											<strong>
												T{stone.tier} · {stone.name}
											</strong>
											<span className="meta-strip text-[0.84rem] text-muted">
												{stone.revives ?? '—'} revives ·{' '}
												{stone.drops === undefined ? '—' : `+${stone.drops}%`} drops
											</span>
										</span>
										<span
											className={
												stone.stacked || stone.warnings[0]?.high
													? 'delta-neg text-[#ff9f96]'
													: ''
											}
										>
											{headline(stone)}
										</span>
									</button>
									<Button
										type="button"
										variant="quiet"
										aria-label={`Remove ${stone.name}`}
										onClick={() => setCopies(copies.filter(value => value !== copy))}
									>
										<X size={16} aria-hidden="true" />
									</Button>
								</div>
							))}
						</div>
					)}
					<Report stone={current.stone} />
				</>
			)}
		</Panel>
	)
}

function Report({ stone }: { stone: Stone }) {
	const { tier, name, level, revives, corrupted, drops, rarity, pack, warnings, hits, unknown } = stone
	return (
		<div className="map-stack" aria-live="polite">
			<div>
				<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
					<h3>
						Tier {tier} · {name}
					</h3>
					{revives !== undefined && (
						<span
							className={
								revives
									? 'badge inline-flex items-center gap-1.5 whitespace-nowrap border border-outline border-solid bg-[#19130f] px-[9px] py-[3px] text-[0.78rem] text-muted leading-[1.3] [&.badge-gold]:border-gold-dim [&.badge-gold]:bg-[#21160d] [&.badge-gold]:text-gold-hi [&.badge-neg]:border-[#7d3127] [&.badge-neg]:bg-[#24100d] [&.badge-neg]:text-[#ffb0a7] [&.badge-pos]:border-[#3f5e39] [&.badge-pos]:bg-[#121c11] [&.badge-pos]:text-[#b7dfa3]'
									: 'badge badge-neg inline-flex items-center gap-1.5 whitespace-nowrap border border-outline border-solid bg-[#19130f] px-[9px] py-[3px] text-[0.78rem] text-muted leading-[1.3] [&.badge-gold]:border-gold-dim [&.badge-gold]:bg-[#21160d] [&.badge-gold]:text-gold-hi [&.badge-neg]:border-[#7d3127] [&.badge-neg]:bg-[#24100d] [&.badge-neg]:text-[#ffb0a7] [&.badge-pos]:border-[#3f5e39] [&.badge-pos]:bg-[#121c11] [&.badge-pos]:text-[#b7dfa3]'
							}
						>
							{revives} {revives === 1 ? 'revive' : 'revives'}
						</span>
					)}
				</div>
				<p className="meta-strip text-[0.84rem] text-muted">
					{[
						level && `Level ${level}`,
						drops !== undefined && `+${drops}% Waystone drops`,
						pack !== undefined && `+${pack}% pack size`,
						rarity !== undefined && `+${rarity}% item rarity`,
						corrupted && 'Corrupted'
					]
						.filter(Boolean)
						.join(' · ')}
				</p>
			</div>
			{(stone.unidentified || stone.incomplete) && (
				<p className="error text-[#ffb0a7]">{headline(stone)}. The full risk is unknown.</p>
			)}
			{stone.stacked && (
				<p className="map-callout error text-[#ffb0a7]">
					Several threats stack here. Consider a different stone while building up defences.
				</p>
			)}
			{hits.length > 0 && (
				<div className="num tabular-nums">
					<h3>Incoming hit damage</h3>
					{hits.map(row => (
						<p
							key={row.type}
							className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]"
						>
							<span>
								{row.type} · {format(row.before)}% → {format(row.after)}%
							</span>
							<strong className="delta-neg text-[#ff9f96]">+{format(row.more)}% taken</strong>
						</p>
					))}
					<p className="meta-strip text-[0.84rem] text-muted">
						Resistance effects on each damage type alone. Excludes curses and extra damage.
						{hits.some(row => row.assumed) && ' Uses estimated caps.'}
					</p>
				</div>
			)}
			{warnings.map(row => (
				<div key={row.tag} className="map-mod">
					<strong className={row.high ? 'delta-neg text-[#ff9f96]' : ''}>{row.tag}</strong>
					<p className="text-sm">{row.lines.join(' · ')}</p>
					<p className="meta-strip text-[0.84rem] text-muted">{row.note}</p>
				</div>
			))}
			{unknown.length > 0 && (
				<div>
					<h3>Unassessed modifiers</h3>
					<p className="text-sm">{unknown.join(' · ')}</p>
				</div>
			)}
			<p className="meta-strip text-[0.84rem] text-muted">
				Checks printed modifiers only. Atlas effects and boss mechanics can change the risk.
			</p>
		</div>
	)
}
