import type { Entry } from '../catalog'
import { treeId } from '../engine'
import type { Finding } from './validate'

export type PassiveNode = {
	id: string
	name: string
	kind: Entry['kind']
	type: string
	x: number
	y: number
	className: string | null
	classes: string[]
	ascendancy: string | null
	neighbors: string[]
	stats: string[]
	/** Paths may end on this node but never pass through it. */
	terminal: boolean
	start: boolean
}
export type Graph = Map<string, PassiveNode>

const passiveKinds = new Set<Entry['kind']>(['keystone', 'notable', 'node'])
const terminalTypes = new Set(['keystone', 'mastery'])
const text = (value: unknown) => (typeof value === 'string' && value ? value : null)
const same = (a: string | null, b: string | undefined) => Boolean(a && b && a.toLowerCase() === b.toLowerCase())

export function passiveGraph(entries: Entry[]): Graph {
	const graph: Graph = new Map()
	for (const entry of entries) {
		const { x, y, type, neighbors, terminal } = entry.fields
		if (!passiveKinds.has(entry.kind) || typeof x !== 'number' || typeof y !== 'number') continue
		const nodeType = text(type) ?? entry.kind
		const className = text(entry.fields.class)
		const ascendancy = text(entry.fields.ascendancy)
		graph.set(entry.id, {
			id: entry.id,
			name: entry.name,
			kind: entry.kind,
			type: nodeType,
			x,
			y,
			className,
			classes: Array.isArray(entry.fields.classes)
				? entry.fields.classes.filter(c => typeof c === 'string')
				: className
					? [className]
					: [],
			ascendancy,
			neighbors: Array.isArray(neighbors) ? neighbors.filter(id => typeof id === 'string') : [],
			stats: entry.stats,
			terminal: terminal === true || terminalTypes.has(nodeType) || entry.kind === 'keystone',
			start: nodeType === 'start' || nodeType === 'ascendancy-start'
		})
	}
	for (const node of graph.values())
		for (const id of node.neighbors) {
			const other = graph.get(id)
			if (other && !other.neighbors.includes(node.id)) other.neighbors.push(node.id)
		}
	for (const node of graph.values()) node.neighbors = node.neighbors.filter(id => graph.has(id))
	return graph
}

export function treeVersionFinding(treeVersion: string | undefined, tree: string): Finding[] {
	return treeVersion && tree && treeId(treeVersion) !== treeId(tree)
		? [
				{
					severity: 'warning',
					code: 'tree-version-mismatch',
					message: `The build uses tree ${treeVersion}, but this catalog snapshot uses tree ${tree}. Choose a matching revision before relying on passive checks.`,
					evidence: [`build tree ${treeVersion}`, `catalog tree ${tree}`]
				}
			]
		: []
}

type TreeInput = {
	nodes: string[]
	className: string
	ascendancy?: string
	target?: string
	/** Extra allocations per weapon set, checked together with the shared nodes. */
	weaponSets?: Record<string, string[]>
	/** Nodes allocated by items. They need no connection and give no path. */
	granted?: string[]
}

