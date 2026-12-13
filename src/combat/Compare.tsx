import { ArrowLeftRight, Pencil, Pin, Upload, X } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import type { NormalizedBuild } from '../../workers/src/build'
import { compareBuilds } from '../../workers/src/combat/service'
import { BuildImport } from '../build/Import'
import { useBuild } from '../lib/build'
import { useCalculation } from './local'
import {
	CalculationOptions,
	ConfigOverrides,
	type ConfigRow,
	DiffTable,
	defaultOptions,
	describeBuild,
	engineInput,
	Notes,
	rowsToSettings,
	summarizeBuildChanges,
	Version
} from './shared'

export function meta() {
	return [
		{ title: 'Compare builds · Vaalglass' },
		{ name: 'description', content: 'Compare gear, supports, passives and configuration changes with PoB2.' }
	]
}

const count = (n: number, singular: string, plural = `${singular}s`) => `${n} ${n === 1 ? singular : plural}`

function BuildMeta({ build }: { build: NormalizedBuild }) {
	return (
		<div className="slot-meta">
			<strong className="slot-title">{describeBuild(build)}</strong>
			<span className="muted">
				{count(build.nodes.length, 'passive')} · {count(build.items.length, 'item')} ·{' '}
				{count(build.skills.length, 'skill')}
			</span>
		</div>
	)
}

