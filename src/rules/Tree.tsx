import { useQuery } from '@tanstack/react-query'
import type { inferRouterOutputs } from '@trpc/server'
import { createTooltipController, Tooltip, TooltipContent } from '@ui-sdk/react/tooltip'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { NormalizedBuild } from '../../workers/src/build'
import type { AppRouter } from '../../workers/src/router'
import { activeWeaponSets } from '../../workers/src/rules/validate'
import { ItemTip, rarity } from '../build/ItemTip'
import { describeBuild } from '../combat/shared'
import { useBuild } from '../lib/build'
import { trpc } from '../lib/trpc'
import { Autocomplete } from '../ui/autocomplete'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Checkbox } from '../ui/checkbox'
import { Page } from '../ui/page'
import { Panel } from '../ui/panel'
import { Select } from '../ui/select'
import { Findings, Snapshot } from './shared'
import {
	KeystoneRings,
	loadSprites,
	MasteryArt,
	type SocketedJewels,
	Sprite,
	TreeBackground,
	TreeLinks,
	useSocketArt,
	useStaged
} from './TreeArt'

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
	nearby: '#6ee7b7',
	line: '#3d362b'
}

type GraphNode = inferRouterOutputs<AppRouter>['rules']['graph']['nodes'][number]
/** Square view box: left, top, side, in tree coordinates. */
type Box = [number, number, number]
type Marks = { connected: Set<string>; path: Set<string>; loose: Set<string>; nearby: Set<string> }
type State = 'Unallocated' | 'CanAllocate' | 'Allocated'
type TreeSet = NormalizedBuild['treeSets'][number]

function frameName(node: GraphNode, state: State) {
	if (node.type === 'ascendancy-start') return 'frame:AscendancyStartNode'
	if (node.type === 'socket')
		return node.blighted
			? `frame:JewelSocketAlt${{ Unallocated: 'Normal', CanAllocate: 'CanAllocate', Allocated: 'Active' }[state]}`
			: `frame:JewelFrame${state}`
	if (node.kind === 'keystone') return `frame:KeystoneFrame${state}`
	if (node.choice) return `frame:AscendancyFrameMultichoice${state}`
	if (node.unlock?.ascendancy) return `frame:OracleFrame${node.kind === 'notable' ? 'Notable' : ''}${state}`
	if (node.ascendancy) return `frame:AscendancyFrame${node.kind === 'notable' ? 'Notable' : 'Normal'}${state}`
	if (node.kind === 'notable') return `frame:${node.blighted ? 'Blighted' : ''}NotableFrame${state}`
	return `frame:PSSkillFrame${{ Unallocated: '', CanAllocate: 'Highlighted', Allocated: 'Active' }[state]}`
}

/** A straight link, or the short way round its arc centre. */
function linkPath(a: GraphNode, b: GraphNode) {
	const centre = a.arcs[b.id] ?? b.arcs[a.id]
	if (!centre) return `M${a.x} ${a.y}L${b.x} ${b.y}`
	const [cx, cy] = centre
	const r = Math.hypot(a.x - cx, a.y - cy)
	// shortcut: assumes every arc spans less than half a circle, upgrade if an export links nodes farther round.
	const sweep = (a.x - cx) * (b.y - cy) - (a.y - cy) * (b.x - cx) > 0 ? 1 : 0
	return `M${a.x} ${a.y}A${r} ${r} 0 0 ${sweep} ${b.x} ${b.y}`
}

const bounds = (nodes: GraphNode[]) => {
	const xs = nodes.map(node => node.x)
	const ys = nodes.map(node => node.y)
	return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)] as const
}

/** Classes, and the released ascendancies. Unreleased ones are placeholders with no stats. */
function choices(all: GraphNode[]) {
	const released = new Set(all.flatMap(node => (node.ascendancy && node.stats.length ? [node.ascendancy] : [])))
	return {
		classes: [...new Set(all.flatMap(node => (node.start && !node.ascendancy ? node.classes : [])))],
		ascendancies: all.filter(node => node.type === 'ascendancy-start' && released.has(node.ascendancy ?? ''))
	}
}

/** What a locked node needs, such as "Oracle and The Unseen Path". */
function needs(node: GraphNode, view: ReturnType<typeof layout>) {
	const names = node.unlock?.nodes.map(id => view.effects.get(id) || view.byId.get(id)?.name || id) ?? []
	return [node.unlock?.ascendancy, names.join(' or ')].filter(Boolean).join(' and ')
}

