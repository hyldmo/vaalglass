import { ArrowDown, ArrowUp, ChevronDown, Pencil, Plus, Star, X } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { BuildEdit, NormalizedBuild, SkillGroup } from '../../workers/src/build'
import { SLOTS } from '../../workers/src/build/slots'
import { type Art, useArt } from '../lib/art'
import type { SkillStats } from './skillStats'
import './skills.css'

type GroupInput = Extract<BuildEdit, { op: 'group' }>['group'] & {}
type Row = { group: SkillGroup; index: number; stats?: Record<string, number> }

const DAMAGE_TYPES = ['Physical', 'Cold', 'Lightning', 'Fire', 'Chaos'] as const
const EMPTY_GROUP: SkillGroup = {
	label: '',
	slot: '',
	source: '',
	enabled: true,
	includeInFullDPS: false,
	weaponSets: [1, 2, 3],
	gems: []
}

const activeGem = (group: SkillGroup) => group.gems.find(gem => !gem.support)
const groupName = (group: SkillGroup) => activeGem(group)?.name || group.label || group.slot || 'Empty group'
// PoB's headline figure. CombinedDPS adds damage over time to hit DPS.
const dps = (stats?: Record<string, number>) => stats && (stats.CombinedDPS ?? stats.TotalDPS)
// shortcut: PoB writes per-type hit averages to the top level only for non-attack skills; upgrade when the engine returns skill flags.
const isSpell = (stats: Record<string, number>) => 'PhysicalHitAverage' in stats
const compact = (value: number) =>
	value >= 1e6
		? `${(value / 1e6).toFixed(1)}M`
		: value >= 100
			? `${(value / 1e3).toFixed(1)}k`
			: `${Math.round(value)}`
const trim = (value: number, digits: number) => String(Number(value.toFixed(digits)))
const granted = (source: string) =>
	source.startsWith('Tree:')
		? 'Passive'
		: source.startsWith('Item:')
			? source.split(':').slice(2).join(':') || 'Item'
			: source

