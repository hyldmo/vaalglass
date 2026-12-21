import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import type { NormalizedBuild } from '../../workers/src/build'
import { Autocomplete } from '../ui/autocomplete'
import { Button } from '../ui/button'
import { Checkbox } from '../ui/checkbox'
import { Input } from '../ui/input'
import { Select } from '../ui/select'

export type ConfigRow = { id: string; name: string; value: string }
export type Options = { skill: string; weaponSet: string; configuration: ConfigRow[]; clean: boolean }
export const defaultOptions: Options = { skill: '', weaponSet: '', configuration: [], clean: false }

export const COMMON_CONFIG_KEYS = [
	'enemyLevel',
	'enemyIsBoss',
	'conditionFullLife',
	'conditionLowLife',
	'conditionLeeching',
	'conditionOnConsecratedGround',
	'conditionEnemyIgnited',
	'conditionEnemyShocked',
	'conditionEnemyChilled',
	'conditionEnemyFrozen',
	'conditionEnemyBleeding',
	'conditionEnemyPoisoned',
	'usePowerCharges',
	'useFrenzyCharges',
	'useEnduranceCharges',
	'enemyFireResist',
	'enemyColdResist',
	'enemyLightningResist',
	'enemyChaosResist'
]

let nextRowId = 1
export const makeConfigRow = (name = '', value = ''): ConfigRow => ({
	id: `cfg-${nextRowId++}`,
	name,
	value
})

export function parseSettingValue(raw: string): string | number | boolean {
	const value = raw.trim()
	if (value === 'true' || value === 'false') return value === 'true'
	if (value !== '' && Number.isFinite(Number(value))) return Number(value)
	return value
}

export function rowsToSettings(rows: ConfigRow[]) {
	const settings: Record<string, string | number | boolean> = {}
	for (const row of rows) {
		const name = row.name.trim()
		if (!name) continue
		settings[name] = parseSettingValue(row.value)
	}
	return settings
}

export function parseLinesToRows(text: string): ConfigRow[] | null {
	const lines = text
		.split('\n')
		.map(line => line.trim())
		.filter(Boolean)
	if (!(lines.length && lines.every(line => line.includes('=')))) return null
	return lines.map(line => {
		const idx = line.indexOf('=')
		return makeConfigRow(line.slice(0, idx).trim(), line.slice(idx + 1).trim())
	})
}

export function engineInput(options: Options) {
	const configuration = rowsToSettings(options.configuration)
	return {
		skill: options.skill ? Number(options.skill) : undefined,
		weapon_set: options.weaponSet ? Number(options.weaponSet) : undefined,
		configuration: Object.keys(configuration).length ? configuration : undefined,
		clean: options.clean
	}
}

export const format = (value: number | null | undefined) =>
	value === null || value === undefined ? '—' : value.toLocaleString(undefined, { maximumFractionDigits: 2 })

export const statLabel = (stat: string) => stat.replace(/([a-z])([A-Z])/g, '$1 $2')

export const describeBuild = (build: NormalizedBuild) =>
	`Lv ${build.level} ${build.ascendancy || build.className || 'Unknown'}${build.mainSkill ? ` · ${build.mainSkill.name}` : ''}`

export function summarizeBuildChanges(baseline: NormalizedBuild, candidate: NormalizedBuild) {
	const items: string[] = []
	if (baseline.className !== candidate.className || baseline.ascendancy !== candidate.ascendancy) {
		items.push(`${baseline.ascendancy || baseline.className} → ${candidate.ascendancy || candidate.className}`)
	}
	if (baseline.level !== candidate.level) items.push(`Lv ${baseline.level} → ${candidate.level}`)

	const baseNodes = new Set(baseline.nodes)
	const candNodes = new Set(candidate.nodes)
	const added = candidate.nodes.filter(id => !baseNodes.has(id)).length
	const removed = baseline.nodes.filter(id => !candNodes.has(id)).length
	if (added || removed) {
		const parts = [added ? `+${added}` : '', removed ? `−${removed}` : ''].filter(Boolean).join(' / ')
		items.push(`${parts} ${added + removed === 1 ? 'passive' : 'passives'}`)
	}

	const baseItems = new Map(baseline.items.map(item => [item.slot, item.text]))
	const candItems = new Map(candidate.items.map(item => [item.slot, item.text]))
	const slots = new Set([...baseItems.keys(), ...candItems.keys()])
	const changedItems = [...slots].filter(slot => baseItems.get(slot) !== candItems.get(slot)).length
	if (changedItems) items.push(`${changedItems} ${changedItems === 1 ? 'item' : 'items'}`)

	const maxSkills = Math.max(baseline.skills.length, candidate.skills.length)
	let changedSkills = 0
	for (let i = 0; i < maxSkills; i++) {
		const a = baseline.skills[i]
		const b = candidate.skills[i]
		if (a?.name !== b?.name || a?.enabled !== b?.enabled || a?.supports.join('|') !== b?.supports.join('|')) {
			changedSkills++
		}
	}
	if (changedSkills) items.push(`${changedSkills} ${changedSkills === 1 ? 'skill' : 'skills'}`)

	const configKeys = new Set([...Object.keys(baseline.config), ...Object.keys(candidate.config)])
	const changedConfig = [...configKeys].filter(key => baseline.config[key] !== candidate.config[key]).length
	if (changedConfig) items.push(`${changedConfig} ${changedConfig === 1 ? 'config' : 'configs'}`)

	return items
}

