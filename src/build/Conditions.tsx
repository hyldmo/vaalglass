import { X } from 'lucide-react'
import { useState } from 'react'
import type { BuildEdit, ConfigValue, NormalizedBuild } from '../../workers/src/build'
import { Button } from '../ui/button'
import { Checkbox } from '../ui/checkbox'
import { Input } from '../ui/input'
import { Select } from '../ui/select'

type Save = (name: string, value: ConfigValue | null) => void
type Row = { name: string; label: string; value: ConfigValue }

const ORDER = ['Conditions', 'Charges', 'Counts', 'Other', 'Quest rewards']
const PREFIXES: Record<string, string> = { condition: 'Conditions', multiplier: 'Counts', use: 'Charges' }

// "useFrenzyCharges" reads "Frenzy charges"; acronyms such as "ES" keep their case.
const sentence = (key: string) =>
	key
		.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
		.replace(/([a-z\d])([A-Z])/g, '$1 $2')
		.split(/[\s_]+/)
		.map((word, index) =>
			word.length > 1 && word === word.toUpperCase()
				? word
				: index
					? word.toLowerCase()
					: word[0].toUpperCase() + word.slice(1).toLowerCase()
		)
		.join(' ')

function describe(key: string): [group: string, label: string] {
	const quest = /^quest(Act \d+|Interlude \d+)(.*)$/.exec(key)
	if (quest) return ['Quest rewards', `${quest[1]} · ${quest[2].replace(/([a-z'])([A-Z])/g, '$1 · $2')}`]
	const prefix = /^(condition|multiplier|use)(.+)$/.exec(key)
	return prefix ? [PREFIXES[prefix[1]], sentence(prefix[2])] : ['Other', sentence(key)]
}

/** Shows the saved options, then the options PoB shows for this build that have no saved value, such as Leviathan Scales. */
export function Conditions({
	build,
	apply,
	options = {}
}: {
	build: NormalizedBuild
	apply: (...edits: BuildEdit[]) => void
	options?: Record<string, ConfigValue>
}) {
	const set = build.configSets.find(entry => entry.id === build.active.config)
	const setId = set?.id ?? '1'
	const save: Save = (name, value) => apply({ op: 'config', set: setId, name, value })
	const inputs = set?.inputs ?? {}
	const grouped = new Map<string, Row[]>()
	// Saved options come first and keep their saved values.
	for (const [name, value] of Object.entries({ ...inputs, ...options, ...inputs })) {
		const [group, label] = describe(name)
		grouped.set(group, [...(grouped.get(group) ?? []), { name, label, value }])
	}
	return (
		<div className="conditions">
			{ORDER.filter(group => grouped.has(group)).map(group => (
				<Group key={group} name={group} rows={grouped.get(group) ?? []} save={save} />
			))}
			<details className="cond-group">
				<summary>Raw options</summary>
				<RawOptions key={setId} inputs={inputs} save={save} />
			</details>
		</div>
	)
}

function Group({ name, rows, save }: { name: string; rows: Row[]; save: Save }) {
	const list = (
		<ul>
			{rows.map(row => (
				<li key={`${row.name}-${String(row.value)}`}>
					<Option {...row} save={save} />
				</li>
			))}
		</ul>
	)
	return name === 'Quest rewards' ? (
		<details className="cond-group">
			<summary>
				{name}{' '}
				<span className="muted text-muted">
					{rows.filter(row => row.value === true).length} of {rows.length}
				</span>
			</summary>
			{list}
		</details>
	) : (
		<div className="cond-group">
			<h3>{name}</h3>
			{list}
		</div>
	)
}

function Option({ name, label, value, save }: Row & { save: Save }) {
	if (typeof value === 'boolean')
		return (
			<label className="inline">
				<Checkbox checked={value} onChange={checked => save(name, checked)} />
				{label}
			</label>
		)
	return (
		<label className="inline">
			<span>{label}</span>
			<Input
				className={typeof value === 'number' ? 'num-input' : undefined}
				type={typeof value === 'number' ? 'number' : 'text'}
				step="any"
				defaultValue={value}
				onBlur={event => {
					const next = typeof value === 'number' ? Number(event.target.value) : event.target.value
					if (next !== value) save(name, next)
				}}
			/>
		</label>
	)
}

function RawOptions({ inputs, save }: { inputs: Record<string, ConfigValue>; save: Save }) {
	const [type, setType] = useState<'number' | 'boolean' | 'string'>('number')
	return (
		<div className="build-form">
			{Object.keys(inputs).length > 0 && (
				<table className="data-table [&_td.num]:whitespace-nowrap [&_td.num]:text-right [&_th.num]:whitespace-nowrap [&_th.num]:text-right [&_th[scope=row]]:whitespace-nowrap [&_th[scope=row]]:[overflow-wrap:normal]">
					<tbody>
						{Object.entries(inputs).map(([name, value]) => (
							<tr key={`${name}-${String(value)}`}>
								<th scope="row">{name}</th>
								<td>{String(value)}</td>
								<td>
									<Button
										type="button"
										variant="quiet"
										aria-label={`Remove ${name}`}
										onClick={() => save(name, null)}
									>
										<X size={14} aria-hidden="true" />
									</Button>
								</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
			<form
				className="actions"
				key={Object.keys(inputs).length}
				onSubmit={event => {
					event.preventDefault()
					const form = new FormData(event.currentTarget)
					const raw = String(form.get('value'))
					save(
						String(form.get('name')).trim(),
						type === 'boolean' ? raw === 'true' : type === 'number' ? Number(raw) : raw
					)
				}}
			>
				<label>
					Option
					<Input name="name" required pattern="[A-Za-z][A-Za-z0-9_]{0,63}" placeholder="enemyLevel" />
				</label>
				<Select
					label="Type"
					name="type"
					value={type}
					onChange={setType}
					options={[
						{ value: 'number', label: 'Number' },
						{ value: 'boolean', label: 'Boolean' },
						{ value: 'string', label: 'Text' }
					]}
				/>
				{type === 'boolean' ? (
					<Select
						label="Value"
						name="value"
						defaultValue="true"
						options={[
							{ value: 'true', label: 'True' },
							{ value: 'false', label: 'False' }
						]}
					/>
				) : (
					<label>
						Value
						<Input
							name="value"
							type={type === 'number' ? 'number' : 'text'}
							step={type === 'number' ? 'any' : undefined}
							required
							placeholder={type === 'number' ? '83' : 'Pinnacle'}
						/>
					</label>
				)}
				<Button type="submit" variant="outline" className="self-end">
					Add
				</Button>
			</form>
		</div>
	)
}
