import type { NormalizedBuild } from '../../workers/src/build'

export type Options = { skill: string; weaponSet: string; configuration: string; clean: boolean }
export const defaultOptions: Options = { skill: '', weaponSet: '', configuration: '', clean: false }

// Reads "name = value" lines. true/false become booleans and numeric text becomes a number.
export function parseSettings(text: string) {
	const settings: Record<string, string | number | boolean> = {}
	for (const [index, line] of text.split('\n').entries()) {
		if (!line.trim()) continue
		const match = line.match(/^\s*([^=]+?)\s*=\s*(.*?)\s*$/)
		if (!match) throw new Error(`Line ${index + 1} needs the form name = value.`)
		const [, name, value] = match
		settings[name] =
			value === 'true' || value === 'false'
				? value === 'true'
				: value && Number.isFinite(Number(value))
					? Number(value)
					: value
	}
	return settings
}

export function numbers(text: string) {
	const settings = parseSettings(text)
	for (const [name, value] of Object.entries(settings)) {
		if (typeof value !== 'number') throw new Error(`${name} needs a number.`)
	}
	return settings as Record<string, number>
}

export function engineInput(options: Options) {
	const configuration = parseSettings(options.configuration)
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
	`Level ${build.level} ${build.ascendancy || build.className}, ${build.skills.length} skill groups`

export function CalculationOptions({
	build,
	options,
	onChange
}: {
	build: NormalizedBuild | null
	options: Options
	onChange: (options: Options) => void
}) {
	return (
		<div className="grid">
			<label>
				Skill
				<select value={options.skill} onChange={event => onChange({ ...options, skill: event.target.value })}>
					<option value="">Main skill</option>
					{build?.skillSets
						.find(set => set.id === build.active.skills)
						?.groups.map((skill, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: PoB identifies skill groups by position.
							<option key={index} value={index + 1}>
								{index + 1}. {skill.label || skill.gems.find(g => !g.support)?.name || 'Empty group'}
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
			<label>
				Configuration
				<textarea
					rows={3}
					value={options.configuration}
					placeholder="One PoB setting per line: name = value"
					onChange={event => onChange({ ...options, configuration: event.target.value })}
				/>
			</label>
			<label className="flex! items-center gap-2">
				<input
					type="checkbox"
					checked={options.clean}
					onChange={event => onChange({ ...options, clean: event.target.checked })}
				/>
				Use clean upstream PoB, without Vaalglass fixes
			</label>
		</div>
	)
}

export function Version({
	version
}: {
	version: { upstream: string; game: string; revision: string; fixes: string[] }
}) {
	return (
		<p className="muted">
			Browser PoB2 {version.upstream.slice(0, 10)} · game {version.game} · Vaalglass {version.revision} ·{' '}
			{version.fixes.length ? `fixes: ${version.fixes.join(', ')}` : 'no fixes applied'}
			{import.meta.env.DEV && ' · Private test build. Desktop comparison pending.'}
		</p>
	)
}

export function Notes({ title, items }: { title: string; items: string[] }) {
	if (!items.length) return null
	return (
		<div>
			<h3>{title}</h3>
			<ul className="muted list-disc pl-5">
				{items.map(item => (
					<li key={item}>{item}</li>
				))}
			</ul>
		</div>
	)
}

export function DiffTable({
	caption,
	rows
}: {
	caption: string
	rows: {
		stat: string
		baseline: number | null
		candidate: number | null
		difference: number | null
		percent: number | null
	}[]
}) {
	return (
		<div className="overflow-x-auto">
			<table>
				<caption className="pb-2 text-left font-semibold">{caption}</caption>
				<thead>
					<tr>
						<th>Stat</th>
						<th>Baseline</th>
						<th>Candidate</th>
						<th>Change</th>
					</tr>
				</thead>
				<tbody>
					{rows.map(row => (
						<tr key={row.stat}>
							<td>{statLabel(row.stat)}</td>
							<td>{format(row.baseline)}</td>
							<td>{format(row.candidate)}</td>
							<td>
								{row.difference !== null && row.difference > 0 ? '+' : ''}
								{format(row.difference)}
								{row.percent !== null && ` (${row.percent > 0 ? '+' : ''}${format(row.percent)}%)`}
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	)
}