export function ConfigOverrides({
	rows,
	onChange,
	build,
	label,
	emptyLabel = 'Add override'
}: {
	rows: ConfigRow[]
	onChange: (rows: ConfigRow[]) => void
	build?: NormalizedBuild | null
	label?: string
	emptyLabel?: string
}) {
	const suggestions = [...new Set([...Object.keys(build?.config ?? {}), ...COMMON_CONFIG_KEYS])]

	function update(id: string, patch: Partial<ConfigRow>) {
		onChange(rows.map(row => (row.id === id ? { ...row, ...patch } : row)))
	}

	function remove(id: string) {
		onChange(rows.filter(row => row.id !== id))
	}

	return (
		<div className="kv-editor grid content-start gap-2">
			{label && (
				<span className="kv-label text-gold uppercase tracking-[0.12em] [font:600_0.74rem_var(--font-display)]">
					{label}
				</span>
			)}
			{rows.length > 0 && (
				<div className="kv-rows grid gap-2">
					{rows.map(row => {
						const existing = build?.config[row.name.trim()]
						return (
							<div
								key={row.id}
								className="kv-row grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2"
							>
								<Autocomplete
									aria-label="Setting name"
									options={suggestions}
									value={row.name}
									placeholder="enemyLevel"
									spellCheck={false}
									onChange={name => update(row.id, { name })}
									onPaste={event => {
										const parsed = parseLinesToRows(event.clipboardData.getData('text'))
										if (!parsed) return
										event.preventDefault()
										const idx = rows.findIndex(entry => entry.id === row.id)
										const next = [...rows]
										next.splice(idx, 1, ...parsed)
										onChange(next)
									}}
								/>
								<Input
									aria-label="Setting value"
									value={row.value}
									placeholder={existing !== undefined ? String(existing) : '83 / true'}
									spellCheck={false}
									onChange={event => update(row.id, { value: event.target.value })}
								/>
								<Button
									type="button"
									variant="quiet"
									className="kv-remove min-h-9! min-w-9! p-[6px]!"
									aria-label={`Remove ${row.name || 'setting'}`}
									onClick={() => remove(row.id)}
								>
									<X size={15} aria-hidden="true" />
								</Button>
							</div>
						)
					})}
				</div>
			)}
			<div>
				<Button type="button" variant="quiet" onClick={() => onChange([...rows, makeConfigRow()])}>
					<Plus size={15} aria-hidden="true" /> {rows.length ? 'Add setting' : emptyLabel}
				</Button>
			</div>
		</div>
	)
}

export function CalculationOptions({
	build,
	options,
	onChange,
	showConfig = true
}: {
	build: NormalizedBuild | null
	options: Options
	onChange: (options: Options) => void
	showConfig?: boolean
}) {
	const activeCount = options.configuration.filter(row => row.name.trim()).length
	return (
		<div className="calc-options grid gap-[14px]">
			<div className="calc-bar grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] items-end gap-x-4 gap-y-3">
				<Select
					label="Skill"
					value={options.skill}
					onChange={skill => onChange({ ...options, skill })}
					options={[
						{ value: '', label: 'Main skill' },
						...(build?.skillSets
							.find(set => set.id === build.active.skills)
							?.groups.map((skill, index) => ({
								value: String(index + 1),
								label: `${index + 1}. ${skill.label || skill.gems.find(g => !g.support)?.name || 'Empty group'}`
							})) ?? [])
					]}
				/>
				<Select
					label="Weapon set"
					value={options.weaponSet}
					onChange={weaponSet => onChange({ ...options, weaponSet })}
					options={[
						{ value: '', label: 'Active set' },
						{ value: '1', label: 'Set 1' },
						{ value: '2', label: 'Set 2' },
						{ value: '3', label: 'Set 3' }
					]}
				/>
				<label className="calc-check flex min-h-10 cursor-pointer items-center gap-[10px] text-ink">
					<Checkbox checked={options.clean} onChange={clean => onChange({ ...options, clean })} />
					<span>Clean upstream PoB2</span>
				</label>
			</div>
			{showConfig && (
				<details open={activeCount > 0 || undefined}>
					<summary>Config overrides{activeCount > 0 ? ` (${activeCount})` : ''}</summary>
					<div className="mt-3">
						<ConfigOverrides
							rows={options.configuration}
							build={build}
							onChange={configuration => onChange({ ...options, configuration })}
						/>
					</div>
				</details>
			)}
		</div>
	)
}

export function Version({
	version
}: {
	version: { upstream: string; game: string; revision: string; fixes: string[] }
}) {
	return (
		<p className="meta-strip text-[0.84rem] text-muted">
			PoB2 {version.upstream.slice(0, 10)} · PoE2 {version.game} · Vaalglass {version.revision}
			{version.fixes.length ? ` · ${version.fixes.length} fixes` : ' · upstream'}
		</p>
	)
}

