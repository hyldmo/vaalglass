import { Download, Plus, X } from 'lucide-react'
import { type FormEvent, useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { evaluateFormula, formulas } from '../../workers/src/combat/formulas'
import { calculateBuild, defenceStats, reconcileDefences } from '../../workers/src/combat/service'
import { BuildImport } from '../build/Import'
import { useBuild } from '../lib/build'
import { download } from '../lib/download'
import { Autocomplete } from '../ui/autocomplete'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Page } from '../ui/page'
import { Panel } from '../ui/panel'
import { Select } from '../ui/select'
import { useCalculation } from './local'
import {
	CalculationOptions,
	defaultOptions,
	describeBuild,
	engineInput,
	format,
	Notes,
	statLabel,
	Version
} from './shared'

export function meta() {
	return [
		{ title: 'Combat · Vaalglass' },
		{ name: 'description', content: 'Recalculate a Path of Exile 2 build with PoB2 and explore combat formulas.' }
	]
}

const dpsLabels: Record<string, string> = {
	selected_hit: 'Selected skill hit DPS',
	selected_dot: 'Selected skill DoT',
	ignite: 'Ignite DPS',
	poison: 'Poison DPS',
	bleed: 'Bleeding DPS',
	selected_combined: 'Combined DPS',
	full: 'Full DPS'
}

type CheckRow = { id: string; stat: string; value: string; tolerance: string }
let nextCheckId = 1
const makeCheckRow = (stat = '', value = '', tolerance = ''): CheckRow => ({
	id: `chk-${nextCheckId++}`,
	stat,
	value,
	tolerance
})

const CORE_DEFENCES = ['Life', 'EnergyShield', 'Armour', 'Evasion']
const RESISTANCES = ['FireResist', 'ColdResist', 'LightningResist', 'ChaosResist']

