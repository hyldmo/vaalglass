import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { activeWeaponSets } from '../../workers/src/rules/validate'
import { describeBuild } from '../combat/shared'
import { useBuild } from '../lib/build'
import { trpc } from '../lib/trpc'
import { Findings, Snapshot } from './shared'

export function meta() {
	return [
		{ title: 'Passive tree · Vaalglass' },
		{
			name: 'description',
			content: 'Check Path of Exile 2 passive allocations, find legal paths and nearby notables.'
		}
	]
}

const colors = {
	edge: '#3b3542',
	node: '#5b5363',
	allocated: '#dcc7fa',
	path: '#f5b84b',
	loose: '#ff7b84',
	nearby: '#6ee7b7'
}

export default function Tree() {
	const { build, revision } = useBuild()
	const graph = trpc.rules.graph.useQuery({ revision })
	const analysis = trpc.rules.tree.useMutation()
	const { mutate } = analysis
	const [chosenClass, setChosenClass] = useState('')
	const [weapon, setWeapon] = useState('')
	const [target, setTarget] = useState('')
	const [search, setSearch] = useState('')

	const nodes = graph.data?.nodes
	const view = useMemo(() => {
		const list = nodes ?? []
		const byId = new Map(list.map(node => [node.id, node]))
		const xs = list.map(node => node.x)
		const ys = list.map(node => node.y)
		const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
		const size = Math.max(maxX - minX, maxY - minY, 1)
		const pad = size * 0.05
		return {
			byId,
			unit: size / 300,
			box: `${minX - pad} ${minY - pad} ${maxX - minX + pad * 2} ${maxY - minY + pad * 2}`,
			edges: list.flatMap(node =>
				node.neighbors.filter(id => id > node.id).map(id => [node, byId.get(id)!] as const)
			),
			classes: [...new Set(list.flatMap(node => (node.start && !node.ascendancy ? node.classes : [])))],
			named: list.filter(node => node.kind !== 'node' || node.type === 'socket')
		}
	}, [nodes])

	const className = build?.className ?? (chosenClass || view.classes[0] || '')
	const weaponSetKeys = Object.keys(build ? (activeWeaponSets(build) ?? {}) : {})

	useEffect(() => {
		if (!className) return
		const sets = build && activeWeaponSets(build)
		const exclusive = new Set(Object.values(sets ?? {}).flat())
		const allocated = build?.nodes ?? []
		mutate({
			nodes:
				weapon && sets ? allocated.filter(id => !exclusive.has(id) || sets[weapon]?.includes(id)) : allocated,
			class_name: className,
			ascendancy: build?.ascendancy || undefined,
			tree_version: build?.treeVersion || undefined,
			weapon_sets: weapon ? undefined : (sets ?? undefined),
			revision: graph.data?.snapshot.revision,
			target: target || undefined
		})
	}, [build, className, target, mutate, weapon, graph.data?.snapshot.revision])

	const result = analysis.data
	const connected = new Set(result?.connected)
	const path = new Set(result?.path)
	const loose = new Set(result?.disconnected)
	const nearby = new Set(result?.nearby.map(node => node.id))
	const fill = (id: string) =>
		path.has(id)
			? colors.path
			: loose.has(id)
				? colors.loose
				: connected.has(id) || build?.nodes.includes(id)
					? colors.allocated
					: nearby.has(id)
						? colors.nearby
						: colors.node
	const name = (id: string) => view.byId.get(id)?.name ?? id

	function selectTarget(id: string) {
		setTarget(id)
		setSearch(id ? name(id) : '')
	}

	function pick(value: string) {
		setSearch(value)
		const node = view.named.find(item => item.name.toLowerCase() === value.trim().toLowerCase())
		if (node) setTarget(node.id)
		else if (!value.trim()) setTarget('')
	}

	return (
		<main className="page">
			<h1>Passive tree</h1>
			{graph.error && (
				<p role="alert" className="error">
					{graph.error.message}
				</p>
			)}
			{graph.data && !graph.data.nodes.length && <p className="muted">No passive tree data in this catalog.</p>}
			<div className="grid lg:grid-cols-[2fr_1fr]">
				<section className="panel" aria-labelledby="map-title">
					<div className="table-head">
						<h2 id="map-title">Map</h2>
						{build ? (
							<span className="badge badge-gold">{describeBuild(build)}</span>
						) : (
							<Link to="/build">Import build →</Link>
						)}
					</div>
					<div className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
						{!build && (
							<label>
								Class
								<select value={className} onChange={event => setChosenClass(event.target.value)}>
									{view.classes.map(item => (
										<option key={item}>{item}</option>
									))}
								</select>
							</label>
						)}
						{weaponSetKeys.length > 0 && (
							<label>
								Weapon set
								<select value={weapon} onChange={e => setWeapon(e.target.value)}>
									<option value="">Shared</option>
									{weaponSetKeys.map(id => (
										<option key={id} value={id}>
											Set {id}
										</option>
									))}
								</select>
							</label>
						)}
						<label>
							Target node
							<input
								type="search"
								list="passive-names"
								value={search}
								placeholder="Notable, keystone or socket"
								onChange={event => pick(event.target.value)}
							/>
							<datalist id="passive-names">
								{[...new Set(view.named.map(node => node.name))].map(item => (
									<option key={item} value={item} />
								))}
							</datalist>
						</label>
					</div>
					{nodes && nodes.length > 0 && (
						<svg
							viewBox={view.box}
							className="aspect-square w-full border border-(--outline) bg-[#0c0907]"
							role="group"
							aria-label="Passive tree map"
						>
							{view.edges.map(([a, b]) => (
								<line
									key={`${a.id}-${b.id}`}
									x1={a.x}
									y1={a.y}
									x2={b.x}
									y2={b.y}
									stroke={
										path.has(a.id) || path.has(b.id)
											? colors.path
											: connected.has(a.id) && connected.has(b.id)
												? colors.allocated
												: colors.edge
									}
									strokeWidth={view.unit * 0.6}
								/>
							))}
							{nodes.map(node => {
								const major = node.kind !== 'node' || node.type === 'socket'
								return (
									<circle
										key={node.id}
										cx={node.x}
										cy={node.y}
										r={view.unit * (node.kind === 'keystone' ? 3 : major ? 2.2 : 1.3)}
										fill={fill(node.id)}
										stroke={node.id === target ? '#fff' : 'none'}
										strokeWidth={view.unit * 0.8}
										role="button"
										tabIndex={major ? 0 : -1}
										aria-label={`${node.name}, ${node.type}`}
										className="cursor-pointer"
										onClick={() => selectTarget(node.id)}
										onKeyDown={event => {
											if (event.key === 'Enter' || event.key === ' ') {
												event.preventDefault()
												selectTarget(node.id)
											}
										}}
									>
										<title>{[node.name, ...node.stats].join('\n')}</title>
									</circle>
								)
							})}
						</svg>
					)}
					<ul className="muted flex flex-wrap gap-x-4 gap-y-1 text-sm">
						{(
							[
								['allocated', 'Allocated'],
								['path', 'Path'],
								['nearby', 'Nearby'],
								['loose', 'Disconnected']
							] as const
						).map(([key, label]) => (
							<li key={key} className="flex items-center gap-1.5">
								<span
									className="inline-block size-3 rounded-full"
									style={{ background: colors[key] }}
								/>
								{label}
							</li>
						))}
					</ul>
					<Snapshot snapshot={graph.data?.snapshot} />
				</section>

				<section className="panel" aria-labelledby="analysis-title" aria-live="polite">
					<h2 id="analysis-title">Analysis</h2>
					{analysis.error && (
						<p role="alert" className="error">
							{analysis.error.message}
						</p>
					)}
					{result && (
						<>
							{build && (
								<div className="chip-row">
									<span className="badge">{result.connected.length} connected</span>
									{result.disconnected.length > 0 && (
										<span className="badge badge-neg">
											{result.disconnected.length} disconnected
										</span>
									)}
								</div>
							)}
							{target && (
								<div className="grid gap-1.5">
									<div className="table-head">
										<h3>{name(target)}</h3>
										<button type="button" className="quiet-button" onClick={() => selectTarget('')}>
											Clear
										</button>
									</div>
									{result.path === null ? (
										<p className="muted">Unreachable</p>
									) : result.path.length === 0 ? (
										<p className="muted">Allocated</p>
									) : (
										<p>
											<strong>
												{result.cost} pt{result.cost === 1 ? '' : 's'}
											</strong>{' '}
											· {result.path.map(name).join(' → ')}
										</p>
									)}
								</div>
							)}
							<div className="grid gap-2">
								<h3>Nearby notables</h3>
								{result.nearby.length ? (
									<ul className="grid gap-1">
										{result.nearby.map(node => (
											<li key={node.id}>
												<button
													type="button"
													className={
														target === node.id
															? 'result-row result-row-active w-full'
															: 'result-row w-full'
													}
													onClick={() => selectTarget(node.id)}
												>
													<span>
														{node.name}
														{node.kind === 'keystone' && (
															<span className="muted"> · keystone</span>
														)}
													</span>
													<span className="muted num">
														{node.cost} pt{node.cost === 1 ? '' : 's'}
													</span>
												</button>
											</li>
										))}
									</ul>
								) : (
									<p className="muted">None nearby</p>
								)}
							</div>
							<Findings findings={result.findings} skipped={result.skipped} />
						</>
					)}
				</section>
			</div>
		</main>
	)
}
