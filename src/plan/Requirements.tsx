import { useId, useState } from 'react'
import { editBuild, type NormalizedBuild } from '../../workers/src/build/model'
import type { Calculation } from '../../workers/src/engine'
import { useCalculation } from '../combat/local'
import { format, statLabel } from '../combat/shared'
import { useBuild } from '../lib/build'
import { setLabel, slotLabel } from '../mapping/loot'
import { statSources } from '../mapping/sources'
import { Button } from '../ui/button'
import { Panel } from '../ui/panel'
import { callout, Progress, settings } from './Progress'

type SetSources = NonNullable<Calculation['sources']>['sets'][number]
type Source = NonNullable<SetSources['attributes']>[number]['sources'][number]
type Requirement = NonNullable<SetSources['attributes']>[number]['requirements'][number]

const NAMES = { Str: 'Strength', Dex: 'Dexterity', Int: 'Intelligence' } as Record<string, string>
const signed = (value: number) => `${value > 0 ? '+' : ''}${format(value)}`
const card = 'grid content-start gap-1 border border-outline border-solid bg-field px-3 py-[10px]'

function sourceName(source: Source) {
	if (source.kind === 'base') return 'Class base'
	if (source.kind === 'passive') return source.name ?? `Passive ${source.node}`
	if (source.kind === 'travel') return `${source.name ?? `Node ${source.node}`}, attribute node`
	if (source.kind === 'item')
		return `${slotLabel(source.slot ?? '')}: ${source.name}${source.runes ? `, ${format(source.runes)} from runes` : ''}`
	return source.source
}

function requirementName(row: Requirement) {
	const from = row.kind === 'Item' ? `${row.name} in ${slotLabel(row.slot ?? '')}` : (row.name ?? 'Support gems')
	return row.multiplier === 1
		? `${from}: ${format(row.value)}`
		: `${from}: ${format(row.base)} × ${format(row.multiplier)} = ${format(row.value)}`
}

function Sources({ rows, unit = '' }: { rows: Source[]; unit?: string }) {
	if (!rows.length) return null
	return (
		<details>
			<summary className="text-[0.84rem]">Sources</summary>
			<ul className="mt-1 list-disc pl-5 text-[0.84rem] text-muted">
				{rows.map(row => (
					<li key={row.source}>
						{sourceName(row)}: {signed(row.value)}
						{unit}
					</li>
				))}
			</ul>
		</details>
	)
}

function WeaponSet({ set }: { set: SetSources }) {
	const id = useId()
	return (
		<section aria-labelledby={id} className="grid gap-2">
			<h3 id={id}>
				{setLabel(set.weaponSet)}
				{set.skill && <span className="text-muted"> · {set.skill}</span>}
			</h3>
			{set.error && <p className="error text-[#ffb0a7]">{set.error}</p>}
			{set.attributes && (
				<dl className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-1.5">
					{set.attributes.map(row => {
						const lacks = row.required - row.have
						return (
							<div key={row.attribute} className={card}>
								<dt className="muted text-muted text-xs">{NAMES[row.attribute]}</dt>
								<dd>
									<strong
										className={`num tabular-nums ${lacks > 0 ? 'delta-neg text-[#ff9f96]' : 'text-gold-hi'}`}
									>
										{format(row.have)}
									</strong>{' '}
									of {format(row.required)} required{lacks > 0 && `, lacks ${format(lacks)}`}
								</dd>
								{row.requirements
									.filter(requirement => requirement.binding)
									.map(requirement => (
										<dd key={requirementName(requirement)} className="text-[0.84rem] text-muted">
											Set by {requirementName(requirement)}
										</dd>
									))}
								{row.multiplier !== 1 && (
									<dd className="text-[0.84rem] text-muted">
										Your {NAMES[row.attribute]} is multiplied by {format(row.multiplier)}.
									</dd>
								)}
								<dd>
									<Sources rows={row.sources} />
								</dd>
							</div>
						)
					})}
				</dl>
			)}
			{set.resistances && (
				<dl className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-1.5">
					{set.resistances.map(row => (
						<div key={row.resistance} className={card}>
							<dt className="muted text-muted text-xs">{row.resistance} Resistance</dt>
							<dd>
								<strong
									className={`num tabular-nums ${(row.missing ?? 0) > 0 ? 'delta-neg text-[#ff9f96]' : 'text-gold-hi'}`}
								>
									{row.value === undefined ? '—' : `${format(row.value)}%`}
								</strong>
								{(row.missing ?? 0) > 0 && `, lacks ${format(row.missing)}%`}
							</dd>
							<dd>
								<Sources rows={row.sources} unit="%" />
							</dd>
						</div>
					))}
				</dl>
			)}
		</section>
	)
}

