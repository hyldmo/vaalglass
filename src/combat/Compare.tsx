import { type FormEvent, useState } from 'react'
import { Link } from 'react-router'
import { compareBuilds } from '../../workers/src/combat/service'
import { useBuild } from '../lib/build'
import { useCalculation } from './local'

import {
	CalculationOptions,
	DiffTable,
	defaultOptions,
	describeBuild,
	engineInput,
	Notes,
	parseSettings,
	Version
} from './shared'

export function meta() {
	return [
		{ title: 'Compare builds · Vaalglass' },
		{ name: 'description', content: 'Compare gear, supports, passives and configuration changes with PoB2.' }
	]
}

export default function Compare() {
	const { build, baseline, setBaseline } = useBuild()
	const [options, setOptions] = useState(defaultOptions)
	const [candidateConfiguration, setCandidateConfiguration] = useState('')
	const [inputError, setInputError] = useState('')
	const compare = useCalculation(compareBuilds, options, candidateConfiguration)
	const base = baseline ?? build
	const candidate = baseline && build && baseline !== build ? build : null
	const result = compare.data
	const changes = result
		? [
				...result.changes.configuration.map(
					change => `${change.key} · ${change.baseline ?? 'default'} → ${change.candidate ?? 'default'}`
				),
				...result.changes.character.map(change => `${change.field}: ${change.baseline} → ${change.candidate}`),
				...result.changes.items.map(
					item => `${item.slot}: ${item.baseline ?? 'empty'} → ${item.candidate ?? 'empty'}`
				),
				...result.changes.skills.map(
					skill => `Skill ${skill.group}: ${skill.baseline ?? 'none'} → ${skill.candidate ?? 'none'}`
				),
				...(result.changes.nodes_added.length
					? [`${result.changes.nodes_added.length} passive nodes added`]
					: []),
				...(result.changes.nodes_removed.length
					? [`${result.changes.nodes_removed.length} passive nodes removed`]
					: [])
			]
		: []

	function submit(event: FormEvent) {
		event.preventDefault()
		if (!base) return
		setInputError('')
		try {
			const configuration = parseSettings(candidateConfiguration)
			compare.mutate({
				build: base.xml,
				candidate: candidate?.xml,
				...engineInput(options),
				candidate_configuration: Object.keys(configuration).length ? configuration : undefined
			})
		} catch (error) {
			setInputError(error instanceof Error ? error.message : String(error))
		}
	}

	return (
		<main className="page">
			<header>
				<h1>Compare</h1>
				<p className="muted">
					Set a baseline, edit the build, then compare. Without a separate baseline, compare configuration
					changes on the active build.
				</p>
			</header>

			<section className="panel" aria-labelledby="builds">
				<h2 id="builds">Builds</h2>
				{!(build || baseline) && (
					<p className="muted">
						Import a build in the <Link to="/build">build editor</Link> first.
					</p>
				)}
				<dl className="grid">
					<div>
						<dt className="muted">Baseline</dt>
						<dd>{baseline ? describeBuild(baseline) : 'Not set. The active build is used.'}</dd>
					</div>
					<div>
						<dt className="muted">Candidate</dt>
						<dd>{candidate ? describeBuild(candidate) : 'Same build. Only configuration changes.'}</dd>
					</div>
				</dl>
				<div className="actions">
					<button type="button" disabled={!build} onClick={() => setBaseline(build)}>
						Use active build as baseline
					</button>
					<button type="button" disabled={!baseline} onClick={() => setBaseline(null)}>
						Clear baseline
					</button>
				</div>
			</section>

			{base && (
				<form className="panel" onSubmit={submit} aria-labelledby="options">
					<h2 id="options">Calculation</h2>
					<CalculationOptions build={base} options={options} onChange={setOptions} />
					<label>
						Candidate configuration
						<textarea
							rows={3}
							value={candidateConfiguration}
							placeholder="Leave empty to use the same configuration"
							onChange={event => setCandidateConfiguration(event.target.value)}
						/>
					</label>
					<div className="actions">
						<button type="submit" disabled={compare.isPending}>
							{compare.isPending ? 'Comparing…' : 'Compare'}
						</button>
						{compare.isPending && (
							<button type="button" onClick={compare.reset}>
								Cancel
							</button>
						)}
					</div>
					{inputError && <p className="error">{inputError}</p>}
					{compare.error && <p className="error">{compare.error.message}</p>}
				</form>
			)}

			{result && (
				<section className="panel" aria-labelledby="results">
					<h2 id="results">Results</h2>
					{changes.length ? (
						<ul className="list-disc pl-5">
							{changes.map(line => (
								<li key={line}>{line}</li>
							))}
						</ul>
					) : (
						<p className="muted">The builds have the same class, passives, items and skills.</p>
					)}
					{result.calculated ? (
						<>
							<Version version={result.calculated.version} />
							<p className="muted">
								Baseline: {result.calculated.skill.baseline}, set{' '}
								{result.calculated.weapon_set.baseline}. Candidate: {result.calculated.skill.candidate},
								set {result.calculated.weapon_set.candidate}.
							</p>
							<DiffTable caption="Recalculated with PoB2" rows={result.calculated.rows} />
							<Notes title="Assumptions" items={result.calculated.assumptions} />
							<Notes title="Not supported by the engine" items={result.calculated.unsupported} />
						</>
					) : (
						<p className="error">Recalculation unavailable: {result.engine_error}</p>
					)}
					{result.saved.length > 0 && (
						<details open={!result.calculated}>
							<summary>Values saved in the builds, not recalculated</summary>
							<DiffTable caption="Saved in builds" rows={result.saved} />
						</details>
					)}
				</section>
			)}
		</main>
	)
}
