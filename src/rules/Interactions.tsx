import { useEffect, useRef, useState } from 'react'
import type { Fit } from '../../workers/src/rules/validate'
import { useBuild } from '../lib/build'
import { trpc } from '../lib/trpc'
import { Findings, Snapshot } from './shared'

export function meta() {
	return [
		{ title: 'Skills & supports · Vaalglass' },
		{
			name: 'description',
			content: 'Pick a Path of Exile 2 skill and see which supports work with it, conflict or have no effect.'
		}
	]
}

const fits: Record<Fit, { label: string; className: string }> = {
	compatible: { label: 'Works', className: 'bg-emerald-900/60 text-emerald-200' },
	conflict: { label: 'Conflict', className: 'bg-red-900/60 text-red-200' },
	ineffective: { label: 'No effect', className: 'bg-amber-900/60 text-amber-200' },
	unknown: { label: 'Unknown', className: 'bg-zinc-800 text-zinc-300' }
}

function Badge({ fit }: { fit: Fit }) {
	return (
		<span className={`whitespace-nowrap rounded-full px-2 py-0.5 font-semibold text-xs ${fits[fit].className}`}>
			{fits[fit].label}
		</span>
	)
}

export default function Interactions() {
	const { build, revision } = useBuild()
	const gems = trpc.rules.gems.useQuery({ revision })
	const [skill, setSkill] = useState('')
	const [chosen, setChosen] = useState<string[]>([])
	const [search, setSearch] = useState('')
	const [show, setShow] = useState<Fit | 'all'>('all')
	const initialized = useRef(false)

	useEffect(() => {
		if (initialized.current || skill || !gems.data?.skills.length) return
		initialized.current = true
		const supports = gems.data.supports
		const idFor = (name: string) => supports.find(gem => gem.name.toLowerCase() === name.toLowerCase())?.id ?? name
		const mainGroup = build?.skills.find(group => group.name === build.mainSkill?.name) ?? build?.skills[0]
		const matched = mainGroup
			? gems.data.skills.find(item => item.name.toLowerCase() === mainGroup.name.toLowerCase())
			: undefined
		if (mainGroup && matched) {
			setSkill(matched.id)
			setChosen(mainGroup.supports.map(idFor))
		} else {
			setSkill(gems.data.skills[0].id)
		}
	}, [build, gems.data, skill])

	const check = trpc.rules.supports.useQuery(
		{ skill, supports: chosen, revision: gems.data?.snapshot.revision ?? revision },
		{ enabled: Boolean(skill), placeholderData: previous => previous }
	)
	const supports = gems.data?.supports ?? []
	const idFor = (name: string) => supports.find(gem => gem.name.toLowerCase() === name.toLowerCase())?.id ?? name
	const term = search.trim().toLowerCase()
	const allCandidates = check.data?.candidates ?? []
	const counts = {
		all: allCandidates.length,
		compatible: allCandidates.filter(gem => gem.fit === 'compatible').length,
		conflict: allCandidates.filter(gem => gem.fit === 'conflict').length,
		ineffective: allCandidates.filter(gem => gem.fit === 'ineffective').length,
		unknown: allCandidates.filter(gem => gem.fit === 'unknown').length
	}
	const candidates = allCandidates.filter(
		gem =>
			(show === 'all' || gem.fit === show) &&
			(!term || `${gem.name} ${gem.tags.join(' ')}`.toLowerCase().includes(term))
	)

	function toggle(id: string) {
		setChosen(current => (current.includes(id) ? current.filter(item => item !== id) : [...current, id]))
	}

	return (
		<main className="page">
			<h1>Skills and supports</h1>
			{gems.error && (
				<p role="alert" className="error">
					{gems.error.message}
				</p>
			)}
			<div className="grid">
				<section className="panel" aria-labelledby="setup-title">
					<h2 id="setup-title">Setup</h2>
					<label>
						Skill
						<select
							value={skill}
							onChange={event => {
								setSkill(event.target.value)
								setChosen([])
							}}
						>
							<option value="">Select a skill</option>
							{gems.data?.skills.map(gem => (
								<option key={gem.id} value={gem.id}>
									{gem.name}
								</option>
							))}
						</select>
					</label>
					{build && build.skills.length > 0 && (
						<div className="grid gap-2">
							<span className="meta-strip">From build</span>
							<div className="actions">
								{build.skills.map((group, index) => (
									<button
										// biome-ignore lint/suspicious/noArrayIndexKey: A build can repeat a skill name.
										key={`${group.name}-${index}`}
										type="button"
										className="outline-button"
										onClick={() => {
											const gem = gems.data?.skills.find(
												item => item.name.toLowerCase() === group.name.toLowerCase()
											)
											setSkill(gem?.id ?? group.name)
											setChosen(group.supports.map(idFor))
										}}
									>
										{group.name}
									</button>
								))}
							</div>
						</div>
					)}
					{check.data?.skill && check.data.skill.tags.length > 0 && (
						<ul className="chip-row" aria-label="Skill tags">
							{check.data.skill.tags.map(tag => (
								<li key={tag} className="badge">
									{tag}
								</li>
							))}
						</ul>
					)}
					{chosen.length > 0 && (
						<ul className="grid gap-2">
							{(check.data?.supports ?? []).map(gem => (
								<li key={gem.ref} className="flex flex-wrap items-center gap-2">
									<Badge fit={gem.fit} />
									<span className="grow">{gem.name ?? gem.ref}</span>
									<button type="button" className="quiet-button" onClick={() => toggle(gem.ref)}>
										Remove
									</button>
									{gem.reasons.length > 0 && (
										<small className="muted w-full">{gem.reasons.join(' ')}</small>
									)}
								</li>
							))}
						</ul>
					)}
					{check.data && <Findings findings={check.data.findings} skipped={check.data.skipped} />}
					{check.error && (
						<p role="alert" className="error">
							{check.error.message}
						</p>
					)}
					<Snapshot snapshot={check.data?.snapshot ?? gems.data?.snapshot} />
				</section>

				<section className="panel" aria-labelledby="supports-title">
					<h2 id="supports-title">Supports</h2>
					{skill && (
						<>
							<label>
								Filter
								<input
									type="search"
									value={search}
									placeholder="Name or tag"
									onChange={event => setSearch(event.target.value)}
								/>
							</label>
							<div className="pill-group" role="group" aria-label="Compatibility filter">
								<button
									type="button"
									className={show === 'all' ? 'pill pill-active' : 'pill'}
									aria-pressed={show === 'all'}
									onClick={() => setShow('all')}
								>
									All ({counts.all})
								</button>
								{(Object.entries(fits) as [Fit, { label: string }][]).map(([fit, { label }]) => (
									<button
										key={fit}
										type="button"
										className={show === fit ? 'pill pill-active' : 'pill'}
										aria-pressed={show === fit}
										onClick={() => setShow(fit)}
									>
										{label} ({counts[fit]})
									</button>
								))}
							</div>
							<ul className="grid max-h-[36rem] gap-2 overflow-y-auto pr-1" aria-live="polite">
								{candidates.map(gem => (
									<li
										key={gem.id}
										className="flex flex-wrap items-center gap-2 border border-(--outline) bg-(--field) p-2.5"
									>
										<Badge fit={gem.fit} />
										<span className="grow">{gem.name}</span>
										<button
											type="button"
											className={
												chosen.includes(gem.id)
													? 'compact-button quiet-button'
													: 'compact-button outline-button'
											}
											aria-pressed={chosen.includes(gem.id)}
											disabled={!chosen.includes(gem.id) && chosen.length >= 12}
											onClick={() => toggle(gem.id)}
										>
											{chosen.includes(gem.id) ? 'Remove' : 'Add'}
										</button>
										{gem.reasons.length > 0 && (
											<small className="muted w-full">{gem.reasons.join(' ')}</small>
										)}
									</li>
								))}
								{check.data && candidates.length === 0 && (
									<li className="muted">No matching supports</li>
								)}
							</ul>
						</>
					)}
				</section>
			</div>
		</main>
	)
}