/** An alternate ascendancy, such as Abyssal Lich, shows its base's nodes with its own overrides and art. */
function layout(all: GraphNode[], ascendancy: string, className: string) {
	const key = ascendancy.toLowerCase()
	const start = all.find(
		node =>
			node.type === 'ascendancy-start' &&
			(node.ascendancy?.toLowerCase() === key || node.alternates.some(item => item.name.toLowerCase() === key))
	)
	const alternate = start?.alternates.find(item => item.name.toLowerCase() === key)
	const base = start?.ascendancy ?? ascendancy
	const shown = (node: GraphNode) => {
		const swap = (alternate && node.overrides[alternate.name]) ?? node.overrides[className]
		return swap
			? { ...node, name: swap.name, icon: swap.icon ?? node.icon, text: swap.text, stats: swap.stats }
			: node
	}
	// PoE 2 masteries only light group backgrounds. They are not drawn as nodes.
	const main = all.filter(node => node.type !== 'mastery' && !node.ascendancy).map(shown)
	const starts = main.filter(node => node.start)
	const centre = [
		starts.reduce((sum, node) => sum + node.x, 0) / (starts.length || 1),
		starts.reduce((sum, node) => sum + node.y, 0) / (starts.length || 1)
	] as const
	// The export parks every ascendancy outside the main tree. The game shows the chosen one in the centre circle.
	const own = all
		.filter(node => node.type !== 'mastery' && node.ascendancy?.toLowerCase() === base.toLowerCase())
		.map(shown)
	const [ax, bx, ay, by] = own.length ? bounds(own) : [0, 0, 0, 0]
	// shortcut: centres the ascendancy's bounding box, upgrade if the export ever publishes the game's own offset.
	const [dx, dy] = [centre[0] - (ax + bx) / 2, centre[1] - (ay + by) / 2]
	const list = [
		...main,
		...own.map(node => ({
			...node,
			x: node.x + dx,
			y: node.y + dy,
			arcs: Object.fromEntries(
				Object.entries(node.arcs).map(([id, [x, y]]) => [id, [x + dx, y + dy] as [number, number]])
			)
		}))
	]
	const byId = new Map([...all, ...list].map(node => [node.id, node]))
	const [minX, maxX, minY, maxY] = bounds(main.length ? main : list)
	const side = Math.max(maxX - minX, maxY - minY, 1) * 1.1
	// The ascendancy floats in the centre circle, apart from its class start. The game hides links into hideLinks nodes.
	const edges = list.flatMap(node =>
		node.neighbors.flatMap(id => {
			const other = byId.get(id)
			return id > node.id &&
				other &&
				!node.hideLinks &&
				!other.hideLinks &&
				other.type !== 'mastery' &&
				!other.ascendancy === !node.ascendancy
				? [[node, other, linkPath(node, other)] as const]
				: []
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
		/** The class starts ring the centre of the tree. */
		centre,
		art: list.some(node => node.icon),
		named: list.filter(node => node.kind !== 'node' || node.type === 'socket'),
		/** Slot of the class art: 0 is the base class, and Shadow1 is slot 1. */
		slot: alternate?.artSlot ?? start?.artSlot ?? 0,
		/** The ascendancy whose nodes and rules apply. An alternate resolves to its base. */
		base,
		/** Variant effect labels by effect ID, for unlock requirements. */
		effects: new Map(all.flatMap(node => node.variants.map(item => [item.id, item.text.split('\n')[0]] as const)))
	}
}

/** Choices the /tree page makes when no build is loaded, and picks that override a build's saved ones. */
type TreeOptions = {
	chosenClass?: string
	/** Null until the user picks one. An empty string means None. */
	chosenAscendancy?: string | null
	/** Chosen effect ID by variant node ID. An empty string means not chosen. */
	picks?: Record<string, string>
	weapon?: string
	target?: string
}

const none: Record<string, string> = {}

/** The graph, the layout for a class, and the analysis of a build's allocation. */
function usePassiveTree(
	build: NormalizedBuild | null | undefined,
	revision: string | undefined,
	{ chosenClass = '', chosenAscendancy = null, picks = none, weapon = '', target = '' }: TreeOptions = {}
) {
	const graph = trpc.rules.graph.useQuery({ revision })
	const analysis = trpc.rules.tree.useMutation()
	const { mutate } = analysis

	const nodes = graph.data?.nodes
	const set = build?.treeSets.find(item => item.id === build.active.tree)
	const jewels = set?.jewels
	const options = useMemo(() => choices(nodes ?? []), [nodes])
	const className = build?.className ?? (chosenClass || options.classes[0] || '')
	// Alternates, such as Abyssal Lich, follow their base.
	const ascendancies = options.ascendancies.flatMap(({ className: owner, ascendancy, alternates }) =>
		owner === className && ascendancy ? [ascendancy, ...alternates.map(item => item.name)] : []
	)
	const ascendancy = build
		? (build.ascendancy ?? '')
		: chosenAscendancy !== null && ['', ...ascendancies].includes(chosenAscendancy)
			? chosenAscendancy
			: (ascendancies[0] ?? '')
	const view = useMemo(() => layout(nodes ?? [], ascendancy, className), [nodes, ascendancy, className])
	// A build saves its choices as PoB variant overrides. A pick on the tree page replaces them.
	const saved = set?.overrides.variants
	const chosen = useMemo(
		() => Object.fromEntries(Object.entries({ ...saved, ...picks }).filter(([, id]) => id)),
		[saved, picks]
	)
	// An unlock is met by one allocated node in its list, or by the chosen effect of an allocated variant node.
	const locked = useMemo(() => {
		const have = new Set(build?.nodes)
		const met = ({ unlock }: GraphNode) =>
			!unlock ||
			((!unlock.ascendancy || unlock.ascendancy.toLowerCase() === view.base.toLowerCase()) &&
				unlock.nodes.some(
					id =>
						have.has(id) || Object.entries(chosen).some(([node, effect]) => effect === id && have.has(node))
				))
		return new Set(view.list.flatMap(node => (met(node) ? [] : [node.id])))
	}, [build, view, chosen])

	useEffect(() => {
		if (!className) return
		const sets = build && activeWeaponSets(build)
		const exclusive = new Set(Object.values(sets ?? {}).flat())
		const allocated = build?.nodes ?? []
		mutate({
			nodes:
				weapon && sets ? allocated.filter(id => !exclusive.has(id) || sets[weapon]?.includes(id)) : allocated,
			class_name: className,
			ascendancy: ascendancy || undefined,
			tree_version: build?.treeVersion || undefined,
			weapon_sets: weapon ? undefined : (sets ?? undefined),
			revision: graph.data?.snapshot.revision,
			target: target || undefined,
			choices: chosen
		})
	}, [build, className, ascendancy, target, mutate, weapon, graph.data?.snapshot.revision, chosen])

	return {
		graph,
		analysis,
		options,
		className,
		ascendancies,
		ascendancy,
		view,
		chosen,
		locked,
		jewels: jewels?.length ? { items: jewels, revision: graph.data?.snapshot.revision } : undefined,
		attributes: set?.overrides,
		/** Only classes with ascendancies have an art sheet. */
		artClass: ascendancies.length ? className : ''
	}
}

const noNearby = new Set<string>()

/** A loaded build's tree: its allocation, path and jewels on the map. A click on a node shows the path to it. */
export function BuildTree({ build, revision }: { build: NormalizedBuild; revision?: string }) {
	const [target, setTarget] = useState('')
	const { graph, analysis, view, chosen, locked, jewels, attributes, artClass } = usePassiveTree(build, revision, {
		target
	})
	const result = analysis.data
	const marks = useMemo(
		() => ({
			connected: new Set(result?.connected),
			path: new Set(result?.path),
			loose: new Set(result?.disconnected),
			nearby: noNearby
		}),
		[result]
	)
	const error = graph.error ?? analysis.error
	if (error)
		return (
			<p role="alert" className="error text-[#ffb0a7]">
				{error.message}
			</p>
		)
	if (!graph.data) return <p className="muted text-muted">Loading…</p>
	if (!graph.data.nodes.length) return <p className="muted text-muted">No passive tree data in this catalog.</p>
	return (
		<PassiveMap
			view={view}
			tree={graph.data.snapshot.tree}
			artClass={artClass}
			marks={marks}
			allocated={build.nodes}
			jewels={jewels}
			attributes={attributes}
			chosen={chosen}
			locked={locked}
			target={target}
			onSelect={id => setTarget(id === target ? '' : id)}
		/>
	)
}

export default function Tree() {
	const { build, revision } = useBuild()
	const [chosenClass, setChosenClass] = useState('')
	const [chosenAscendancy, setChosenAscendancy] = useState<string | null>(null)
	const [weapon, setWeapon] = useState('')
	const [params] = useSearchParams()
	const [target, setTarget] = useState(() => params.get('target') ?? '')
	const [search, setSearch] = useState('')
	const [showNearby, setShowNearby] = useState(false)
	const [picks, setPicks] = useState<Record<string, string>>({})
	const {
		graph,
		analysis,
		options,
		className,
		ascendancies,
		ascendancy,
		view,
		chosen,
		locked,
		jewels,
		attributes,
		artClass
	} = usePassiveTree(build, revision, { chosenClass, chosenAscendancy, picks, weapon, target })
	const nodes = graph.data?.nodes

	const weaponSetKeys = Object.keys(build ? (activeWeaponSets(build) ?? {}) : {})

	const result = analysis.data
	const marks = useMemo(
		() => ({
			connected: new Set(result?.connected),
			path: new Set(result?.path),
			loose: new Set(result?.disconnected),
			nearby: new Set(showNearby ? result?.nearby.map(node => node.id) : [])
		}),
		[result, showNearby]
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
		<Page>
			<h1>Passive tree</h1>
			{graph.error && (
				<p role="alert" className="error text-[#ffb0a7]">
					{graph.error.message}
				</p>
			)}
			{graph.data && !graph.data.nodes.length && (
				<p className="muted text-muted">No passive tree data in this catalog.</p>
			)}
			<div className="grid lg:grid-cols-[2fr_1fr]">
				<Panel aria-labelledby="map-title">
					<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
						<h2 id="map-title">Map</h2>
						{build ? (
							<Badge className="badge-gold">{describeBuild(build)}</Badge>
						) : (
							<Link to="/build">Import build →</Link>
						)}
					</div>
					<div className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
						{!build && (
							<Select
								label="Class"
								value={className}
								onChange={setChosenClass}
								options={options.classes}
							/>
						)}
						{!build && ascendancies.length > 0 && (
							<Select
								label="Ascendancy"
								value={ascendancy}
								onChange={setChosenAscendancy}
								options={[{ value: '', label: 'None' }, ...ascendancies]}
							/>
						)}
						{view.list
							.filter(node => node.variants.length)
							.map(node => (
								<Select
									key={node.id}
									label={node.name}
									value={chosen[node.id] ?? ''}
									onChange={pick => setPicks({ ...picks, [node.id]: pick })}
									options={[
										{ value: '', label: 'Not chosen' },
										...node.variants.map(item => ({
											value: item.id,
											label: view.effects.get(item.id) ?? item.id
										}))
									]}
								/>
							))}
						{weaponSetKeys.length > 0 && (
							<Select
								label="Weapon set"
								value={weapon}
								onChange={setWeapon}
								options={[
									{ value: '', label: 'Shared' },
									...weaponSetKeys.map(id => ({ value: id, label: `Set ${id}` }))
								]}
							/>
						)}
						<Autocomplete
							label="Target node"
							type="search"
							options={[...new Set(view.named.map(node => node.name))]}
							// A linked target shows its name until the player types.
							value={search || (view.byId.get(target)?.name ?? '')}
							placeholder="Notable, keystone or socket"
							onChange={pick}
						/>
					</div>
					{nodes && nodes.length > 0 && (
						<PassiveMap
							view={view}
							tree={graph.data?.snapshot.tree ?? ''}
							artClass={artClass}
							marks={marks}
							allocated={build?.nodes}
							jewels={jewels}
							attributes={attributes}
							chosen={chosen}
							locked={locked}
							target={target}
							onSelect={selectTarget}
						/>
					)}
					<ul className="muted flex flex-wrap gap-x-4 gap-y-1 text-muted text-sm">
						{(
							[
								['allocated', 'Allocated'],
								['path', 'Path'],
								['nearby', 'Nearby'],
								['loose', 'Disconnected']
							] as const
						).map(([key, label]) => (
							<li key={key} className="flex items-center gap-1.5">
								{key === 'nearby' && (
									<Checkbox
										aria-label="Show nearby notables on the map"
										checked={showNearby}
										onChange={setShowNearby}
									/>
								)}
								<span
									className="inline-block size-3 rounded-full"
									style={{ background: colors[key] }}
								/>
								{label}
							</li>
						))}
					</ul>
					<Snapshot snapshot={graph.data?.snapshot} />
				</Panel>

				<Panel aria-labelledby="analysis-title" aria-live="polite">
					<h2 id="analysis-title">Analysis</h2>
					{analysis.error && (
						<p role="alert" className="error text-[#ffb0a7]">
							{analysis.error.message}
						</p>
					)}
					{result && (
						<>
							{build && (
								<div className="chip-row flex flex-wrap items-center gap-1.5">
									<Badge>{result.connected.length} connected</Badge>
									{result.disconnected.length > 0 && (
										<Badge className="badge-neg">{result.disconnected.length} disconnected</Badge>
									)}
								</div>
							)}
							{target && (
								<div className="grid gap-1.5">
									<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
										<h3>{name(target)}</h3>
										<Button type="button" variant="quiet" onClick={() => selectTarget('')}>
											Clear
										</Button>
									</div>
									{result.path === null ? (
										<p className="muted text-muted">Unreachable</p>
									) : result.path.length === 0 ? (
										<p className="muted text-muted">Allocated</p>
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
															? 'result-row result-row-active flex w-full items-baseline justify-between gap-3 border border-transparent border-solid bg-transparent px-[10px] py-[7px] text-left text-ink no-underline [transition:background_140ms,border-color_140ms] hover:border-outline hover:bg-[#1a130e] hover:no-underline [&.result-row-active]:border-gold-dim [&.result-row-active]:bg-[#23170f] [&.result-row-active]:text-gold-hi'
															: 'result-row flex w-full items-baseline justify-between gap-3 border border-transparent border-solid bg-transparent px-[10px] py-[7px] text-left text-ink no-underline [transition:background_140ms,border-color_140ms] hover:border-outline hover:bg-[#1a130e] hover:no-underline [&.result-row-active]:border-gold-dim [&.result-row-active]:bg-[#23170f] [&.result-row-active]:text-gold-hi'
													}
													onClick={() => selectTarget(node.id)}
												>
													<span>
														{node.name}
														{node.kind === 'keystone' && (
															<span className="muted text-muted"> · keystone</span>
														)}
													</span>
													<span className="muted num text-muted tabular-nums">
														{node.cost} pt{node.cost === 1 ? '' : 's'}
													</span>
												</button>
											</li>
										))}
									</ul>
								) : (
									<p className="muted text-muted">None nearby</p>
								)}
							</div>
							<Findings findings={result.findings} skipped={result.skipped} />
						</>
					)}
				</Panel>
			</div>
		</Page>
	)
}

