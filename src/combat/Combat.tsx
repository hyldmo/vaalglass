import { type FormEvent, useState } from 'react'
import { Link } from 'react-router'
import { evaluateFormula, formulas } from '../../workers/src/combat/formulas'
import { calculateBuild, reconcileDefences } from '../../workers/src/combat/service'
import { useBuild } from '../lib/build'
import { download } from '../lib/download'
import { useCalculation } from './local'
import {
	CalculationOptions,
	defaultOptions,
	describeBuild,
	engineInput,
	format,
	Notes,
	numbers,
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
	selected_dot: 'Selected skill damage over time',
	ignite: 'Ignite DPS',
	poison: 'Poison DPS',
	bleed: 'Bleeding DPS',
	selected_combined: 'Selected skill combined DPS',
	full: 'Full DPS, all included skills'
}

function StatTable({
	labels,
	calculated,
	saved
}: {
	labels: (key: string) => string
	calculated: Record<string, number | null>
	saved: Record<string, number | null>
}) {
	return (
		<div className="overflow-x-auto">
			<table>
				<thead>
					<tr>
						<th>Stat</th>
						<th>Recalculated</th>
						<th>Saved in build</th>
					</tr>
				</thead>
				<tbody>
					{Object.entries(calculated).map(([key, value]) => (
						<tr key={key}>
							<td>{labels(key)}</td>
							<td>{format(value)}</td>
							<td className="muted">{format(saved[key])}</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	)
}

function Formulas() {
	const [id, setId] = useState(formulas[0].id)
	const [inputs, setInputs] = useState<Record<string, string>>({})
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
		<section className="panel" aria-labelledby="formulas">
			<h2 id="formulas">Formulas</h2>
			<p className="muted">
				These standalone TypeScript formulas use your inputs. Each formula follows the pinned PoB2 calculation
				and links to its source.
			</p>
			<label>
				Formula
				<select
					value={formula.id}
					onChange={event => {
						setId(event.target.value)
						setInputs({})
					}}
				>
					{formulas.map(entry => (
						<option key={entry.id} value={entry.id}>
							{entry.name}
						</option>
					))}
				</select>
			</label>
			<pre>{formula.expression}</pre>
			<div className="grid">
				{formula.inputs.map(entry => (
					<label key={entry.name}>
						{entry.label}
						<input
							inputMode="decimal"
							value={values[entry.name]}
							onChange={event => setInputs({ ...inputs, [entry.name]: event.target.value })}
						/>
					</label>
				))}
			</div>
			{result ? (
				<table>
					<tbody>
						{Object.entries(result.outputs).map(([name, value]) => (
							<tr key={name}>
								<th>{name.replaceAll('_', ' ')}</th>
								<td>{format(value)}</td>
							</tr>
						))}
					</tbody>
				</table>
			) : (
				<p className="error">Enter a number in every field.</p>
			)}
			<Notes title="Limits" items={formula.notes} />
			<p className="muted">
				Sources:{' '}
				{formula.sources.map((source, index) => (
					<span key={source.url}>
						{index > 0 && ', '}
						<a href={source.url} target="_blank" rel="noreferrer">
							{source.file} {source.lines}
						</a>
					</span>
				))}
			</p>
		</section>
	)
}

export default function Combat() {
	const { build } = useBuild()
	const [options, setOptions] = useState(defaultOptions)
	const [observed, setObserved] = useState('')
	const [tolerances, setTolerances] = useState('')
	const [inputError, setInputError] = useState('')
	const calculation = useCalculation(calculateBuild, options)
	const reconcile = useCalculation(reconcileDefences, options, observed, tolerances)
	const result = calculation.data
	const reconciled = reconcile.data

	function run(action: () => void) {
		return (event: FormEvent) => {
			event.preventDefault()
			setInputError('')
			try {
				action()
			} catch (error) {
				setInputError(error instanceof Error ? error.message : String(error))
			}
		}
	}

	return (
		<main className="page">
			<header>
				<h1>Combat</h1>
				<p className="muted">
					Recalculate the active build locally with PoB2 in your browser, check in-game defences and work
					through combat formulas.
				</p>
			</header>

			<section className="panel" aria-labelledby="calculation">
				<h2 id="calculation">PoB calculation</h2>
				{build ? (
					<form
						className="panel"
						onSubmit={run(() => calculation.mutate({ build: build.xml, ...engineInput(options) }))}
					>
						<p className="muted">{describeBuild(build)}</p>
						<CalculationOptions build={build} options={options} onChange={setOptions} />
						<div className="actions">
							<button type="submit" disabled={calculation.isPending}>
								{calculation.isPending ? 'Calculating…' : 'Calculate'}
							</button>
							{calculation.isPending && (
								<button type="button" onClick={calculation.reset}>
									Cancel
								</button>
							)}
						</div>
					</form>
				) : (
					<p className="muted">
						Import a build in the <Link to="/build">build editor</Link> to recalculate it. Formulas below
						work without one.
					</p>
				)}
				{inputError && <p className="error">{inputError}</p>}
				{calculation.error && <p className="error">{calculation.error.message}</p>}
				{result && (
					<>
						<p>
							{result.skill} · weapon set {result.weapon_set}
						</p>
						<Version version={result.version} />
						<button
							type="button"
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
							Export snapshot for MCP
						</button>
						<StatTable
							labels={key => dpsLabels[key] ?? key}
							calculated={result.dps}
							saved={result.saved.dps}
						/>
						<StatTable labels={statLabel} calculated={result.defence} saved={result.saved.defence} />
						<Notes title="Assumptions" items={result.assumptions} />
						<Notes title="Not supported by the engine" items={result.unsupported} />
						<details>
							<summary>All {Object.keys(result.stats).length} calculated stats</summary>
							<pre>{JSON.stringify(result.stats, null, 2)}</pre>
						</details>
					</>
				)}
			</section>

			{build && (
				<section className="panel" aria-labelledby="reconcile">
					<h2 id="reconcile">Check in-game defences</h2>
					<p className="muted">
						Enter values from your character sheet, keyed by PoB stat name. The calculation options above
						apply. Without the engine, Vaalglass compares with the values saved in the build.
					</p>
					<form
						className="grid"
						onSubmit={run(() =>
							reconcile.mutate({
								build: build.xml,
								...engineInput(options),
								observed: numbers(observed),
								tolerances: numbers(tolerances)
							})
						)}
					>
						<label>
							In-game values
							<textarea
								rows={5}
								value={observed}
								placeholder={'Life = 4210\nFireResist = 75'}
								onChange={event => setObserved(event.target.value)}
							/>
						</label>
						<label>
							Tolerances (default 0.5 each)
							<textarea
								rows={5}
								value={tolerances}
								placeholder="Evasion = 10"
								onChange={event => setTolerances(event.target.value)}
							/>
						</label>
						<div className="actions">
							<button type="submit" disabled={reconcile.isPending}>
								{reconcile.isPending ? 'Checking…' : 'Check values'}
							</button>
							{reconcile.isPending && (
								<button type="button" onClick={reconcile.reset}>
									Cancel
								</button>
							)}
						</div>
					</form>
					{reconcile.error && <p className="error">{reconcile.error.message}</p>}
					{reconciled && (
						<>
							<p>
								Compared with{' '}
								{reconciled.basis === 'calculated' ? 'a fresh calculation' : 'saved build values'}:{' '}
								{reconciled.matches} match, {reconciled.mismatches} differ, {reconciled.unknown}{' '}
								unknown.
							</p>
							{reconciled.engine_error && <p className="error">Engine: {reconciled.engine_error}</p>}
							<div className="overflow-x-auto">
								<table>
									<thead>
										<tr>
											<th>Stat</th>
											<th>In game</th>
											<th>{reconciled.basis === 'calculated' ? 'Recalculated' : 'Saved'}</th>
											<th>Difference</th>
											<th>Result</th>
										</tr>
									</thead>
									<tbody>
										{reconciled.rows.map(row => (
											<tr key={row.stat}>
												<td>{statLabel(row.stat)}</td>
												<td>{format(row.observed)}</td>
												<td>{format(row.expected)}</td>
												<td>
													{format(row.difference)} (± {format(row.tolerance)})
												</td>
												<td
													className={
														row.status === 'mismatch'
															? 'error'
															: row.status === 'unknown'
																? 'muted'
																: ''
													}
												>
													{row.status === 'match'
														? 'Match'
														: row.status === 'mismatch'
															? 'Differs'
															: 'Not calculated'}
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						</>
					)}
				</section>
			)}

			<Formulas />
		</main>
	)
}