export default function Compare() {
	const navigate = useNavigate()
	const { build, setBuild, baseline, setBaseline } = useBuild()
	const [options, setOptions] = useState(defaultOptions)
	const [candidateConfig, setCandidateConfig] = useState<ConfigRow[]>([])
	const [importing, setImporting] = useState<'baseline' | 'candidate' | null>(null)
	const candidateKey = JSON.stringify(candidateConfig)
	const compare = useCalculation(compareBuilds, options, candidateKey)

	const base = baseline ?? build
	const distinct = Boolean(baseline && build && baseline.xml !== build.xml)
	const candidate = distinct ? build : null
	const liveDiff = baseline && build && distinct ? summarizeBuildChanges(baseline, build) : []
	const result = compare.data
	const configCount =
		options.configuration.filter(row => row.name.trim()).length +
		candidateConfig.filter(row => row.name.trim()).length

	const changes = result
		? [
				...result.changes.configuration.map(
					change => `${change.key}: ${change.baseline ?? 'default'} → ${change.candidate ?? 'default'}`
				),
				...result.changes.character.map(change => `${change.field}: ${change.baseline} → ${change.candidate}`),
				...result.changes.items.map(
					item => `${item.slot}: ${item.baseline ?? 'empty'} → ${item.candidate ?? 'empty'}`
				),
				...result.changes.skills.map(
					skill => `Skill ${skill.group}: ${skill.baseline ?? 'none'} → ${skill.candidate ?? 'none'}`
				),
				...(result.changes.nodes_added.length ? [`+${result.changes.nodes_added.length} passives`] : []),
				...(result.changes.nodes_removed.length ? [`−${result.changes.nodes_removed.length} passives`] : [])
			]
		: []

	function submit(event: FormEvent) {
		event.preventDefault()
		if (!base) return
		const candidateSettings = rowsToSettings(candidateConfig)
		compare.mutate({
			build: base.xml,
			candidate: candidate?.xml,
			...engineInput(options),
			candidate_configuration: Object.keys(candidateSettings).length ? candidateSettings : undefined
		})
	}

	function swapBuilds() {
		if (!(baseline && build) || baseline.xml === build.xml) return
		const prevBaseline = baseline
		setBaseline(build)
		setBuild(prevBaseline)
	}

	return (
		<main className="page">
			<h1>Compare</h1>

			<section className="panel" aria-label="Builds">
				<div className="compare-slots">
					<div className="slot-card">
						<div className="slot-head">
							<h2>Baseline</h2>
							{baseline ? (
								<span className="badge">Pinned</span>
							) : build ? (
								<span className="badge">Active</span>
							) : null}
						</div>

						{importing === 'baseline' || !(baseline || build) ? (
							<BuildImport
								compact
								primaryLabel="Load baseline"
								onImport={imported => {
									setBaseline(imported)
									setImporting(null)
								}}
								onCancel={base ? () => setImporting(null) : undefined}
							/>
						) : (
							<>
								{base && <BuildMeta build={base} />}
								<div className="actions">
									{!baseline && build && (
										<button
											type="button"
											className="outline-button"
											onClick={() => setBaseline(build)}
										>
											<Pin size={15} aria-hidden="true" /> Pin snapshot
										</button>
									)}
									<button
										type="button"
										className="quiet-button"
										onClick={() => setImporting('baseline')}
									>
										<Upload size={15} aria-hidden="true" /> Replace
									</button>
									{baseline && (
										<button
											type="button"
											className="quiet-button"
											aria-label="Clear baseline"
											onClick={() => setBaseline(null)}
										>
											<X size={15} aria-hidden="true" /> Clear
										</button>
									)}
								</div>
							</>
						)}
					</div>

					<button
						type="button"
						className="swap-button outline-button"
						disabled={!distinct}
						aria-label="Swap baseline and candidate"
						onClick={swapBuilds}
					>
						<ArrowLeftRight size={17} aria-hidden="true" />
					</button>

					<div className="slot-card">
						<div className="slot-head">
							<h2>Candidate</h2>
							{distinct ? (
								<span className="badge badge-gold">Active</span>
							) : base ? (
								<span className="badge">Same build</span>
							) : null}
						</div>

						{importing === 'candidate' || !build ? (
							<BuildImport
								compact
								primaryLabel="Load candidate"
								onImport={imported => {
									if (!baseline && build) setBaseline(build)
									setBuild(imported)
									setImporting(null)
								}}
								onCancel={build ? () => setImporting(null) : undefined}
							/>
						) : (
							<>
								<BuildMeta build={build} />
								<div className="actions">
									{!baseline ? (
										<button
											type="button"
											className="outline-button"
											onClick={() => {
												setBaseline(build)
												navigate('/build')
											}}
										>
											<Pencil size={15} aria-hidden="true" /> Pin & edit
										</button>
									) : (
										<Link to="/build" className="outline-button">
											<Pencil size={15} aria-hidden="true" /> Edit build
										</Link>
									)}
									<button
										type="button"
										className="quiet-button"
										onClick={() => setImporting('candidate')}
									>
										<Upload size={15} aria-hidden="true" /> Replace
									</button>
								</div>
							</>
						)}
					</div>
				</div>

				{liveDiff.length > 0 && (
					<ul className="chip-row" aria-label="Pending build differences">
						{liveDiff.map(tag => (
							<li key={tag} className="badge badge-gold">
								{tag}
							</li>
						))}
					</ul>
				)}
			</section>

			{base && (
				<form className="panel" onSubmit={submit} aria-label="Calculation">
					<CalculationOptions build={base} options={options} onChange={setOptions} showConfig={false} />
					<details open={!distinct || configCount > 0 || undefined}>
						<summary>Configuration overrides{configCount > 0 ? ` (${configCount})` : ''}</summary>
						<div className="config-compare">
							<ConfigOverrides
								label="Baseline config"
								rows={options.configuration}
								build={base}
								onChange={configuration => setOptions({ ...options, configuration })}
							/>
							<ConfigOverrides
								label="Candidate config"
								rows={candidateConfig}
								build={candidate ?? base}
								onChange={setCandidateConfig}
							/>
						</div>
					</details>
					<div className="actions">
						<button type="submit" className="primary-button" disabled={compare.isPending}>
							{compare.isPending ? 'Comparing…' : 'Compare'}
						</button>
						{compare.isPending && (
							<button type="button" className="outline-button" onClick={compare.reset}>
								Cancel
							</button>
						)}
					</div>
					{compare.error && (
						<p role="alert" className="error">
							{compare.error.message}
						</p>
					)}
				</form>
			)}

			{result && (
				<section className="panel" aria-labelledby="results">
					<div className="table-head">
						<h2 id="results">Results</h2>
						{result.calculated && <Version version={result.calculated.version} />}
					</div>
					{changes.length > 0 ? (
						<div className="chip-row">
							{changes.map(line => (
								<span key={line} className="badge">
									{line}
								</span>
							))}
						</div>
					) : (
						<p className="muted">No differences</p>
					)}
					{result.calculated ? (
						<>
							<DiffTable
								baselineLabel={`${result.calculated.skill.baseline} · Set ${result.calculated.weapon_set.baseline}`}
								candidateLabel={`${result.calculated.skill.candidate} · Set ${result.calculated.weapon_set.candidate}`}
								rows={result.calculated.rows}
							/>
							<Notes title="Assumptions" items={result.calculated.assumptions} />
							<Notes title="Engine limits" items={result.calculated.unsupported} />
						</>
					) : (
						<p role="alert" className="error">
							{result.engine_error}
						</p>
					)}
					{result.saved.length > 0 && (
						<details open={!result.calculated || undefined}>
							<summary>Saved build stats</summary>
							<div className="mt-3">
								<DiffTable rows={result.saved} />
							</div>
						</details>
					)}
				</section>
			)}
		</main>
	)
}