/** The box the map shows, and the box the svg last drew. They differ while a drag or zoom moves. */
type Camera = { live: Box; drawn: Box; timer?: ReturnType<typeof setTimeout> }

/** Tree units per screen pixel. The square box fits the map's shorter side, and a wide map shows more tree. */
function unitsPerPixel(frame: HTMLElement, side: number) {
	const rect = frame.getBoundingClientRect()
	return side / (Math.min(rect.width, rect.height) || 1)
}

/**
 * Draw the tree at a box. This repaints thousands of sprites, so a drag or zoom only calls it when it rests.
 * The svg is three frames wide and high, so it also draws one spare frame of tree on every side of the box.
 */
function show(svg: SVGSVGElement | null, frame: HTMLElement | null, camera: Camera, box: Box) {
	clearTimeout(camera.timer)
	Object.assign(camera, { live: box, drawn: box })
	if (!(svg && frame)) return
	const [x, y, side] = box
	svg.setAttribute('viewBox', `${x - side} ${y - side} ${side * 3} ${side * 3}`)
	svg.style.transform = ''
	// Links keep a visible minimum width when zoomed out.
	svg.style.setProperty('--zoom', String(unitsPerPixel(frame, side)))
}

/** Slide and scale the last drawing on the GPU, which repaints nothing, and redraw once the gesture rests. */
function move(svg: SVGSVGElement | null, frame: HTMLElement | null, camera: Camera, box: Box) {
	if (!(svg && frame)) return
	camera.live = box
	const [x, y, side] = camera.drawn
	const { width, height } = frame.getBoundingClientRect()
	const k = side / box[2]
	const perUnit = Math.min(width, height) / box[2]
	const tx = (x + side / 2 - box[0] - box[2] / 2) * perUnit
	const ty = (y + side / 2 - box[1] - box[2] / 2) * perUnit
	// Redraw early, before an edge of the spare tree comes into view or a zoom in turns the drawing blurry.
	const margin = 1.5 * k - 0.75
	if (k > 3 || Math.abs(tx) > margin * width || Math.abs(ty) > margin * height) return show(svg, frame, camera, box)
	svg.style.transform = `translate(${tx}px, ${ty}px) scale(${k})`
	clearTimeout(camera.timer)
	camera.timer = setTimeout(() => show(svg, frame, camera, camera.live), 150)
}

