import type { inferRouterOutputs } from '@trpc/server'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import type { AppRouter } from '../../workers/src/router'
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

type GraphNode = inferRouterOutputs<AppRouter>['rules']['graph']['nodes'][number]
/** Square view box: left, top, side, in tree coordinates. */
type Box = [number, number, number]
type Marks = { connected: Set<string>; path: Set<string>; loose: Set<string>; nearby: Set<string> }

function layout(list: GraphNode[]) {
	const byId = new Map(list.map(node => [node.id, node]))
	const xs = list.map(node => node.x)
	const ys = list.map(node => node.y)
	const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
	const side = Math.max(maxX - minX, maxY - minY, 1) * 1.1
	// Ascendancy trees sit outside the main tree, so links to their class start would cross the whole map.
	const edges = list.flatMap(node =>
		node.neighbors.flatMap(id => {
			const other = byId.get(id)
			return id > node.id && other && !other.ascendancy === !node.ascendancy ? [[node, other] as const] : []
		})
	)
	const lengths = edges.map(([a, b]) => Math.hypot(a.x - b.x, a.y - b.y)).sort((a, b) => a - b)
	return {
		list,
		byId,
		// Size nodes by their spacing, so a full tree stays readable when zoomed in.
		unit: (lengths[lengths.length >> 1] || side / 30) / 10,
		full: [(minX + maxX - side) / 2, (minY + maxY - side) / 2, side] as Box,
		edges,
		classes: [...new Set(list.flatMap(node => (node.start && !node.ascendancy ? node.classes : [])))],
		named: list.filter(node => node.kind !== 'node' || node.type === 'socket')
	}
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
	const view = useMemo(() => layout(nodes ?? []), [nodes])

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
	const marks = useMemo(
		() => ({
			connected: new Set(result?.connected),
			path: new Set(result?.path),
			loose: new Set(result?.disconnected),
			nearby: new Set(result?.nearby.map(node => node.id))
		}),
		[result]
	)
	const name = (id: string) => view.byId.get(id)?.name ?? id

	const selectTarget = useCallback(
		(id: string) => {
			setTarget(id)
			setSearch(id ? (view.byId.get(id)?.name ?? id) : '')
		},
		[view]
	)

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
						<PassiveMap
							view={view}
							marks={marks}
							allocated={build?.nodes}
							target={target}
							onSelect={selectTarget}
						/>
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

function show(svg: SVGSVGElement | null, camera: { current: Box }, box: Box) {
	camera.current = box
	svg?.setAttribute('viewBox', `${box[0]} ${box[1]} ${box[2]} ${box[2]}`)
}

/** Scale a box around a point and keep its side between min and max. */
function zoom([x, y, side]: Box, factor: number, [px, py]: [number, number], min: number, max: number): Box {
	const next = Math.min(max, Math.max(min, side * factor))
	const k = next / side
	return [px - (px - x) * k, py - (py - y) * k, next]
}

/** Closest zoom shows a few dozen nodes. Farthest shows the whole tree with a margin. */
const limits = (view: ReturnType<typeof layout>) => [view.unit * 60, view.full[2] * 1.5] as const

function point(svg: SVGSVGElement, [x, y, side]: Box, event: { clientX: number; clientY: number }): [number, number] {
	const rect = svg.getBoundingClientRect()
	return [
		x + ((event.clientX - rect.left) / rect.width) * side,
		y + ((event.clientY - rect.top) / rect.height) * side
	]
}

const PassiveMap = memo(function PassiveMap({
	view,
	marks,
	allocated,
	target,
	onSelect
}: {
	view: ReturnType<typeof layout>
	marks: Marks
	allocated?: string[]
	target: string
	onSelect: (id: string) => void
}) {
	const svg = useRef<SVGSVGElement>(null)
	const camera = useRef<Box>(view.full)
	const drag = useRef({ x: 0, y: 0, box: view.full, moved: false })

	useLayoutEffect(() => show(svg.current, camera, view.full), [view])

	// Frame the highlighted nodes whenever the analysis changes.
	useEffect(() => {
		const points = [...marks.path, ...marks.connected, ...marks.loose, ...marks.nearby].flatMap(
			id => view.byId.get(id) ?? []
		)
		if (!points.length) return
		const xs = points.map(node => node.x)
		const ys = points.map(node => node.y)
		const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
		const side = Math.min(view.full[2], Math.max(maxX - minX, maxY - minY, view.unit * 200) * 1.2)
		show(svg.current, camera, [(minX + maxX - side) / 2, (minY + maxY - side) / 2, side])
	}, [marks, view])

	// React registers wheel listeners as passive, so preventDefault needs a native listener.
	useEffect(() => {
		const element = svg.current
		if (!element) return
		const onWheel = (event: WheelEvent) => {
			event.preventDefault()
			const at = point(element, camera.current, event)
			show(element, camera, zoom(camera.current, Math.exp(event.deltaY * 0.002), at, ...limits(view)))
		}
		element.addEventListener('wheel', onWheel, { passive: false })
		return () => element.removeEventListener('wheel', onWheel)
	}, [view])

	const step = (factor: number) => {
		const [x, y, side] = camera.current
		show(svg.current, camera, zoom(camera.current, factor, [x + side / 2, y + side / 2], ...limits(view)))
	}
	const fill = (id: string) =>
		marks.path.has(id)
			? colors.path
			: marks.loose.has(id)
				? colors.loose
				: marks.connected.has(id) || allocated?.includes(id)
					? colors.allocated
					: marks.nearby.has(id)
						? colors.nearby
						: colors.node

	return (
		<div className="grid gap-2">
			<div className="flex justify-end gap-3">
				<button type="button" className="quiet-button" aria-label="Zoom in" onClick={() => step(0.6)}>
					+
				</button>
				<button type="button" className="quiet-button" aria-label="Zoom out" onClick={() => step(1 / 0.6)}>
					−
				</button>
				<button type="button" className="quiet-button" onClick={() => show(svg.current, camera, view.full)}>
					Whole tree
				</button>
			</div>
			<svg
				ref={svg}
				className="aspect-square w-full cursor-grab select-none border border-(--outline) bg-[#0c0907] active:cursor-grabbing"
				role="group"
				aria-label="Passive tree map"
				onPointerDown={event => {
					drag.current = { x: event.clientX, y: event.clientY, box: camera.current, moved: false }
				}}
				onPointerMove={event => {
					const start = drag.current
					const element = svg.current
					if (event.buttons !== 1 || !element) return
					const [dx, dy] = [event.clientX - start.x, event.clientY - start.y]
					if (!start.moved && Math.hypot(dx, dy) < 4) return
					start.moved = true
					const scale = start.box[2] / element.getBoundingClientRect().width
					show(element, camera, [start.box[0] - dx * scale, start.box[1] - dy * scale, start.box[2]])
				}}
				onClickCapture={event => {
					if (drag.current.moved) event.stopPropagation()
				}}
			>
				{view.edges.map(([a, b]) => {
					// A path edge joins two path nodes, or a path node to the allocated node it starts from.
					const onPath =
						(marks.path.has(a.id) || marks.path.has(b.id)) &&
						[a.id, b.id].every(
							id => marks.path.has(id) || marks.connected.has(id) || allocated?.includes(id)
						)
					return (
						<line
							key={`${a.id}-${b.id}`}
							x1={a.x}
							y1={a.y}
							x2={b.x}
							y2={b.y}
							stroke={
								onPath
									? colors.path
									: marks.connected.has(a.id) && marks.connected.has(b.id)
										? colors.allocated
										: colors.edge
							}
							strokeWidth={onPath ? 2 : 1}
							vectorEffect="non-scaling-stroke"
						/>
					)
				})}
				{view.list.map(node => {
					const major = node.kind !== 'node' || node.type === 'socket'
					const color = fill(node.id)
					return (
						<circle
							key={node.id}
							cx={node.x}
							cy={node.y}
							r={view.unit * (node.kind === 'keystone' ? 3 : major ? 2.2 : 1.3)}
							fill={color}
							stroke={node.id === target ? '#fff' : color}
							strokeWidth={node.id === target ? 3 : 2}
							vectorEffect="non-scaling-stroke"
							role="button"
							// A full tree has over a thousand named nodes. The target field selects them by keyboard.
							tabIndex={-1}
							aria-label={`${node.name}, ${node.type}`}
							className="cursor-pointer"
							onClick={() => onSelect(node.id)}
							onKeyDown={event => {
								if (event.key === 'Enter' || event.key === ' ') {
									event.preventDefault()
									onSelect(node.id)
								}
							}}
						>
							<title>{[node.name, ...node.stats].join('\n')}</title>
						</circle>
					)
				})}
			</svg>
		</div>
	)
})