export function analyzeTree(graph: Graph, input: TreeInput) {
	const findings: Finding[] = []
	const skipped: string[] = []
	const ascendancy = input.ascendancy || undefined
	const allowedClass = (node: PassiveNode) => node.classes.some(c => same(c, input.className))
	const legal = (node: PassiveNode) =>
		!(
			(node.ascendancy && !same(node.ascendancy, ascendancy)) ||
			(node.start && !node.ascendancy && !allowedClass(node))
		)
	const roots = [...graph.values()].filter(
		node => node.start && allowedClass(node) && (!node.ascendancy || same(node.ascendancy, ascendancy))
	)
	const granted = new Set(input.granted ?? [])
	const missing = [...new Set([...input.nodes, ...Object.values(input.weaponSets ?? {}).flat()])].filter(
		id => !graph.has(id)
	)
	if (missing.length)
		skipped.push(
			`${missing.length} allocated node${missing.length === 1 ? ' is' : 's are'} not in this catalog's tree: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', …' : ''}.`
		)
	if (!roots.some(node => !node.ascendancy)) {
		skipped.push(
			`The ${input.className || 'unknown'} class start is not in this catalog's tree, so paths were not checked.`
		)
		return { connected: [], disconnected: [], path: null, cost: null, nearby: [], findings, skipped }
	}

	const ascendancyRoot = roots.some(node => node.ascendancy)
	if (ascendancy && !ascendancyRoot)
		skipped.push(
			`The ${ascendancy} ascendancy start is not in this catalog's tree, so its nodes were not path-checked.`
		)
	for (const id of input.nodes) {
		const node = graph.get(id)
		if (node?.ascendancy && !same(node.ascendancy, ascendancy))
			findings.push({
				severity: 'error',
				code: 'wrong-ascendancy',
				message: `${node.name} belongs to the ${node.ascendancy} ascendancy, not ${ascendancy ?? 'this build'}.`,
				evidence: [node.id]
			})
	}

	function reach(allocated: Set<string>, strict: boolean) {
		const parent = new Map<string, string | null>(roots.map(node => [node.id, null]))
		const queue = roots.map(node => node.id)
		for (let index = 0; index < queue.length; index++) {
			const node = graph.get(queue[index])!
			if (strict && node.terminal && parent.get(node.id) !== null) continue
			for (const next of node.neighbors) {
				if (parent.has(next) || !allocated.has(next) || granted.has(next) || !legal(graph.get(next)!)) continue
				parent.set(next, node.id)
				queue.push(next)
			}
		}
		return parent
	}

	function connect(nodes: string[], label: string) {
		const allocated = new Set(nodes)
		const strict = reach(allocated, true)
		const relaxed = reach(allocated, false)
		const loose = nodes.filter(id => graph.has(id) && !granted.has(id) && !strict.has(id))
		for (const id of loose) {
			const node = graph.get(id)!
			if (!legal(node) || (node.ascendancy && !ascendancyRoot)) continue
			let blocker: PassiveNode | undefined
			for (let step = relaxed.get(id); step; step = relaxed.get(step)) {
				const candidate = graph.get(step)!
				if (candidate.terminal) blocker = candidate
			}
			findings.push({
				severity: 'error',
				code: blocker ? 'path-through-terminal' : 'disconnected',
				message: blocker
					? `${node.name}${label} connects only through ${blocker.name}. Paths cannot pass through a ${blocker.type}.`
					: `${node.name}${label} is not connected to the ${input.className} start.`,
				evidence: blocker ? [node.id, blocker.id] : [node.id]
			})
		}
		return strict
	}

	// PoB stores the union in Spec.nodes. A path may only use one weapon set at a time.
	const exclusive = new Set(Object.values(input.weaponSets ?? {}).flat())
	const shared = input.nodes.filter(id => !exclusive.has(id))
	const connected = connect(shared, '')
	const reached = new Set(connected.keys())
	for (const [set, nodes] of Object.entries(input.weaponSets ?? {}))
		for (const id of connect([...shared, ...nodes], ` (weapon set ${set})`).keys()) reached.add(id)

	// Breadth-first search outward from the connected allocation through legal, passable nodes.
	const distance = new Map<string, number>()
	const previous = new Map<string, string>()
	const queue = [...connected.keys()].filter(id => {
		const node = graph.get(id)!
		return !node.terminal || connected.get(id) === null
	})
	for (let index = 0; index < queue.length; index++) {
		const id = queue[index]
		for (const next of graph.get(id)!.neighbors) {
			const node = graph.get(next)!
			if (connected.has(next) || distance.has(next) || granted.has(next) || !legal(node)) continue
			distance.set(next, (distance.get(id) ?? 0) + 1)
			previous.set(next, id)
			if (!node.terminal) queue.push(next)
		}
	}

	let path: string[] | null = null
	const target = input.target ? graph.get(input.target) : undefined
	if (input.target && !target) skipped.push(`Target "${input.target}" is not in this catalog's tree.`)
	else if (target && connected.has(target.id)) path = []
	else if (target && distance.has(target.id)) {
		path = []
		for (let step: string | undefined = target.id; step && !connected.has(step); step = previous.get(step))
			path.unshift(step)
	} else if (target)
		findings.push({
			severity: 'warning',
			code: 'no-legal-path',
			message: legal(target)
				? `There is no legal path from this allocation to ${target.name}.`
				: `${target.name} is not available to ${[input.className, ascendancy].filter(Boolean).join(' ')}.`,
			evidence: [target.id]
		})

	const nearby = [...distance]
		.map(([id, cost]) => ({ node: graph.get(id)!, cost }))
		.filter(({ node }) => (node.kind === 'notable' || node.kind === 'keystone') && !input.nodes.includes(node.id))
		.sort((a, b) => a.cost - b.cost || a.node.name.localeCompare(b.node.name))
		.slice(0, 12)
		.map(({ node, cost }) => ({ id: node.id, name: node.name, kind: node.kind, cost, stats: node.stats }))

	return {
		connected: [...reached],
		disconnected: input.nodes.filter(
			id =>
				graph.has(id) && !granted.has(id) && !reached.has(id) && !(graph.get(id)!.ascendancy && !ascendancyRoot)
		),
		path,
		cost: path?.length ?? null,
		nearby,
		findings,
		skipped
	}
}

/** Nodes whose centres lie inside a jewel's radius, measured in tree coordinates. */
export function nodesInRadius(graph: Graph, socketId: string, radius: number) {
	const socket = graph.get(socketId)
	if (!socket) return []
	return [...graph.values()]
		.filter(node => node.id !== socket.id && !node.ascendancy && !node.start && node.type !== 'socket')
		.map(node => ({ node, distance: Math.hypot(node.x - socket.x, node.y - socket.y) }))
		.filter(({ distance }) => distance <= radius)
		.sort((a, b) => a.distance - b.distance)
		.map(({ node, distance }) => ({
			id: node.id,
			name: node.name,
			kind: node.kind,
			type: node.type,
			distance: Math.round(distance),
			stats: node.stats
		}))
}