export function SkillsTab({
	build,
	apply,
	skillStats
}: {
	build: NormalizedBuild
	apply: (...edits: BuildEdit[]) => void
	skillStats: SkillStats
}) {
	const set = build.skillSets.find(entry => entry.id === build.active.skills)
	const setId = set?.id ?? '1'
	const main = build.mainSkill?.index
	const [expanded, setExpanded] = useState<number>()
	const [editing, setEditing] = useState<number | 'new'>()
	const art = useArt()
	const gemArt = (group: SkillGroup) => art.named(activeGem(group)?.name ?? '')
	const rows: Row[] = (set?.groups ?? []).map((group, at) => ({
		group,
		index: at + 1,
		stats: skillStats.bySkill.get(at + 1) ?? (at + 1 === main ? build.stats : undefined)
	}))
	const calculable = (row: Row) => row.group.enabled && row.group.gems.some(gem => !gem.support && gem.enabled)
	// A skill without a result yet stays with the damaging skills, so it shows "—" until its DPS is known.
	const damaging = rows
		.filter(row => calculable(row) && (dps(row.stats) ?? 1) > 0)
		.sort((a, b) => (dps(b.stats) ?? -1) - (dps(a.stats) ?? -1))
	const others = rows.filter(row => !damaging.includes(row))
	const top = Math.max(0, ...damaging.map(row => dps(row.stats) ?? 0))
	const editGroup = typeof editing === 'number' ? set?.groups[editing - 1] : editing && EMPTY_GROUP
	const star = (row: Row) => (
		<button
			type="button"
			className="sk-star"
			aria-pressed={row.index === main}
			aria-label={row.index === main ? 'Main skill' : `Set ${groupName(row.group)} as main skill`}
			title={row.index === main ? 'Main skill' : 'Set as main skill'}
			onClick={() => row.index !== main && apply({ op: 'mainSkill', index: row.index })}
		>
			<Star size={15} aria-hidden="true" fill={row.index === main ? 'currentColor' : 'none'} />
		</button>
	)

	return (
		<div className="sk-tab">
			<section>
				<div className="sk-heading">
					<h3>Main skills</h3>
					{skillStats.pending ? (
						<span className="sk-status" role="status">
							Calculating
						</span>
					) : (
						skillStats.error && (
							<span className="sk-status" title={skillStats.error.message}>
								Saved stats
							</span>
						)
					)}
				</div>
				<ul className="sk-list">
					{damaging.map(row => {
						const open = expanded === row.index
						const value = dps(row.stats)
						return (
							<li key={row.index} className={row.index === main ? 'sk-row is-main' : 'sk-row'}>
								<div className="sk-head">
									{star(row)}
									<button
										type="button"
										className="sk-toggle"
										aria-expanded={open}
										onClick={() => setExpanded(open ? undefined : row.index)}
									>
										<GemArt art={gemArt(row.group)} />
										<span className="sk-title">
											<span className="sk-name">{groupName(row.group)}</span>
											{row.stats && <Summary stats={row.stats} />}
											{row.stats?.AreaOfEffectRadiusMetres ? (
												<span className="sk-sub">
													{trim(row.stats.AreaOfEffectRadiusMetres, 1)}m radius
												</span>
											) : null}
											{row.group.source && (
												<span className="sk-sub">{granted(row.group.source)}</span>
											)}
										</span>
										<span className="sk-dps">
											<span
												className={
													value === undefined ? 'sk-dps-value is-empty' : 'sk-dps-value'
												}
											>
												{value === undefined ? '—' : compact(value)}
											</span>
											<span className="sk-bar" aria-hidden="true">
												<span style={{ width: `${top && value ? (value / top) * 100 : 0}%` }} />
											</span>
										</span>
										<ChevronDown size={16} aria-hidden="true" className="sk-chevron" />
									</button>
								</div>
								{open && (
									<div className="sk-detail">
										<Details group={row.group} stats={row.stats} />
										<Supports group={row.group} />
										<div className="actions">
											<button
												type="button"
												className="outline-button"
												onClick={() => setEditing(row.index)}
											>
												<Pencil size={14} aria-hidden="true" /> Edit
											</button>
										</div>
									</div>
								)}
							</li>
						)
					})}
				</ul>
			</section>

			{others.length > 0 && (
				<section>
					<div className="sk-heading">
						<h3>Other skills</h3>
					</div>
					<ul className="sk-list">
						{others.map(row => (
							<li
								key={row.index}
								className={[
									'sk-row sk-compact',
									row.index === main && 'is-main',
									!row.group.enabled && 'is-off'
								]
									.filter(Boolean)
									.join(' ')}
							>
								{star(row)}
								<GemArt art={gemArt(row.group)} />
								<span className="sk-title">
									<span className="sk-name">
										{groupName(row.group)}
										{activeGem(row.group) && (
											<span className="sk-level">{activeGem(row.group)?.level}</span>
										)}
									</span>
									{(row.group.source || !row.group.enabled) && (
										<span className="sk-sub">
											{[
												row.group.source && granted(row.group.source),
												!row.group.enabled && 'Disabled'
											]
												.filter(Boolean)
												.join(' · ')}
										</span>
									)}
									<Supports group={row.group} />
								</span>
								<button
									type="button"
									className="quiet-button sk-edit"
									aria-label={`Edit ${groupName(row.group)}`}
									onClick={() => setEditing(row.index)}
								>
									<Pencil size={14} aria-hidden="true" />
								</button>
							</li>
						))}
					</ul>
				</section>
			)}

			<div className="actions">
				<button type="button" className="outline-button" onClick={() => setEditing('new')}>
					<Plus size={15} aria-hidden="true" /> Add skill group
				</button>
			</div>

			{editing !== undefined && editGroup && (
				<Drawer
					title={editing === 'new' ? 'New skill group' : groupName(editGroup)}
					onClose={() => setEditing(undefined)}
				>
					<GroupForm
						key={`${setId}-${editing}`}
						group={editGroup}
						onSave={group => {
							apply(
								editing === 'new'
									? { op: 'group', set: setId, group }
									: { op: 'group', set: setId, index: editing, group }
							)
							setEditing(undefined)
						}}
						onRemove={() => {
							if (editing !== 'new') apply({ op: 'group', set: setId, index: editing, group: null })
							setEditing(undefined)
							setExpanded(undefined)
						}}
						removeLabel={editing === 'new' ? 'Cancel' : 'Remove group'}
					/>
				</Drawer>
			)}
		</div>
	)
}

