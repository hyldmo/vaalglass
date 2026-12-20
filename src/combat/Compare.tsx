import { ArrowLeftRight, Pencil, Pin, Upload, X } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import type { NormalizedBuild } from '../../workers/src/build'
import { compareBuilds } from '../../workers/src/combat/service'
import { BuildImport } from '../build/Import'
import { useBuild } from '../lib/build'
import { Badge, badgeClass } from '../ui/badge'
import { Button, buttonClass } from '../ui/button'
import { cn } from '../ui/cn'
import { Page } from '../ui/page'
import { Panel, panelClass } from '../ui/panel'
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
		<div className="slot-meta grid gap-1">
			<strong className="slot-title text-ink [font:500_1.05rem_var(--font-serif)]">{describeBuild(build)}</strong>
			<span className="muted text-muted">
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
		<Page>
			<h1>Compare</h1>

			<Panel aria-label="Builds">
				<div className="compare-slots grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-stretch gap-[14px] max-[760px]:grid-cols-[minmax(0,1fr)]">
					<div className="slot-card grid content-start gap-3 border border-outline border-solid bg-field p-[18px] [&_.outline-button]:min-h-9 [&_.outline-button]:px-3 [&_.outline-button]:py-[6px] [&_.outline-button]:text-[0.9rem]">
						<div className="slot-head flex items-center justify-between gap-[10px]">
							<h2>Baseline</h2>
							{baseline ? <Badge>Pinned</Badge> : build ? <Badge>Active</Badge> : null}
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
										<Button type="button" variant="outline" onClick={() => setBaseline(build)}>
											<Pin size={15} aria-hidden="true" /> Pin snapshot
										</Button>
									)}
									<Button type="button" variant="quiet" onClick={() => setImporting('baseline')}>
										<Upload size={15} aria-hidden="true" /> Replace
									</Button>
									{baseline && (
										<Button
											type="button"
											variant="quiet"
											aria-label="Clear baseline"
											onClick={() => setBaseline(null)}
										>
											<X size={15} aria-hidden="true" /> Clear
										</Button>
									)}
								</div>
							</>
						)}
					</div>

					<Button
						type="button"
						variant="outline"
						className="swap-button self-center! max-[760px]:justify-self-center! min-h-[42px]! w-[42px]! p-0!"
						disabled={!distinct}
						aria-label="Swap baseline and candidate"
						onClick={swapBuilds}
					>
						<ArrowLeftRight size={17} aria-hidden="true" />
					</Button>

					<div className="slot-card grid content-start gap-3 border border-outline border-solid bg-field p-[18px] [&_.outline-button]:min-h-9 [&_.outline-button]:px-3 [&_.outline-button]:py-[6px] [&_.outline-button]:text-[0.9rem]">
						<div className="slot-head flex items-center justify-between gap-[10px]">
							<h2>Candidate</h2>
							{distinct ? (
								<Badge className="badge-gold">Active</Badge>
							) : base ? (
								<Badge>Same build</Badge>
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
										<Button
											type="button"
											variant="outline"
											onClick={() => {
												setBaseline(build)
												navigate('/build')
											}}
										>
											<Pencil size={15} aria-hidden="true" /> Pin & edit
										</Button>
									) : (
										<Link to="/build" className={buttonClass.outline}>
											<Pencil size={15} aria-hidden="true" /> Edit build
										</Link>
									)}
									<Button type="button" variant="quiet" onClick={() => setImporting('candidate')}>
										<Upload size={15} aria-hidden="true" /> Replace
									</Button>
								</div>
							</>
						)}
					</div>
				</div>

				{liveDiff.length > 0 && (
					<ul className="chip-row flex flex-wrap items-center gap-1.5" aria-label="Pending build differences">
						{liveDiff.map(tag => (
							<li key={tag} className={cn(badgeClass, 'badge-gold')}>
								{tag}
							</li>
						))}
					</ul>
				)}
			</Panel>

			{base && (
				<form className={panelClass} onSubmit={submit} aria-label="Calculation">
					<CalculationOptions build={base} options={options} onChange={setOptions} showConfig={false} />
					<details open={!distinct || configCount > 0 || undefined}>
						<summary>Configuration overrides{configCount > 0 ? ` (${configCount})` : ''}</summary>
						<div className="config-compare mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,280px),1fr))] gap-[18px] border-t border-t-outline border-solid pt-3">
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
						<Button type="submit" variant="primary" disabled={compare.isPending}>
							{compare.isPending ? 'Comparing…' : 'Compare'}
						</Button>
						{compare.isPending && (
							<Button type="button" variant="outline" onClick={compare.reset}>
								Cancel
							</Button>
						)}
					</div>
					{compare.error && (
						<p role="alert" className="error text-[#ffb0a7]">
							{compare.error.message}
						</p>
					)}
				</form>
			)}

			{result && (
				<Panel aria-labelledby="results">
					<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
						<h2 id="results">Results</h2>
						{result.calculated && <Version version={result.calculated.version} />}
					</div>
					{changes.length > 0 ? (
						<div className="chip-row flex flex-wrap items-center gap-1.5">
							{changes.map(line => (
								<Badge key={line}>{line}</Badge>
							))}
						</div>
					) : (
						<p className="muted text-muted">No differences</p>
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
						<p role="alert" className="error text-[#ffb0a7]">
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
				</Panel>
			)}
		</Page>
	)
}