/** Scale a box around a point and keep its side between min and max. */
function zoom([x, y, side]: Box, factor: number, [px, py]: [number, number], min: number, max: number): Box {
	const next = Math.min(max, Math.max(min, side * factor))
	const k = next / side
	return [px - (px - x) * k, py - (py - y) * k, next]
}

/** Closest zoom shows about a dozen nodes, near the sprites' own size. Farthest shows the whole tree with a margin. */
const limits = (view: ReturnType<typeof layout>) => [view.unit * 24, view.full[2] * 1.5] as const

function point(frame: HTMLElement, [x, y, side]: Box, event: { clientX: number; clientY: number }): [number, number] {
	const rect = frame.getBoundingClientRect()
	const scale = unitsPerPixel(frame, side)
	return [
		x + side / 2 + (event.clientX - rect.left - rect.width / 2) * scale,
		y + side / 2 + (event.clientY - rect.top - rect.height / 2) * scale
	]
}

const PassiveMap = memo(function PassiveMap({
	view,
	tree,
	artClass,
	marks,
	allocated,
	jewels,
	attributes,
	chosen,
	locked,
	target,
	onSelect
}: {
	view: ReturnType<typeof layout>
	tree: string
	artClass: string
	marks: Marks
	allocated?: string[]
	jewels?: SocketedJewels
	/** The build's attribute picks for "+5 to any Attribute" nodes. */
	attributes?: TreeSet['overrides']
	/** Chosen effect ID by variant node ID. */
	chosen: Record<string, string>
	/** Nodes whose unlock is not met. */
	locked: Set<string>
	target: string
	onSelect: (id: string) => void
}) {
	const svg = useRef<SVGSVGElement>(null)
	const viewport = useRef<HTMLDivElement>(null)
	const camera = useRef<Camera>({ live: view.full, drawn: view.full })
	const drag = useRef({ x: 0, y: 0, box: view.full, moved: false })
	// One tooltip for every node. Hovering a node moves it there.
	const [tip] = useState(() => createTooltipController<GraphNode>())
	const { data: sprites } = useQuery({
		queryKey: ['tree-sprites', tree],
		queryFn: () => loadSprites(tree, ['skills', 'skills-disabled', 'frame', 'group-background']),
		enabled: view.art && Boolean(tree),
		staleTime: Number.POSITIVE_INFINITY
	})
	const { data: classArt } = useQuery({
		queryKey: ['tree-class-art', tree, artClass],
		queryFn: () => loadSprites(tree, [`background-${artClass.toLowerCase()}`]),
		enabled: view.art && Boolean(tree && artClass),
		staleTime: Number.POSITIVE_INFINITY
	})

	const allocation = useMemo(() => new Set([...(allocated ?? []), ...marks.connected]), [allocated, marks.connected])
	const { socketed, rings } = useSocketArt(view.art ? tree : '', view.list, jewels)

	useLayoutEffect(() => show(svg.current, viewport.current, camera.current, view.full), [view])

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
		show(svg.current, viewport.current, camera.current, [(minX + maxX - side) / 2, (minY + maxY - side) / 2, side])
	}, [marks, view])

	// React registers wheel listeners as passive, so preventDefault needs a native listener.
	useEffect(() => {
		const element = viewport.current
		if (!element) return
		const onWheel = (event: WheelEvent) => {
			event.preventDefault()
			const { live } = camera.current
			const at = point(element, live, event)
			const box = zoom(live, Math.exp(event.deltaY * 0.002), at, ...limits(view))
			move(svg.current, element, camera.current, box)
		}
		element.addEventListener('wheel', onWheel, { passive: false })
		return () => element.removeEventListener('wheel', onWheel)
	}, [view])

	const root = useRef<HTMLDivElement>(null)
	const [full, setFull] = useState(false)
	useEffect(() => {
		// Escape leaves the browser's full screen, so leave the full-window view with it.
		const onChange = () => document.fullscreenElement || setFull(false)
		document.addEventListener('fullscreenchange', onChange)
		return () => document.removeEventListener('fullscreenchange', onChange)
	}, [])
	// Refresh the link widths when the map changes size, such as in full screen.
	useEffect(() => {
		const element = viewport.current
		if (!element) return
		const observer = new ResizeObserver(() => show(svg.current, element, camera.current, camera.current.live))
		observer.observe(element)
		return () => observer.disconnect()
	}, [])
	const toggleFull = () => {
		setFull(!full)
		if (full) return void (document.fullscreenElement && document.exitFullscreen())
		// The map fills the window first. Browsers that refuse element full screen, such as iPhone Safari, stop there.
		root.current?.requestFullscreen?.().catch(() => undefined)
	}

	const step = (factor: number) => {
		const { live } = camera.current
		const [x, y, side] = live
		const box = zoom(live, factor, [x + side / 2, y + side / 2], ...limits(view))
		show(svg.current, viewport.current, camera.current, box)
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
	// Some nodes share a spot, such as Master at Arms' Warband placeholders and the sets a choice reveals there.
	// Later nodes draw on top: locked ones first, then plain nodes, then nodes whose unlock is met.
	const ordered = useMemo(() => {
		const rank = (node: GraphNode) => (locked.has(node.id) ? 0 : node.unlock ? 2 : 1)
		return [...view.list].sort((a, b) => rank(a) - rank(b))
	}, [view, locked])
	const shown = useStaged(sprites ? ordered.length : 0, 500)

	return (
		<div ref={root} className={full ? 'fixed inset-0 z-50 flex flex-col gap-2 bg-[#0c0907] p-3' : 'grid gap-2'}>
			<div className="flex justify-end gap-3">
				<Button type="button" variant="quiet" aria-label="Zoom in" onClick={() => step(0.6)}>
					+
				</Button>
				<Button type="button" variant="quiet" aria-label="Zoom out" onClick={() => step(1 / 0.6)}>
					−
				</Button>
				<Button
					type="button"
					variant="quiet"
					onClick={() => show(svg.current, viewport.current, camera.current, view.full)}
				>
					Whole tree
				</Button>
				<Button type="button" variant="quiet" onClick={toggleFull}>
					{full ? 'Exit full screen' : 'Full screen'}
				</Button>
			</div>
			<div
				ref={viewport}
				className={`${full ? 'min-h-0 w-full flex-1' : 'aspect-square w-full'} relative overflow-hidden border border-outline bg-[#0c0907]`}
			>
				<svg
					ref={svg}
					// Three frames wide and high round the visible frame. See show().
					className="absolute -top-full -left-full size-[300%] origin-center cursor-grab select-none will-change-transform active:cursor-grabbing"
					role="group"
					aria-label="Passive tree map"
					onPointerDown={event => {
						drag.current = { x: event.clientX, y: event.clientY, box: camera.current.live, moved: false }
						// A tap keeps a node's tooltip open, so a tap on empty map closes it.
						if (!(event.target instanceof SVGCircleElement)) tip.close()
					}}
					onPointerMove={event => {
						const start = drag.current
						const element = viewport.current
						if (event.buttons !== 1 || !element) return
						const [dx, dy] = [event.clientX - start.x, event.clientY - start.y]
						if (!start.moved && Math.hypot(dx, dy) < 4) return
						if (!start.moved) tip.close()
						start.moved = true
						const scale = unitsPerPixel(element, start.box[2])
						const box: Box = [start.box[0] - dx * scale, start.box[1] - dy * scale, start.box[2]]
						move(svg.current, element, camera.current, box)
					}}
					onClickCapture={event => {
						if (drag.current.moved) event.stopPropagation()
					}}
				>
					{view.art && <TreeBackground tree={tree} full={view.full} />}
					{view.art && <MasteryArt tree={tree} byId={view.byId} allocated={allocation} />}
					{classArt && (
						<Sprite
							art={classArt.get(`class${artClass}:Class${view.slot}`)}
							x={view.centre[0]}
							y={view.centre[1]}
						/>
					)}
					{sprites && (
						<Sprite art={sprites.get('startNode:MainCircle')} x={view.centre[0]} y={view.centre[1]} />
					)}
					<TreeLinks
						tree={view.art ? tree : ''}
						edges={view.edges}
						allocated={allocation}
						connected={marks.connected}
						path={marks.path}
						colors={colors}
					/>
					{rings}
					<KeystoneRings tree={view.art ? tree : ''} nodes={view.list} allocated={allocated} />
					{ordered.map((node, index) => {
						// Nodes past the staged count keep their plain circle for a few more frames.
						const art = index < shown ? sprites : undefined
						const major = node.kind !== 'node' || node.type === 'socket'
						const color = fill(node.id)
						// Hidden connectors have no icon. Class starts sit under the centre art.
						if (art && !socketed.has(node.id) && (!node.icon || (node.start && !node.ascendancy)))
							return null
						// Sinister sockets and anoint-only notables have no links, so the game never shows them on the tree.
						if (
							!node.neighbors.length &&
							node.id !== target &&
							!allocated?.includes(node.id) &&
							!socketed.has(node.id)
						)
							return null
						const dim = locked.has(node.id) ? 0.35 : undefined
						const state: State =
							color === colors.allocated || color === colors.loose
								? 'Allocated'
								: color === colors.node
									? 'Unallocated'
									: 'CanAllocate'
						const frame = art?.get(frameName(node, state))
						const ring = color === colors.node || color === colors.allocated ? 'none' : color
						const circle = (
							<circle
								key={node.id}
								cx={node.x}
								cy={node.y}
								r={frame ? frame.w / 2 : view.unit * (node.kind === 'keystone' ? 3 : major ? 2.2 : 1.3)}
								fill={frame ? 'transparent' : color}
								stroke={node.id === target ? '#fff' : frame ? ring : color}
								strokeWidth={node.id === target ? 3 : 2}
								vectorEffect="non-scaling-stroke"
								opacity={frame ? undefined : dim}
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
								onPointerEnter={event => {
									// No tooltips while a drag pans across nodes.
									if (!event.buttons) void tip.open({ payload: node, anchor: event.currentTarget })
								}}
								onPointerLeave={event => {
									if (event.pointerType !== 'touch') tip.close()
								}}
							/>
						)
						if (!(art && frame)) return circle
						const kind = node.kind === 'node' ? 'normal' : node.kind
						return (
							<g key={node.id} opacity={dim}>
								{node.type !== 'socket' && node.type !== 'ascendancy-start' && (
									<Sprite
										art={art.get(
											`${kind}${state === 'Unallocated' ? 'Inactive' : 'Active'}:${node.icon}`
										)}
										x={node.x}
										y={node.y}
									/>
								)}
								<Sprite art={frame} x={node.x} y={node.y} />
								<Sprite art={socketed.get(node.id)} x={node.x} y={node.y} />
								{circle}
							</g>
						)
					})}
				</svg>
			</div>
			<Tooltip controller={tip}>
				<TooltipContent<GraphNode>
					side="right"
					align="start"
					sideOffset={12}
					collisionPadding={8}
					className={({ payload: node }) => {
						const jewel = node && jewelItem(node, jewels)
						return `item-tip tip-${jewel ? rarity(jewel) : node && kindLabels[node.kind] ? node.kind : 'normal'}`
					}}
				>
					{({ payload: node }) => {
						if (!node) return null
						const jewel = jewelItem(node, jewels)
						if (jewel) return <ItemTip item={jewel} />
						return (
							<NodeTip
								node={node}
								attributes={attributes}
								chosen={chosen[node.id]}
								locked={locked.has(node.id) ? needs(node, view) : ''}
							/>
						)
					}}
				</TooltipContent>
			</Tooltip>
		</div>
	)
})