export function Notes({ title, items }: { title: string; items: string[] }) {
	if (!items.length) return null
	return (
		<details>
			<summary>
				{title} ({items.length})
			</summary>
			<ul className="muted mt-2 list-disc pl-5 text-muted text-sm">
				{items.map(item => (
					<li key={item}>{item}</li>
				))}
			</ul>
		</details>
	)
}

export function DiffTable({
	caption,
	baselineLabel = 'Baseline',
	candidateLabel = 'Candidate',
	rows
}: {
	caption?: string
	baselineLabel?: string
	candidateLabel?: string
	rows: {
		stat: string
		baseline: number | null
		candidate: number | null
		difference: number | null
		percent: number | null
		/** Which way is a gain. Rows without it count a rise as a gain. */
		better?: 'higher' | 'lower'
	}[]
}) {
	const changed = rows.filter(row => row.difference !== null && row.difference !== 0)
	const [onlyChanged, setOnlyChanged] = useState(true)
	const visible = onlyChanged && changed.length > 0 ? changed : rows

	return (
		<div className="grid min-w-0 gap-3">
			{(caption || (changed.length > 0 && changed.length < rows.length)) && (
				<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
					{caption && <h3>{caption}</h3>}
					{changed.length > 0 && changed.length < rows.length && (
						<div className="pill-group flex flex-wrap gap-1.5" role="group" aria-label="Filter stats">
							<button
								type="button"
								className={
									onlyChanged
										? 'pill pill-active border border-outline border-solid bg-field px-[11px] py-[5px] text-[0.82rem] text-muted [transition:border-color_140ms,color_140ms,background_140ms] hover:border-gold-dim hover:text-ink [&.pill-active]:border-gold [&.pill-active]:bg-[#26180f] [&.pill-active]:text-gold-hi'
										: 'pill border border-outline border-solid bg-field px-[11px] py-[5px] text-[0.82rem] text-muted [transition:border-color_140ms,color_140ms,background_140ms] hover:border-gold-dim hover:text-ink [&.pill-active]:border-gold [&.pill-active]:bg-[#26180f] [&.pill-active]:text-gold-hi'
								}
								aria-pressed={onlyChanged}
								onClick={() => setOnlyChanged(true)}
							>
								Changed ({changed.length})
							</button>
							<button
								type="button"
								className={
									!onlyChanged
										? 'pill pill-active border border-outline border-solid bg-field px-[11px] py-[5px] text-[0.82rem] text-muted [transition:border-color_140ms,color_140ms,background_140ms] hover:border-gold-dim hover:text-ink [&.pill-active]:border-gold [&.pill-active]:bg-[#26180f] [&.pill-active]:text-gold-hi'
										: 'pill border border-outline border-solid bg-field px-[11px] py-[5px] text-[0.82rem] text-muted [transition:border-color_140ms,color_140ms,background_140ms] hover:border-gold-dim hover:text-ink [&.pill-active]:border-gold [&.pill-active]:bg-[#26180f] [&.pill-active]:text-gold-hi'
								}
								aria-pressed={!onlyChanged}
								onClick={() => setOnlyChanged(false)}
							>
								All ({rows.length})
							</button>
						</div>
					)}
				</div>
			)}
			<div className="min-w-0 overflow-x-auto">
				<table className="data-table [&_td.num]:whitespace-nowrap [&_td.num]:text-right [&_th.num]:whitespace-nowrap [&_th.num]:text-right [&_th[scope=row]]:whitespace-nowrap [&_th[scope=row]]:[overflow-wrap:normal]">
					<thead>
						<tr>
							<th>Stat</th>
							<th className="num tabular-nums">{baselineLabel}</th>
							<th className="num tabular-nums">{candidateLabel}</th>
							<th className="num tabular-nums">Delta</th>
						</tr>
					</thead>
					<tbody>
						{visible.map(row => {
							const sign = row.difference !== null && row.difference > 0 ? '+' : ''
							const tone =
								row.difference === null || row.difference === 0
									? 'muted text-muted'
									: (row.better === 'lower' ? -row.difference : row.difference) > 0
										? 'delta-pos text-[#a9d494]'
										: 'delta-neg text-[#ff9f96]'
							return (
								<tr key={row.stat}>
									{/* On a phone the number columns take the width. Keep the name readable and let the table scroll. */}
									<td className="min-w-[8rem] [overflow-wrap:normal]">{statLabel(row.stat)}</td>
									<td className="num muted text-muted tabular-nums">{format(row.baseline)}</td>
									<td className="num tabular-nums">{format(row.candidate)}</td>
									<td className={`num tabular-nums ${tone}`}>
										{row.difference === 0 ? (
											'—'
										) : (
											<>
												{sign}
												{format(row.difference)}
												{row.percent !== null && (
													<span className="delta-pct text-[0.85em] opacity-[0.88]">
														{' '}
														({row.percent > 0 ? '+' : ''}
														{format(row.percent)}%)
													</span>
												)}
											</>
										)}
									</td>
								</tr>
							)
						})}
					</tbody>
				</table>
			</div>
		</div>
	)
}