function GemArt({ art }: { art?: Art }) {
	return <span className="sk-art">{art && <img src={art.url} alt="" loading="lazy" />}</span>
}

function Summary({ stats }: { stats: Record<string, number> }) {
	const rate = stats.Speed > 0 ? trim(stats.Speed, 1) : undefined
	const parts = isSpell(stats)
		? [rate && `${rate} casts/s`]
		: [rate && `${rate}/s`, stats.HitChance !== undefined && `${Math.round(stats.HitChance)}% hit`]
	const text = parts.filter(Boolean).join(' · ')
	return text ? <span className="sk-line">{text}</span> : null
}

function Details({ group, stats }: { group: SkillGroup; stats?: Record<string, number> }) {
	const gem = activeGem(group)
	const types = stats ? DAMAGE_TYPES.filter(type => stats[`${type}StoredCombinedAvg`] > 0) : []
	const rows: [string, string][] = [
		...(gem ? [['Gem level', String(gem.level)] as [string, string]] : []),
		...(stats
			? ([
					stats.Speed > 0 && [isSpell(stats) ? 'Cast rate' : 'Attack rate', `${stats.Speed.toFixed(2)}/s`],
					stats.CritChance !== undefined && ['Crit chance', `${trim(stats.CritChance, 1)}%`],
					stats.CritMultiplier !== undefined && [
						'Crit multiplier',
						`${Math.round(stats.CritMultiplier * 100)}%`
					],
					stats.HitChance !== undefined && ['Hit chance', `${Math.round(stats.HitChance)}%`]
				].filter(Boolean) as [string, string][])
			: [])
	]
	return (
		<>
			{types.length > 0 && (
				<dl className="sk-stats">
					{types.map(type => (
						<div key={type}>
							<dt>{type} hit</dt>
							<dd>{compact(stats?.[`${type}StoredCombinedAvg`] ?? 0)}</dd>
						</div>
					))}
				</dl>
			)}
			<dl className="sk-stats">
				{rows.map(([label, value]) => (
					<div key={label}>
						<dt>{label}</dt>
						<dd>{value}</dd>
					</div>
				))}
			</dl>
		</>
	)
}

function Supports({ group }: { group: SkillGroup }) {
	const supports = group.gems.filter(gem => gem.support)
	if (!supports.length) return null
	return (
		<span className="sk-supports">
			{supports.map((gem, at) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: A group can hold the same support twice.
				<span key={at} className={gem.enabled ? 'sk-support' : 'sk-support is-off'}>
					{gem.name}
				</span>
			))}
		</span>
	)
}

function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
	const dialog = useRef<HTMLDialogElement>(null)
	useEffect(() => {
		if (dialog.current && !dialog.current.open) dialog.current.showModal()
	}, [])
	return (
		<dialog ref={dialog} className="sk-drawer" aria-label={title} onClose={onClose}>
			<div className="table-head">
				<h2>{title}</h2>
				<button
					type="button"
					className="quiet-button"
					aria-label="Close"
					onClick={() => dialog.current?.close()}
				>
					<X size={18} aria-hidden="true" />
				</button>
			</div>
			{children}
		</dialog>
	)
}