/** Attributes, their requirements and resistances on each weapon set, calculated when the player asks. */
export function Requirements({ onApply }: { onApply: (next: NormalizedBuild, note: string) => void }) {
	const { build } = useBuild()
	const check = useCalculation(statSources, settings)
	const [failed, setFailed] = useState('')
	const id = useId()
	const data = check.data
	const nodes = new Map(
		data?.sets.flatMap(set =>
			(set.attributes ?? []).flatMap(row =>
				row.sources.flatMap(source =>
					source.kind === 'travel' && source.node ? [[source.node, source.name]] : []
				)
			)
		)
	)

	function apply() {
		if (!(build && data?.suggestion)) return
		try {
			const count = data.suggestion.changes.length
			onApply(
				editBuild(build.xml, data.suggestion.edits),
				`Changed ${count} attribute ${count === 1 ? 'node' : 'nodes'} in your active build.`
			)
		} catch (error) {
			setFailed(error instanceof Error ? error.message : 'Vaalglass could not change the build.')
		}
	}

	return (
		<Panel aria-labelledby={id}>
			<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
				<h2 id={id}>Requirements</h2>
				<Button
					type="button"
					variant="outline"
					disabled={!build || check.isPending}
					onClick={() => {
						setFailed('')
						if (build) check.mutate({ build })
					}}
				>
					Check requirements
				</Button>
			</div>
			<p className="muted text-muted">
				Attributes, attribute requirements and resistances on each weapon set, with where they come from.
			</p>
			<Progress calculation={check} working="PoB is calculating each weapon set…" feature="Requirements" />
			{data && (
				<div className="grid gap-5">
					{data.sets.map(set => (
						<WeaponSet key={set.weaponSet} set={set} />
					))}
					{data.note && <p className="muted text-muted">{data.note}</p>}
					{data.suggestion && (
						<div className={`${callout} grid gap-2`}>
							<p>
								PoB meets the attribute requirements on the weapon sets below with these node changes:
							</p>
							<ul className="list-disc pl-5">
								{data.suggestion.changes.map(change => (
									<li key={change.node}>
										{nodes.get(change.node) ?? `Node ${change.node}`}: {change.from} to {change.to}
									</li>
								))}
							</ul>
							<ul className="list-disc pl-5 text-[0.84rem] text-muted">
								{data.suggestion.sets.map(set => (
									<li key={set.weaponSet}>
										{setLabel(set.weaponSet)}:{' '}
										{Object.keys(set.after)
											.filter(key => !key.startsWith('Req') && set.after[key] !== set.before[key])
											.map(
												key =>
													`${NAMES[key] ?? statLabel(key)} ${format(set.before[key])} → ${format(set.after[key])}`
											)
											.join(' · ') || 'no tracked change'}
									</li>
								))}
							</ul>
							<div className="actions">
								<Button type="button" variant="outline" onClick={apply}>
									Apply to active build
								</Button>
							</div>
							{failed && (
								<p role="alert" className="error text-[#ffb0a7]">
									{failed}
								</p>
							)}
						</div>
					)}
				</div>
			)}
		</Panel>
	)
}
