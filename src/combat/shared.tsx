import { Plus, X } from 'lucide-react'
import { useId, useState } from 'react'
import type { NormalizedBuild } from '../../workers/src/build'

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
	const listId = useId()
	const suggestions = [...new Set([...Object.keys(build?.config ?? {}), ...COMMON_CONFIG_KEYS])]

	function update(id: string, patch: Partial<ConfigRow>) {
		onChange(rows.map(row => (row.id === id ? { ...row, ...patch } : row)))
	}

	function remove(id: string) {
		onChange(rows.filter(row => row.id !== id))
	}

	return (
		<div className="kv-editor">
			{label && <span className="kv-label">{label}</span>}
			{rows.length > 0 && (
				<div className="kv-rows">
					{rows.map(row => {
						const existing = build?.config[row.name.trim()]
						return (
							<div key={row.id} className="kv-row">
								<input
									aria-label="Setting name"
									list={listId}
									value={row.name}
									placeholder="enemyLevel"
									spellCheck={false}
									onChange={event => update(row.id, { name: event.target.value })}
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
								<input
									aria-label="Setting value"
									value={row.value}
									placeholder={existing !== undefined ? String(existing) : '83 / true'}
									spellCheck={false}
									onChange={event => update(row.id, { value: event.target.value })}
								/>
								<button
									type="button"
									className="quiet-button kv-remove"
									aria-label={`Remove ${row.name || 'setting'}`}
									onClick={() => remove(row.id)}
								>
									<X size={15} aria-hidden="true" />
								</button>
							</div>
						)
					})}
				</div>
			)}
			<datalist id={listId}>
				{suggestions.map(key => (
					<option key={key} value={key} />
				))}
			</datalist>
			<div>
				<button type="button" className="quiet-button" onClick={() => onChange([...rows, makeConfigRow()])}>
					<Plus size={15} aria-hidden="true" /> {rows.length ? 'Add setting' : emptyLabel}
				</button>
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
		<div className="calc-options">
			<div className="calc-bar">
				<label>
					Skill
					<select
						value={options.skill}
						onChange={event => onChange({ ...options, skill: event.target.value })}
					>
						<option value="">Main skill</option>
						{build?.skillSets
							.find(set => set.id === build.active.skills)
							?.groups.map((skill, index) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: PoB identifies skill groups by position.
								<option key={index} value={index + 1}>
									{index + 1}.{' '}
									{skill.label || skill.gems.find(g => !g.support)?.name || 'Empty group'}
								</option>
							))}
					</select>
				</label>
				<label>
					Weapon set
					<select
						value={options.weaponSet}
						onChange={event => onChange({ ...options, weaponSet: event.target.value })}
					>
						<option value="">Active set</option>
						<option value="1">Set 1</option>
						<option value="2">Set 2</option>
						<option value="3">Set 3</option>
					</select>
				</label>
				<label className="calc-check">
					<input
						type="checkbox"
						checked={options.clean}
						onChange={event => onChange({ ...options, clean: event.target.checked })}
					/>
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
		<p className="meta-strip">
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
			<ul className="muted mt-2 list-disc pl-5 text-sm">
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
	}[]
}) {
	const changed = rows.filter(row => row.difference !== null && row.difference !== 0)
	const [onlyChanged, setOnlyChanged] = useState(true)
	const visible = onlyChanged && changed.length > 0 ? changed : rows

	return (
		<div className="grid gap-3">
			{(caption || (changed.length > 0 && changed.length < rows.length)) && (
				<div className="table-head">
					{caption && <h3>{caption}</h3>}
					{changed.length > 0 && changed.length < rows.length && (
						<div className="pill-group" role="group" aria-label="Filter stats">
							<button
								type="button"
								className={onlyChanged ? 'pill pill-active' : 'pill'}
								aria-pressed={onlyChanged}
								onClick={() => setOnlyChanged(true)}
							>
								Changed ({changed.length})
							</button>
							<button
								type="button"
								className={!onlyChanged ? 'pill pill-active' : 'pill'}
								aria-pressed={!onlyChanged}
								onClick={() => setOnlyChanged(false)}
							>
								All ({rows.length})
							</button>
						</div>
					)}
				</div>
			)}
			<div className="overflow-x-auto">
				<table className="data-table">
					<thead>
						<tr>
							<th>Stat</th>
							<th className="num">{baselineLabel}</th>
							<th className="num">{candidateLabel}</th>
							<th className="num">Delta</th>
						</tr>
					</thead>
					<tbody>
						{visible.map(row => {
							const sign = row.difference !== null && row.difference > 0 ? '+' : ''
							const tone =
								row.difference === null || row.difference === 0
									? 'muted'
									: row.difference > 0
										? 'delta-pos'
										: 'delta-neg'
							return (
								<tr key={row.stat}>
									<td>{statLabel(row.stat)}</td>
									<td className="num muted">{format(row.baseline)}</td>
									<td className="num">{format(row.candidate)}</td>
									<td className={`num ${tone}`}>
										{row.difference === 0 ? (
											'—'
										) : (
											<>
												{sign}
												{format(row.difference)}
												{row.percent !== null && (
													<span className="delta-pct">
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