function GroupForm(props: {
	group: SkillGroup
	onSave: (group: GroupInput) => void
	onRemove: () => void
	removeLabel: string
}) {
	const { group } = props
	const [draft, setDraft] = useState<GroupInput>({
		label: group.label,
		slot: group.slot,
		enabled: group.enabled,
		includeInFullDPS: group.includeInFullDPS,
		weaponSets: group.weaponSets,
		gems: group.gems.map(({ name, level, quality, enabled }) => ({ name, level, quality, enabled }))
	})
	const update = (patch: Partial<GroupInput>) => setDraft(current => ({ ...current, ...patch }))
	const updateGem = (index: number, patch: Partial<GroupInput['gems'][number]>) =>
		update({ gems: draft.gems.map((gem, position) => (position === index ? { ...gem, ...patch } : gem)) })

	function moveGem(from: number, delta: -1 | 1) {
		const to = from + delta
		if (to < 0 || to >= draft.gems.length) return
		const next = [...draft.gems]
		const [moved] = next.splice(from, 1)
		next.splice(to, 0, moved)
		update({ gems: next })
	}

	return (
		<form
			className="sk-form"
			onSubmit={event => {
				event.preventDefault()
				props.onSave(draft)
			}}
		>
			<div className="sk-fields">
				<label>
					Label
					<input
						value={draft.label}
						maxLength={100}
						onChange={event => update({ label: event.target.value })}
					/>
				</label>
				<label>
					Slot
					<input
						value={draft.slot}
						list="skill-slots"
						maxLength={64}
						onChange={event => update({ slot: event.target.value })}
					/>
					<datalist id="skill-slots">
						{SLOTS.map(slot => (
							<option key={slot} value={slot} />
						))}
					</datalist>
				</label>
			</div>
			<div className="sk-checks">
				<label className="inline">
					<input
						type="checkbox"
						checked={draft.enabled}
						onChange={event => update({ enabled: event.target.checked })}
					/>
					Enabled
				</label>
				<label className="inline">
					<input
						type="checkbox"
						checked={draft.includeInFullDPS ?? false}
						onChange={event => update({ includeInFullDPS: event.target.checked })}
					/>
					Full DPS
				</label>
				{[1, 2, 3].map(set => (
					<label className="inline" key={set}>
						<input
							type="checkbox"
							checked={draft.weaponSets.includes(set)}
							onChange={event =>
								update({
									weaponSets: event.target.checked
										? [...draft.weaponSets, set].sort()
										: draft.weaponSets.filter(entry => entry !== set)
								})
							}
						/>
						Set {set}
					</label>
				))}
			</div>
			<table className="sk-gems">
				<thead>
					<tr>
						<th>Gem</th>
						<th>Lv</th>
						<th>Qual</th>
						<th>On</th>
						<th>
							<span className="sr-only">Order and remove</span>
						</th>
					</tr>
				</thead>
				<tbody>
					{draft.gems.map((gem, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: Gem rows have no ID and keep their position while edited.
						<tr key={index}>
							<td>
								<input
									aria-label={index === 0 ? 'Active skill' : `Support ${index}`}
									value={gem.name}
									placeholder={index === 0 ? 'Active skill' : 'Support gem'}
									required
									maxLength={100}
									onChange={event => updateGem(index, { name: event.target.value })}
								/>
							</td>
							<td>
								<input
									aria-label="Gem level"
									type="number"
									min={1}
									max={40}
									value={gem.level}
									onChange={event => updateGem(index, { level: Number(event.target.value) })}
								/>
							</td>
							<td>
								<input
									aria-label="Gem quality"
									type="number"
									min={0}
									max={40}
									value={gem.quality}
									onChange={event => updateGem(index, { quality: Number(event.target.value) })}
								/>
							</td>
							<td>
								<input
									aria-label="Gem enabled"
									type="checkbox"
									checked={gem.enabled}
									onChange={event => updateGem(index, { enabled: event.target.checked })}
								/>
							</td>
							<td>
								<span className="sk-gem-actions">
									<button
										type="button"
										className="quiet-button kv-remove"
										aria-label="Move up"
										disabled={index === 0}
										onClick={() => moveGem(index, -1)}
									>
										<ArrowUp size={14} aria-hidden="true" />
									</button>
									<button
										type="button"
										className="quiet-button kv-remove"
										aria-label="Move down"
										disabled={index === draft.gems.length - 1}
										onClick={() => moveGem(index, 1)}
									>
										<ArrowDown size={14} aria-hidden="true" />
									</button>
									<button
										type="button"
										className="quiet-button kv-remove"
										aria-label="Remove gem"
										onClick={() =>
											update({ gems: draft.gems.filter((_, position) => position !== index) })
										}
									>
										<X size={14} aria-hidden="true" />
									</button>
								</span>
							</td>
						</tr>
					))}
				</tbody>
			</table>
			<div className="actions">
				<button
					type="button"
					className="outline-button"
					disabled={draft.gems.length >= 20}
					onClick={() =>
						update({ gems: [...draft.gems, { name: '', level: 20, quality: 0, enabled: true }] })
					}
				>
					<Plus size={14} aria-hidden="true" /> {draft.gems.length === 0 ? 'Add active skill' : 'Add support'}
				</button>
			</div>
			<div className="actions sk-form-end">
				<button type="submit" className="primary-button">
					Save
				</button>
				<button type="button" className="quiet-button" onClick={props.onRemove}>
					{props.removeLabel}
				</button>
			</div>
		</form>
	)
}
