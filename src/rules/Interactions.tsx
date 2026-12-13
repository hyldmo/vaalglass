import { useState } from 'react'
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
	const check = trpc.rules.supports.useQuery(
		{ skill, supports: chosen, revision: gems.data?.snapshot.revision ?? revision },
		{ enabled: Boolean(skill), placeholderData: previous => previous }
	)
	const supports = gems.data?.supports ?? []
	const idFor = (name: string) => supports.find(gem => gem.name.toLowerCase() === name.toLowerCase())?.id ?? name
	const term = search.trim().toLowerCase()
	const candidates = (check.data?.candidates ?? []).filter(
		gem =>
			(show === 'all' || gem.fit === show) &&
			(!term || `${gem.name} ${gem.tags.join(' ')}`.toLowerCase().includes(term))
	)

	function toggle(id: string) {
		setChosen(current => (current.includes(id) ? current.filter(item => item !== id) : [...current, id]))
	}

	return (
		<main className="page">
			<header>
				<h1>Skills and supports</h1>
				<p className="muted">
					Choose a skill, then add supports. Each support shows whether it works with the skill and with the
					supports you already picked.
				</p>
			</header>
			{gems.error && <p className="error">{gems.error.message}</p>}
			<div className="grid">
				<section className="panel" aria-labelledby="setup-title">
					<h2 id="setup-title">Your setup</h2>
					<label>
						Skill
						<select
							value={skill}
							onChange={event => {
								setSkill(event.target.value)
								setChosen([])
							}}
						>
							<option value="">Choose a skill</option>
							{gems.data?.skills.map(gem => (
								<option key={gem.id} value={gem.id}>
									{gem.name}
								</option>
							))}
						</select>
					</label>
					{build && build.skills.length > 0 && (
						<div className="grid gap-2">
							<span className="muted text-sm">From your imported build</span>
							<div className="actions">
								{build.skills.map((group, index) => (
									<button
										// biome-ignore lint/suspicious/noArrayIndexKey: A build can repeat a skill name.
										key={`${group.name}-${index}`}
										type="button"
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
					{check.data?.skill && (
						<p className="muted text-sm">
							Skill types: {check.data.skill.tags.join(', ') || 'none listed'}
						</p>
					)}
					{chosen.length > 0 && (
						<ul className="grid gap-2">
							{(check.data?.supports ?? []).map(gem => (
								<li key={gem.ref} className="flex flex-wrap items-center gap-2">
									<Badge fit={gem.fit} />
									<span className="grow">{gem.name ?? gem.ref}</span>
									<button type="button" onClick={() => toggle(gem.ref)}>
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
					{check.error && <p className="error">{check.error.message}</p>}
					<Snapshot snapshot={check.data?.snapshot ?? gems.data?.snapshot} />
				</section>

				<section className="panel" aria-labelledby="supports-title">
					<h2 id="supports-title">Supports</h2>
					{skill ? (
						<>
							<div className="grid grid-cols-[1fr_auto] gap-2">
								<label>
									Search
									<input
										type="search"
										value={search}
										placeholder="Name or tag"
										onChange={event => setSearch(event.target.value)}
									/>
								</label>
								<label>
									Show
									<select value={show} onChange={event => setShow(event.target.value as Fit | 'all')}>
										<option value="all">All</option>
										{Object.entries(fits).map(([fit, { label }]) => (
											<option key={fit} value={fit}>
												{label}
											</option>
										))}
									</select>
								</label>
							</div>
							<ul className="grid max-h-[36rem] gap-2 overflow-y-auto pr-1" aria-live="polite">
								{candidates.map(gem => (
									<li
										key={gem.id}
										className="flex flex-wrap items-center gap-2 rounded-lg border border-(--outline) p-2"
									>
										<Badge fit={gem.fit} />
										<span className="grow">{gem.name}</span>
										<button
											type="button"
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
								{check.data && candidates.length === 0 && <li className="muted">No supports match.</li>}
							</ul>
						</>
					) : (
						<p className="muted">Choose a skill to see which supports fit it.</p>
					)}
				</section>
			</div>
		</main>
	)
}