function StatTable({
	title,
	labels,
	calculated,
	saved
}: {
	title: string
	labels: (key: string) => string
	calculated: Record<string, number | null>
	saved: Record<string, number | null>
}) {
	return (
		<div className="grid gap-2">
			<h3>{title}</h3>
			<div className="overflow-x-auto">
				<table className="data-table [&_td.num]:whitespace-nowrap [&_td.num]:text-right [&_th.num]:whitespace-nowrap [&_th.num]:text-right [&_th[scope=row]]:whitespace-nowrap [&_th[scope=row]]:[overflow-wrap:normal]">
					<thead>
						<tr>
							<th>Stat</th>
							<th className="num tabular-nums">Recalculated</th>
							<th className="num tabular-nums">Imported</th>
						</tr>
					</thead>
					<tbody>
						{Object.entries(calculated).map(([key, value]) => (
							<tr key={key}>
								<td>{labels(key)}</td>
								<td className="num tabular-nums">{format(value)}</td>
								<td className="num muted text-muted tabular-nums">{format(saved[key])}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</div>
	)
}

function Formulas() {
	const { hash } = useLocation()
	const [id, setId] = useState(() => {
		const target = decodeURIComponent(hash.replace(/^#/, ''))
		return formulas.find(entry => entry.id === target)?.id ?? formulas[0].id
	})
	const [inputs, setInputs] = useState<Record<string, string>>({})

	useEffect(() => {
		const target = decodeURIComponent(hash.replace(/^#/, ''))
		if (!target) return
		const match = formulas.find(entry => entry.id === target)
		if (match) {
			setId(match.id)
			setInputs({})
			document.getElementById('formulas')?.scrollIntoView({ behavior: 'smooth' })
		}
	}, [hash])

	const formula = formulas.find(entry => entry.id === id) ?? formulas[0]
	const values = Object.fromEntries(
		formula.inputs.map(entry => [entry.name, inputs[entry.name] ?? String(entry.default)])
	)
	const valid = Object.values(values).every(value => value.trim() !== '' && Number.isFinite(Number(value)))
	const result = valid
		? evaluateFormula(
				formula.id,
				Object.fromEntries(Object.entries(values).map(([name, value]) => [name, Number(value)]))
			)
		: null

	return (
		<Panel aria-labelledby="formulas">
			<h2 id="formulas">Formulas</h2>
			<Select
				label="Formula"
				value={formula.id}
				onChange={next => {
					setId(next)
					setInputs({})
				}}
				options={formulas.map(entry => ({ value: entry.id, label: entry.name }))}
			/>
			<pre className="formula-code overflow-x-auto border border-outline border-solid bg-field px-[14px] py-3 text-gold-hi">
				{formula.expression}
			</pre>
			<div className="grid">
				{formula.inputs.map(entry => (
					<label key={entry.name}>
						{entry.label}
						<Input
							inputMode="decimal"
							value={values[entry.name]}
							onChange={event => setInputs({ ...inputs, [entry.name]: event.target.value })}
						/>
					</label>
				))}
			</div>
			{result ? (
				<table className="data-table [&_td.num]:whitespace-nowrap [&_td.num]:text-right [&_th.num]:whitespace-nowrap [&_th.num]:text-right [&_th[scope=row]]:whitespace-nowrap [&_th[scope=row]]:[overflow-wrap:normal]">
					<tbody>
						{Object.entries(result.outputs).map(([name, value]) => (
							<tr key={name}>
								<th>{name.replaceAll('_', ' ')}</th>
								<td className="num tabular-nums">{format(value)}</td>
							</tr>
						))}
					</tbody>
				</table>
			) : (
				<p className="error text-[#ffb0a7]">Enter valid numbers in all fields.</p>
			)}
			<Notes title="Limits" items={formula.notes} />
			<p className="meta-strip text-[0.84rem] text-muted">
				Source:{' '}
				{formula.sources.map((source, index) => (
					<span key={source.url}>
						{index > 0 && ' · '}
						<a href={source.url} target="_blank" rel="noreferrer">
							{source.file} {source.lines}
						</a>
					</span>
				))}
			</p>
		</Panel>
	)
}

export default function Combat() {
	const { build, setBuild } = useBuild()
	const [options, setOptions] = useState(defaultOptions)
	const [rows, setRows] = useState<CheckRow[]>(() => [makeCheckRow('Life'), makeCheckRow('FireResist')])
	const [inputError, setInputError] = useState('')
	const calculation = useCalculation(calculateBuild, options)
	const reconcile = useCalculation(reconcileDefences, options, JSON.stringify(rows))
	const result = calculation.data
	const reconciled = reconcile.data

	function updateRow(id: string, patch: Partial<CheckRow>) {
		setRows(current => current.map(row => (row.id === id ? { ...row, ...patch } : row)))
	}

	function addPreset(stats: string[]) {
		setRows(current => {
			const existing = new Set(current.map(row => row.stat.trim()))
			const cleaned = current.filter(row => row.stat.trim() || row.value.trim())
			const additions = stats.filter(stat => !existing.has(stat)).map(stat => makeCheckRow(stat))
			return additions.length ? [...cleaned, ...additions] : current
		})
	}

	function submitReconcile(event: FormEvent) {
		event.preventDefault()
		if (!build) return
		setInputError('')
		const observed: Record<string, number> = {}
		const tolerances: Record<string, number> = {}
		for (const row of rows) {
			const stat = row.stat.trim()
			const raw = row.value.trim()
			if (!(stat || raw)) continue
			if (!stat) return setInputError('Select a stat for each entered value.')
			const value = Number(raw)
			if (raw === '' || !Number.isFinite(value)) return setInputError(`${statLabel(stat)} needs a number.`)
			observed[stat] = value
			if (row.tolerance.trim() !== '') {
				const tol = Number(row.tolerance)
				if (!Number.isFinite(tol) || tol < 0) return setInputError(`${statLabel(stat)} tolerance must be ≥ 0.`)
				tolerances[stat] = tol
			}
		}
		if (!Object.keys(observed).length) return setInputError('Enter at least one in-game value.')
		reconcile.mutate({
			build: build.xml,
			...engineInput(options),
			observed,
			tolerances: Object.keys(tolerances).length ? tolerances : undefined
		})
	}

	return (
		<Page>
			<h1>Combat</h1>

			<Panel aria-labelledby="calculation">
				<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
					<h2 id="calculation">PoB2 calculation</h2>
					{build && <Badge className="badge-gold">{describeBuild(build)}</Badge>}
				</div>
				{build ? (
					<form
						className="grid gap-4"
						onSubmit={event => {
							event.preventDefault()
							calculation.mutate({ build: build.xml, ...engineInput(options) })
						}}
					>
						<CalculationOptions build={build} options={options} onChange={setOptions} />
						<div className="actions">
							<Button type="submit" variant="primary" disabled={calculation.isPending}>
								{calculation.isPending ? 'Calculating…' : 'Calculate'}
							</Button>
							{calculation.isPending && (
								<Button type="button" variant="outline" onClick={calculation.reset}>
									Cancel
								</Button>
							)}
						</div>
					</form>
				) : (
					<BuildImport compact onImport={setBuild} />
				)}
				{calculation.error && (
					<p role="alert" className="error text-[#ffb0a7]">
						{calculation.error.message}
					</p>
				)}
				{result && (
					<>
						<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
							<div>
								<p>
									<strong>{result.skill}</strong> · Set {result.weapon_set}
								</p>
								<Version version={result.version} />
							</div>
							<Button
								type="button"
								variant="outline"
								onClick={() =>
									download(
										JSON.stringify(
											{
												stats: result.stats,
												skill: result.skill,
												weaponSet: result.weapon_set,
												version: result.version,
												assumptions: result.assumptions,
												unsupported: result.unsupported
											},
											null,
											2
										),
										'pob-snapshot.json'
									)
								}
							>
								<Download size={15} aria-hidden="true" /> Export JSON
							</Button>
						</div>
						<div className="grid">
							<StatTable
								title="Offence"
								labels={key => dpsLabels[key] ?? key}
								calculated={result.dps}
								saved={result.saved.dps}
							/>
							<StatTable
								title="Defence"
								labels={statLabel}
								calculated={result.defence}
								saved={result.saved.defence}
							/>
						</div>
						<Notes title="Assumptions" items={result.assumptions} />
						<Notes title="Engine limits" items={result.unsupported} />
						<details>
							<summary>All {Object.keys(result.stats).length} stats</summary>
							<pre className="mt-2 max-h-80 overflow-auto">{JSON.stringify(result.stats, null, 2)}</pre>
						</details>
					</>
				)}
			</Panel>

			{build && (
				<Panel aria-labelledby="reconcile">
					<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
						<h2 id="reconcile">In-game defence check</h2>
						<div className="actions">
							<Button type="button" variant="quiet" onClick={() => addPreset(CORE_DEFENCES)}>
								+ Core
							</Button>
							<Button type="button" variant="quiet" onClick={() => addPreset(RESISTANCES)}>
								+ Resistances
							</Button>
						</div>
					</div>
					<form className="grid gap-3" onSubmit={submitReconcile}>
						<div className="check-rows grid gap-2">
							<div
								className="check-row check-row-head grid grid-cols-[minmax(140px,1.4fr)_minmax(90px,1fr)_minmax(80px,0.75fr)_auto] items-center gap-2 text-gold uppercase tracking-[0.11em] [font:600_0.72rem_var(--font-display)] [padding:0_2px] max-[760px]:hidden max-[760px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] max-[760px]:[&>:first-child]:col-span-full"
								aria-hidden="true"
							>
								<span>Stat</span>
								<span>In-game</span>
								<span>± Tolerance</span>
								<span />
							</div>
							{rows.map(row => (
								<div
									key={row.id}
									className="check-row grid grid-cols-[minmax(140px,1.4fr)_minmax(90px,1fr)_minmax(80px,0.75fr)_auto] items-center gap-2 max-[760px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] max-[760px]:[&>:first-child]:col-span-full"
								>
									<Autocomplete
										aria-label="PoB stat"
										options={defenceStats.map(stat => ({ value: stat, label: statLabel(stat) }))}
										value={row.stat}
										placeholder="Life"
										spellCheck={false}
										onChange={stat => updateRow(row.id, { stat })}
									/>
									<Input
										aria-label="In-game value"
										type="number"
										step="any"
										value={row.value}
										placeholder={
											row.stat.includes('Resist') ? '75' : row.stat === 'Life' ? '4210' : '0'
										}
										onChange={event => updateRow(row.id, { value: event.target.value })}
									/>
									<Input
										aria-label="Allowed difference"
										type="number"
										min="0"
										step="any"
										value={row.tolerance}
										placeholder="0.5"
										onChange={event => updateRow(row.id, { tolerance: event.target.value })}
									/>
									<Button
										type="button"
										variant="quiet"
										className="kv-remove min-h-9! min-w-9! p-[6px]!"
										aria-label={`Remove ${row.stat || 'row'}`}
										disabled={rows.length === 1}
										onClick={() => setRows(current => current.filter(entry => entry.id !== row.id))}
									>
										<X size={15} aria-hidden="true" />
									</Button>
								</div>
							))}
						</div>
						<div className="actions">
							<Button
								type="button"
								variant="quiet"
								onClick={() => setRows(current => [...current, makeCheckRow()])}
							>
								<Plus size={15} aria-hidden="true" /> Add stat
							</Button>
							<Button type="submit" variant="primary" disabled={reconcile.isPending}>
								{reconcile.isPending ? 'Checking…' : 'Check values'}
							</Button>
							{reconcile.isPending && (
								<Button type="button" variant="outline" onClick={reconcile.reset}>
									Cancel
								</Button>
							)}
						</div>
					</form>
					{inputError && (
						<p role="alert" className="error text-[#ffb0a7]">
							{inputError}
						</p>
					)}
					{reconcile.error && (
						<p role="alert" className="error text-[#ffb0a7]">
							{reconcile.error.message}
						</p>
					)}
					{reconciled && (
						<>
							<div className="chip-row flex flex-wrap items-center gap-1.5">
								<Badge>{reconciled.basis === 'calculated' ? 'PoB2 live' : 'Saved stats'}</Badge>
								<Badge className="badge-pos">{reconciled.matches} match</Badge>
								{reconciled.mismatches > 0 && (
									<Badge className="badge-neg">{reconciled.mismatches} differ</Badge>
								)}
								{reconciled.unknown > 0 && <Badge>{reconciled.unknown} uncalculated</Badge>}
							</div>
							{reconciled.engine_error && (
								<p role="alert" className="error text-[#ffb0a7]">
									{reconciled.engine_error}
								</p>
							)}
							<div className="overflow-x-auto">
								<table className="data-table [&_td.num]:whitespace-nowrap [&_td.num]:text-right [&_th.num]:whitespace-nowrap [&_th.num]:text-right [&_th[scope=row]]:whitespace-nowrap [&_th[scope=row]]:[overflow-wrap:normal]">
									<thead>
										<tr>
											<th>Stat</th>
											<th className="num tabular-nums">In game</th>
											<th className="num tabular-nums">
												{reconciled.basis === 'calculated' ? 'PoB2' : 'Saved'}
											</th>
											<th className="num tabular-nums">Delta</th>
											<th>Status</th>
										</tr>
									</thead>
									<tbody>
										{reconciled.rows.map(row => (
											<tr key={row.stat}>
												<td>{statLabel(row.stat)}</td>
												<td className="num tabular-nums">{format(row.observed)}</td>
												<td className="num tabular-nums">{format(row.expected)}</td>
												<td className="num tabular-nums">
													{row.difference !== null && row.difference > 0 ? '+' : ''}
													{format(row.difference)}{' '}
													<span className="muted text-muted">
														(± {format(row.tolerance)})
													</span>
												</td>
												<td
													className={
														row.status === 'mismatch'
															? 'delta-neg text-[#ff9f96]'
															: row.status === 'match'
																? 'delta-pos text-[#a9d494]'
																: 'muted text-muted'
													}
												>
													{row.status === 'match'
														? 'Match'
														: row.status === 'mismatch'
															? 'Differs'
															: 'N/A'}
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						</>
					)}
				</Panel>
			)}

			<Formulas />
		</Page>
	)
}