/** A socketed jewel, shaped as an item for its tooltip. */
function jewelItem(node: GraphNode, jewels?: SocketedJewels) {
	const jewel = jewels?.items.find(item => item.nodeId === node.id)
	// shortcut: the base name is not kept for tree jewels, so the tooltip shows the name only.
	return jewel && { ...jewel, slot: '', base: jewel.name, rarity: /^Rarity: *(\w+)/im.exec(jewel.text)?.[1] ?? '' }
}

const kindLabels: Record<string, string> = { keystone: 'Keystone', notable: 'Notable' }

/** A passive's tooltip, in the game's style: its stats, the chosen effect and what unlocks it. */
function NodeTip({
	node,
	attributes,
	chosen,
	locked
}: {
	node: GraphNode
	attributes?: TreeSet['overrides']
	/** The chosen effect ID, when the node has a choice. */
	chosen?: string
	/** What a locked node needs. */
	locked: string
}) {
	const attribute = (['strength', 'dexterity', 'intelligence'] as const).find(key =>
		attributes?.[key].includes(node.id)
	)
	const text = attribute
		? node.text.replace('any Attribute', attribute[0].toUpperCase() + attribute.slice(1))
		: node.text
	const picked = node.variants.filter(item => item.id === chosen)
	const label = [node.ascendancy, kindLabels[node.kind]].filter(Boolean).join(' ')
	return (
		<>
			<header>
				<strong>{node.name}</strong>
				{label && <span>{label}</span>}
			</header>
			{text && <section className="tip-mods whitespace-pre-line">{text}</section>}
			{node.variants.length > 0 && (
				<section className="tip-mods whitespace-pre-line">
					{!picked.length && <p className="tip-props">Choose one:</p>}
					{(picked.length ? picked : node.variants).map(item => (
						<p key={item.id}>{item.text}</p>
					))}
				</section>
			)}
			{locked && <section className="tip-props">Locked: needs {locked}</section>}
		</>
	)
}
