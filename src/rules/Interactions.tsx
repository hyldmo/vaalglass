import { useEffect, useRef, useState } from 'react'
import type { Fit } from '../../workers/src/rules/validate'
import { useBuild } from '../lib/build'
import { trpc } from '../lib/trpc'
import { badgeClass } from '../ui/badge'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Page } from '../ui/page'
import { Panel } from '../ui/panel'
import { Select } from '../ui/select'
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

function FitBadge({ fit }: { fit: Fit }) {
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
		<Page>
			<h1>Skills and supports</h1>
			{gems.error && (
				<p role="alert" className="error text-[#ffb0a7]">
					{gems.error.message}
				</p>
			)}
			<div className="grid">
				<Panel aria-labelledby="setup-title">
					<h2 id="setup-title">Setup</h2>
					<Select
						label="Skill"
						value={skill}
						onChange={next => {
							setSkill(next)
							setChosen([])
						}}
						options={[
							{ value: '', label: 'Select a skill' },
							...(gems.data?.skills.map(gem => ({ value: gem.id, label: gem.name })) ?? [])
						]}
					/>
					{build && build.skills.length > 0 && (
						<div className="grid gap-2">
							<span className="meta-strip text-[0.84rem] text-muted">From build</span>
							<div className="actions">
								{build.skills.map((group, index) => (
									<Button
										// biome-ignore lint/suspicious/noArrayIndexKey: A build can repeat a skill name.
										key={`${group.name}-${index}`}
										type="button"
										variant="outline"
										onClick={() => {
											const gem = gems.data?.skills.find(
												item => item.name.toLowerCase() === group.name.toLowerCase()
											)
											setSkill(gem?.id ?? group.name)
											setChosen(group.supports.map(idFor))
										}}
									>
										{group.name}
									</Button>
								))}
							</div>
						</div>
					)}
					{check.data?.skill && check.data.skill.tags.length > 0 && (
						<ul className="chip-row flex flex-wrap items-center gap-1.5" aria-label="Skill tags">
							{check.data.skill.tags.map(tag => (
								<li key={tag} className={badgeClass}>
									{tag}
								</li>
							))}
						</ul>
					)}
					{chosen.length > 0 && (
						<ul className="grid gap-2">
							{(check.data?.supports ?? []).map(gem => (
								<li key={gem.ref} className="flex flex-wrap items-center gap-2">
									<FitBadge fit={gem.fit} />
									<span className="grow">{gem.name ?? gem.ref}</span>
									<Button type="button" variant="quiet" onClick={() => toggle(gem.ref)}>
										Remove
									</Button>
									{gem.reasons.length > 0 && (
										<small className="muted w-full text-muted">{gem.reasons.join(' ')}</small>
									)}
								</li>
							))}
						</ul>
					)}
					{check.data && <Findings findings={check.data.findings} skipped={check.data.skipped} />}
					{check.error && (
						<p role="alert" className="error text-[#ffb0a7]">
							{check.error.message}
						</p>
					)}
					<Snapshot snapshot={check.data?.snapshot ?? gems.data?.snapshot} />
				</Panel>

				<Panel aria-labelledby="supports-title">
					<h2 id="supports-title">Supports</h2>
					{skill && (
						<>
							<label>
								Filter
								<Input
									type="search"
									value={search}
									placeholder="Name or tag"
									onChange={event => setSearch(event.target.value)}
								/>
							</label>
							<div
								className="pill-group flex flex-wrap gap-1.5"
								role="group"
								aria-label="Compatibility filter"
							>
								<button
									type="button"
									className={
										show === 'all'
											? 'pill pill-active border border-outline border-solid bg-field px-[11px] py-[5px] text-[0.82rem] text-muted [transition:border-color_140ms,color_140ms,background_140ms] hover:border-gold-dim hover:text-ink [&.pill-active]:border-gold [&.pill-active]:bg-[#26180f] [&.pill-active]:text-gold-hi'
											: 'pill border border-outline border-solid bg-field px-[11px] py-[5px] text-[0.82rem] text-muted [transition:border-color_140ms,color_140ms,background_140ms] hover:border-gold-dim hover:text-ink [&.pill-active]:border-gold [&.pill-active]:bg-[#26180f] [&.pill-active]:text-gold-hi'
									}
									aria-pressed={show === 'all'}
									onClick={() => setShow('all')}
								>
									All ({counts.all})
								</button>
								{(Object.entries(fits) as [Fit, { label: string }][]).map(([fit, { label }]) => (
									<button
										key={fit}
										type="button"
										className={
											show === fit
												? 'pill pill-active border border-outline border-solid bg-field px-[11px] py-[5px] text-[0.82rem] text-muted [transition:border-color_140ms,color_140ms,background_140ms] hover:border-gold-dim hover:text-ink [&.pill-active]:border-gold [&.pill-active]:bg-[#26180f] [&.pill-active]:text-gold-hi'
												: 'pill border border-outline border-solid bg-field px-[11px] py-[5px] text-[0.82rem] text-muted [transition:border-color_140ms,color_140ms,background_140ms] hover:border-gold-dim hover:text-ink [&.pill-active]:border-gold [&.pill-active]:bg-[#26180f] [&.pill-active]:text-gold-hi'
										}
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
										className="flex flex-wrap items-center gap-2 border border-outline bg-field p-2.5"
									>
										<FitBadge fit={gem.fit} />
										<span className="grow">{gem.name}</span>
										<button
											type="button"
											className={
												chosen.includes(gem.id)
													? 'compact-button quiet-button inline-flex min-h-8! min-h-9 items-center justify-center gap-2 whitespace-nowrap px-[11px]! px-[9px] py-1! py-[7px] text-[#c9bfae] text-[0.86rem]! text-[0.9rem] leading-[1.2] hover:bg-[#1d140e] hover:text-ink'
													: 'compact-button inline-flex min-h-10 min-h-8! items-center justify-center gap-2 whitespace-nowrap border border-gold-dim border-solid bg-[#120d0a] px-4 px-[11px]! py-1! py-2 text-[0.86rem]! text-[1rem] text-ink leading-[1.2] outline-button [font-family:var(--font-serif)] hover:border-gold hover:bg-[#1d140e]'
											}
											aria-pressed={chosen.includes(gem.id)}
											disabled={!chosen.includes(gem.id) && chosen.length >= 12}
											onClick={() => toggle(gem.id)}
										>
											{chosen.includes(gem.id) ? 'Remove' : 'Add'}
										</button>
										{gem.reasons.length > 0 && (
											<small className="muted w-full text-muted">{gem.reasons.join(' ')}</small>
										)}
									</li>
								))}
								{check.data && candidates.length === 0 && (
									<li className="muted text-muted">No matching supports</li>
								)}
							</ul>
						</>
					)}
				</Panel>
			</div>
		</Page>
	)
}
