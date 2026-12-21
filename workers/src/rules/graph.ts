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
	/** Class name and slot, such as Shadow1. */
	ascendancyId: string | null
	neighbors: string[]
	stats: string[]
	/** Sprite key in the official tree export. */
	icon: string | null
	/** Centres of curved links, by neighbour ID. A link may be listed on either end. */
	arcs: Record<string, [number, number]>
	/** Paths may end on this node but never pass through it. */
	terminal: boolean
	start: boolean
	/** Stat lines with game markup removed. */
	text: string
	group: string | null
	/** Mastery background art. */
	effectImage: string | null
	/** Costs no passive point. */
	free: boolean
	/** The game hides the links into this node. */
	hideLinks: boolean
	blighted: boolean
	/** Any one of these node or variant effect IDs opens the node, for this ascendancy only when set. */
	unlock: { nodes: string[]; ascendancy: string | null } | null
	/** A multiple-choice parent. Its options name it in choiceParent. */
	choice: boolean
	choiceParent: string | null
	/** Effects to choose from. Their IDs can appear in other nodes' unlock lists. */
	variants: { id: string; text: string }[]
	/** Versions of this node, keyed by class name or alternate ascendancy name. */
	overrides: Record<string, Override>
	/** Ascendancy art slot, on ascendancy starts. */
	artSlot: number | null
	/** Ascendancies with no nodes of their own that override this ascendancy's nodes, on its start. */
	alternates: { name: string; artSlot: number }[]
	/** Shown at the spot of gated nodes until a choice reveals them, such as "Warband: Training". It does nothing. */
	placeholder: boolean
	/** Size in tree units of the jewel radius that the text names, such as the Medium Radius of Entwined Realities. */
	radius: number | null
}
export type Override = { name: string; icon: string | null; text: string; stats: string[] }
export type Graph = Map<string, PassiveNode>

/**
 * Entwined Realities: notables and small passives within the node's radius of an allocated keystone need no path, and
 * give no path on. Catalogs from before the radius field get PoB2's Medium radius (1150) times
 * PassiveTreeJewelDistanceMultiplier (0.84).
 */
export const keystoneRadius = (leap: Pick<PassiveNode, 'radius'>) => leap.radius ?? 1150 * 0.84
export const keystoneLeap =
	/Medium Radius of allocated Keystone Passive Skills can be allocated without being connected/i

const passiveKinds = new Set<Entry['kind']>(['keystone', 'notable', 'node'])
const terminalTypes = new Set(['keystone', 'mastery'])
const text = (value: unknown) => (typeof value === 'string' && value ? value : null)
const same = (a: string | null, b: string | undefined) => Boolean(a && b && a.toLowerCase() === b.toLowerCase())
const list = <T>(value: unknown) => (Array.isArray(value) ? (value as T[]) : [])
const record = <T>(value: unknown) =>
	value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, T>) : {}

// Catalogs stay loaded per isolate, so each one builds its graph once. Callers must not change the graph.
const graphs = new WeakMap<Entry[], Graph>()

export function passiveGraph(entries: Entry[]): Graph {
	const cached = graphs.get(entries)
	if (cached) return cached
	const graph: Graph = new Map()
	for (const entry of entries) {
		const { x, y, type, neighbors, terminal, arcs, unlock, choiceParent, artSlot } = entry.fields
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
			ascendancyId: text(entry.fields.ascendancyId),
			neighbors: Array.isArray(neighbors) ? neighbors.filter(id => typeof id === 'string') : [],
			stats: entry.stats,
			icon: text(entry.fields.icon),
			arcs: arcs && typeof arcs === 'object' ? (arcs as PassiveNode['arcs']) : {},
			// Choice options end a path: the parent is their only way in.
			terminal:
				terminal === true || terminalTypes.has(nodeType) || entry.kind === 'keystone' || Boolean(choiceParent),
			start: nodeType === 'start' || nodeType === 'ascendancy-start',
			text: entry.text,
			group: text(entry.fields.group),
			effectImage: text(entry.fields.effectImage),
			free: entry.fields.free === true,
			hideLinks: entry.fields.hideLinks === true,
			blighted: entry.fields.blighted === true,
			unlock: unlock
				? {
						nodes: list<string>(record(unlock).nodes),
						ascendancy: text(record(unlock).ascendancy)
					}
				: null,
			choice: entry.fields.choice === true,
			choiceParent: text(choiceParent),
			variants: list(entry.fields.variants),
			overrides: Object.fromEntries(
				Object.entries(record<Partial<Override>>(entry.fields.overrides)).map(([key, value]) => [
					key,
					{
						name: value.name ?? entry.name,
						icon: value.icon ?? null,
						text: value.text ?? '',
						stats: value.stats ?? []
					}
				])
			),
			artSlot: typeof artSlot === 'number' ? artSlot : null,
			alternates: list(entry.fields.alternates),
			placeholder: false,
			radius: typeof entry.fields.radius === 'number' ? entry.fields.radius : null
		})
	}
	const gated = [...graph.values()].filter(node => node.unlock)
	for (const node of graph.values())
		node.placeholder = !node.unlock && gated.some(other => Math.hypot(other.x - node.x, other.y - node.y) < 5)
	for (const node of graph.values())
		for (const id of node.neighbors) {
			const other = graph.get(id)
			if (other && !other.neighbors.includes(node.id)) other.neighbors.push(node.id)
		}
	for (const node of graph.values()) node.neighbors = node.neighbors.filter(id => graph.has(id))
	graphs.set(entries, graph)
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
	/** An ascendancy or alternate ascendancy name, such as Abyssal Lich. */
	ascendancy?: string
	target?: string
	/** Extra allocations per weapon set, checked together with the shared nodes. */
	weaponSets?: Record<string, string[]>
	/** Nodes allocated by items. They need no connection and give no path. */
	granted?: string[]
	/** Variant node ID to the chosen effect ID. */
	choices?: Record<string, string>
}

/** Which nodes a class and ascendancy may use, where their paths start, and the names they see. */
export function classRules(graph: Graph, className: string, ascendancyName?: string) {
	const requested = ascendancyName || undefined
	// An alternate ascendancy uses its base ascendancy's nodes with its own overrides.
	const base = requested
		? [...graph.values()].find(node => node.alternates.some(a => same(a.name, requested)))?.ascendancy
		: undefined
	const ascendancy = base ?? requested
	const version = (node: PassiveNode) => {
		const keys = Object.keys(node.overrides)
		const key = keys.find(k => base && same(k, requested)) ?? keys.find(k => same(k, className))
		return key ? node.overrides[key] : undefined
	}
	const allowedClass = (node: PassiveNode) => node.classes.some(c => same(c, className))
	return {
		requested,
		ascendancy,
		version,
		label: (node: PassiveNode) => version(node)?.name ?? node.name,
		allowedClass,
		legal: (node: PassiveNode) =>
			!(
				(node.ascendancy && !same(node.ascendancy, ascendancy)) ||
				(node.start && !node.ascendancy && !allowedClass(node))
			),
		roots: [...graph.values()].filter(
			node => node.start && allowedClass(node) && (!node.ascendancy || same(node.ascendancy, ascendancy))
		)
	}
}

export function analyzeTree(graph: Graph, input: TreeInput) {
	const findings: Finding[] = []
	const skipped: string[] = []
	const { requested, ascendancy, version, label, legal, roots } = classRules(graph, input.className, input.ascendancy)
	const granted = new Set(input.granted ?? [])
	const chosen = new Set([...input.nodes, ...Object.values(input.weaponSets ?? {}).flat()])
	const allocated = new Set([...chosen, ...granted])
	const choices = input.choices ?? {}
	for (const [id, effect] of Object.entries(choices)) {
		const node = graph.get(id)
		if (!(allocated.has(id) && node)) continue
		if (!node.variants.length)
			skipped.push(`No catalog variants for ${label(node)}. Cannot check effect ${effect}.`)
		else if (!node.variants.some(option => option.id === effect))
			findings.push({
				severity: 'error',
				code: 'invalid-variant',
				message: `Effect ${effect} does not belong to ${label(node)}.`,
				evidence: [id, effect]
			})
	}
	const owners = new Map<string, PassiveNode>()
	for (const node of graph.values()) for (const variant of node.variants) owners.set(variant.id, node)
	const taken = [...allocated].flatMap(id => graph.get(id) ?? [])
	const leap = taken.find(node => legal(node) && keystoneLeap.test(node.text))
	const keystones = leap ? taken.filter(node => node.kind === 'keystone') : []
	const leaps = (node: PassiveNode) =>
		node.kind !== 'keystone' &&
		!['mastery', 'socket'].includes(node.type) &&
		!(node.start || node.ascendancy || node.blighted) &&
		keystones.some(keystone => Math.hypot(keystone.x - node.x, keystone.y - node.y) <= keystoneRadius(leap!))

	/** Unknown when the requirement is an effect of an allocated variant node with no choice given. */
	function unlockState(node: PassiveNode): 'met' | 'locked' | 'unknown' {
		if (!node.unlock) return 'met'
		if (node.unlock.ascendancy && !same(node.unlock.ascendancy, ascendancy)) return 'locked'
		let unknown = false
		for (const id of node.unlock.nodes) {
			const owner = owners.get(id)
			const pick = owner && allocated.has(owner.id) ? (choices[owner.id] ?? null) : undefined
			if (allocated.has(id) || pick === id) return 'met'
			if (pick === null) unknown = true
		}
		return unknown ? 'unknown' : 'locked'
	}
	const open = (node: PassiveNode) => unlockState(node) === 'met'
	const possiblyOpen = (node: PassiveNode) => unlockState(node) !== 'locked'
	function needs(node: PassiveNode) {
		const options = (node.unlock?.nodes ?? []).map(id => {
			const known = graph.get(id)
			const owner = owners.get(id)
			if (known) return label(known)
			const effect = owner?.variants.find(variant => variant.id === id)?.text.split('\n')[0]
			return owner ? `${label(owner)} set to "${effect}"` : `node ${id}`
		})
		return [
			node.unlock?.ascendancy && `the ${node.unlock.ascendancy} ascendancy`,
			options.length > 1 ? `one of ${options.join(', ')}` : options[0]
		]
			.filter(Boolean)
			.join(' and ')
	}

	const missing = [...chosen].filter(id => !graph.has(id))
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
			`The ${requested} ascendancy start is not in this catalog's tree, so its nodes were not path-checked.`
		)
	for (const id of input.nodes) {
		const node = graph.get(id)
		if (node?.ascendancy && !same(node.ascendancy, ascendancy))
			findings.push({
				severity: 'error',
				code: 'wrong-ascendancy',
				message: `${label(node)} belongs to the ${node.ascendancy} ascendancy, not ${requested ?? 'this build'}.`,
				evidence: [node.id]
			})
	}
	const options = new Map<string, PassiveNode[]>()
	for (const id of chosen) {
		const node = graph.get(id)
		if (!node) continue
		if (node.choiceParent) options.set(node.choiceParent, [...(options.get(node.choiceParent) ?? []), node])
		if (!possiblyOpen(node))
			findings.push({
				severity: 'warning',
				code: 'locked-node',
				message: `${label(node)} is allocated, but it needs ${needs(node)}.`,
				evidence: [node.id]
			})
	}
	for (const [parent, picked] of options)
		if (picked.length > 1) {
			const owner = graph.get(parent)
			findings.push({
				severity: 'error',
				code: 'multiple-choices',
				message: `${owner ? label(owner) : `Node ${parent}`} allows one option, but ${picked.map(label).join(' and ')} are allocated.`,
				evidence: picked.map(node => node.id)
			})
		}

	function reach(allocated: Set<string>, strict: boolean, unlocked: (node: PassiveNode) => boolean) {
		const parent = new Map<string, string | null>(roots.map(node => [node.id, null]))
		const queue = roots.map(node => node.id)
		for (let index = 0; index < queue.length; index++) {
			const node = graph.get(queue[index])!
			if (strict && node.terminal && parent.get(node.id) !== null) continue
			for (const next of node.neighbors) {
				if (parent.has(next) || !allocated.has(next) || granted.has(next)) continue
				const candidate = graph.get(next)!
				if (!(legal(candidate) && unlocked(candidate))) continue
				parent.set(next, node.id)
				queue.push(next)
			}
		}
		return parent
	}

	function connect(nodes: string[], suffix: string) {
		const allocated = new Set(nodes)
		const strict = reach(allocated, true, possiblyOpen)
		const relaxed = reach(allocated, false, possiblyOpen)
		const loose = nodes.filter(id => graph.has(id) && !granted.has(id) && !strict.has(id) && !leaps(graph.get(id)!))
		for (const id of loose) {
			const node = graph.get(id)!
			if (!(legal(node) && possiblyOpen(node)) || (node.ascendancy && !ascendancyRoot)) continue
			let blocker: PassiveNode | undefined
			for (let step = relaxed.get(id); step; step = relaxed.get(step)) {
				const candidate = graph.get(step)!
				if (candidate.terminal) blocker = candidate
			}
			findings.push({
				severity: 'error',
				code: blocker ? 'path-through-terminal' : 'disconnected',
				message: blocker
					? `${label(node)}${suffix} connects only through ${label(blocker)}. Paths cannot pass through a ${blocker.type}.`
					: `${label(node)}${suffix} is not connected to the ${input.className} start.`,
				evidence: blocker ? [node.id, blocker.id] : [node.id]
			})
		}
		return strict
	}

	// PoB stores the union in Spec.nodes. A path may only use one weapon set at a time.
	const exclusive = new Set(Object.values(input.weaponSets ?? {}).flat())
	const shared = input.nodes.filter(id => !exclusive.has(id))
	const reached = new Set(connect(shared, '').keys())
	for (const [set, nodes] of Object.entries(input.weaponSets ?? {}))
		for (const id of connect([...shared, ...nodes], ` (weapon set ${set})`).keys()) reached.add(id)

	// Cheapest-first search outward from the connected allocation through legal, open, passable nodes.
	// Free nodes cost 0, so each cost bucket can grow while it is read. A shared path never uses a weapon set's nodes.
	const connected = reach(new Set(shared), true, open)
	const distance = new Map<string, number>()
	const previous = new Map<string, string>()
	const buckets = [
		[...connected.keys()].filter(id => {
			const node = graph.get(id)!
			return !node.terminal || connected.get(id) === null
		})
	]
	for (let cost = 0; cost < buckets.length; cost++)
		for (const id of buckets[cost]) {
			if ((distance.get(id) ?? 0) < cost) continue
			for (const next of graph.get(id)!.neighbors) {
				const node = graph.get(next)!
				const step = cost + (node.free ? 0 : 1)
				if (
					connected.has(next) ||
					granted.has(next) ||
					exclusive.has(next) ||
					node.placeholder ||
					!legal(node) ||
					!open(node)
				)
					continue
				if (step >= (distance.get(next) ?? Number.POSITIVE_INFINITY)) continue
				distance.set(next, step)
				previous.set(next, id)
				if (!node.terminal) {
					buckets[step] ??= []
					buckets[step].push(next)
				}
			}
		}
	// Entwined Realities nodes can be bought alone. They stay out of the search because they open no path on.
	const alone = new Map<string, number>()
	for (const node of graph.values()) {
		const cost = node.free ? 0 : 1
		if (!leaps(node) || connected.has(node.id) || allocated.has(node.id) || node.placeholder) continue
		if (legal(node) && open(node) && cost < (distance.get(node.id) ?? Number.POSITIVE_INFINITY))
			alone.set(node.id, cost)
	}

	const trace = (id: string) => {
		const steps: string[] = []
		for (let step: string | undefined = id; step && !connected.has(step); step = previous.get(step))
			steps.unshift(step)
		return steps
	}
	let path: string[] | null = null
	const target = input.target ? graph.get(input.target) : undefined
	if (input.target && !target) skipped.push(`Target "${input.target}" is not in this catalog's tree.`)
	else if (target && (reached.has(target.id) || (allocated.has(target.id) && leaps(target)))) path = []
	else if (target && alone.has(target.id)) path = [target.id]
	else if (target && distance.has(target.id)) path = trace(target.id)
	else if (target && !open(target))
		findings.push({
			severity: 'warning',
			code: 'locked-target',
			message: `${label(target)} needs ${needs(target)}.`,
			evidence: [target.id]
		})
	else if (target)
		findings.push({
			severity: 'warning',
			code: 'no-legal-path',
			message: legal(target)
				? `There is no legal path from this allocation to ${label(target)}.`
				: `${label(target)} is not available to ${[input.className, requested].filter(Boolean).join(' ')}.`,
			evidence: [target.id]
		})

	const nearby = [...new Map([...distance, ...alone])]
		.map(([id, cost]) => ({ node: graph.get(id)!, cost }))
		.filter(({ node }) => (node.kind === 'notable' || node.kind === 'keystone') && !input.nodes.includes(node.id))
		.map(({ node, cost }) => ({ node, cost, name: label(node) }))
		.sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name))
		.slice(0, 12)
		.map(({ node, cost, name }) => ({
			id: node.id,
			name,
			kind: node.kind,
			cost,
			stats: version(node)?.stats ?? node.stats,
			text: version(node)?.text ?? node.text,
			/** Nodes to allocate, in order, ending at this one. */
			path: alone.has(node.id) ? [node.id] : trace(node.id)
		}))

	return {
		connected: [...reached],
		disconnected: input.nodes.filter(
			id =>
				graph.has(id) &&
				!granted.has(id) &&
				!reached.has(id) &&
				!leaps(graph.get(id)!) &&
				!(graph.get(id)!.ascendancy && !ascendancyRoot)
		),
		path,
		cost: path ? path.filter(id => !graph.get(id)!.free).length : null,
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

// PoB2's act estimate in Modules/Build.lua: the level each act starts at and the quest points earned by then.
const ACTS = [
	[16, 4],
	[33, 8],
	[46, 12],
	[54, 16],
	[61, 20],
	[65, 24]
] as const

/** Passive points at a level, as Path of Building estimates them: one per level after the first, plus quest points. */
export const passivePoints = (level: number) => level - 1 + (ACTS.filter(([at]) => level >= at).at(-1)?.[1] ?? 0)

export type Allocation = { nodes: string[]; weaponSets: Record<string, string[]> }

/**
 * Removes allocations until the tree costs at most `budget` points and every remaining node still reaches the class
 * start. Shared nodes cost a point each, and weapon-set nodes cost the points of the fullest set, as in Path of
 * Building. Start, free and ascendancy passives cost nothing and stay. With `measure`, which returns a goal value per
 * allocation with the current one first, the dead-end path that loses the least per point goes first. Without it,
 * the leaf farthest from the start goes first.
 */
export async function fitTree(
	graph: Graph,
	input: Pick<TreeInput, 'nodes' | 'weaponSets' | 'className' | 'ascendancy'> & { keep: string[]; budget: number },
	measure?: (allocations: Allocation[]) => Promise<(number | null)[]>
) {
	const { label, legal, roots } = classRules(graph, input.className, input.ascendancy)
	const starts = new Set(roots.map(node => node.id))
	const keep = new Set(input.keep)
	const sets = new Map(Object.entries(input.weaponSets ?? {}).map(([set, nodes]) => [set, new Set(nodes)]))
	const shared = new Set(input.nodes.filter(id => ![...sets.values()].some(set => set.has(id))))
	const owner = (id: string) => [...sets.values()].find(set => set.has(id)) ?? (shared.has(id) ? shared : undefined)
	const countable = (id: string) => {
		const node = graph.get(id)
		return !(node?.start || node?.free || node?.ascendancy)
	}
	const count = (nodes: Set<string>) => [...nodes].filter(countable).length
	const fullest = () => Math.max(0, ...[...sets.values()].map(count))
	const cost = () => count(shared) + fullest()
	const allocation = (drop: string[] = []): Allocation => ({
		nodes: [...shared, ...[...sets.values()].flatMap(set => [...set])].filter(id => !drop.includes(id)),
		weaponSets: Object.fromEntries(
			[...sets].map(([set, nodes]) => [set, [...nodes].filter(id => !drop.includes(id))])
		)
	})
	/** Removes a node and returns how to put it back. */
	const take = (id: string) => {
		const set = owner(id)
		set?.delete(id)
		return () => set?.add(id)
	}

	/** Steps from the class start per reached node. A shared path never uses weapon-set passives, as in analyzeTree. */
	function reached() {
		const reach = (nodes: Set<string>) => {
			const steps = new Map([...starts].map(id => [id, 0]))
			const queue = [...starts]
			for (let index = 0; index < queue.length; index++) {
				const node = graph.get(queue[index])!
				if (node.terminal && !starts.has(node.id)) continue
				for (const next of node.neighbors) {
					if (steps.has(next) || !nodes.has(next) || !legal(graph.get(next)!)) continue
					steps.set(next, steps.get(node.id)! + 1)
					queue.push(next)
				}
			}
			return steps
		}
		const all = reach(shared)
		for (const set of sets.values())
			for (const [id, steps] of reach(new Set([...shared, ...set]))) if (!all.has(id)) all.set(id, steps)
		return all
	}
	function removable(id: string, before: Map<string, number>) {
		const set = owner(id)
		if (!(graph.has(id) && set && countable(id)) || keep.has(id)) return false
		// A node in a smaller weapon set frees no point.
		if (set !== shared && count(set) < fullest()) return false
		const undo = take(id)
		const after = reached()
		undo()
		return [...before.keys()].every(other => other === id || after.has(other))
	}
	/** The leaf and the plain travel nodes that only lead to it, tip first. */
	function branch(tip: string) {
		const chain = [tip]
		const undo = [take(tip)]
		for (;;) {
			const next = graph.get(chain.at(-1)!)!.neighbors.filter(id => {
				const node = graph.get(id)!
				return (
					owner(id) &&
					node.type === 'small' &&
					node.neighbors.filter(other => owner(other) || starts.has(other)).length === 1 &&
					removable(id, reached())
				)
			})
			if (next.length !== 1) break
			chain.push(next[0])
			undo.push(take(next[0]))
		}
		for (const step of undo.reverse()) step()
		return chain
	}

	const before = cost()
	const losses = new Map<string, number | null>()
	const removed: { id: string; loss: number | null }[] = []
	while (cost() > input.budget) {
		const current = reached()
		const leaves = allocation().nodes.filter(id => removable(id, current))
		if (!leaves.length) break
		let pick: string[]
		let loss: number | null = null
		if (measure) {
			const branches = leaves.map(branch)
			const fresh = branches.filter(nodes => !losses.has(nodes.join()))
			if (fresh.length) {
				const [base, ...values] = await measure([allocation(), ...fresh.map(nodes => allocation(nodes))])
				fresh.forEach((nodes, at) => {
					const value = values[at]
					losses.set(nodes.join(), base === null || value === null ? null : base - value)
				})
			}
			const excess = cost() - input.budget
			// Removing part of a path loses its tip, so a path longer than the excess saves only the excess.
			const score = (nodes: string[]) =>
				(losses.get(nodes.join()) ?? Number.POSITIVE_INFINITY) / Math.min(nodes.length, excess)
			pick = branches.reduce((best, nodes) =>
				score(nodes) < score(best) || (score(nodes) === score(best) && nodes.length < best.length)
					? nodes
					: best
			)
			const total = losses.get(pick.join()) ?? null
			loss = total === null ? null : total / pick.length
		} else {
			const steps = (id: string) => current.get(id) ?? Number.POSITIVE_INFINITY
			pick = [
				leaves.reduce((best, id) =>
					steps(id) > steps(best) || (steps(id) === steps(best) && Number(id) > Number(best)) ? id : best
				)
			]
		}
		for (const id of pick) {
			if (cost() <= input.budget) break
			take(id)
			removed.push({ id, loss })
		}
	}

	const { nodes, weaponSets } = allocation()
	return {
		budget: input.budget,
		before,
		after: cost(),
		fits: cost() <= input.budget,
		kept: nodes.length,
		nodes,
		weaponSets,
		// Retake the last removal first: it cost the most per point, and a path comes before the notable it leads to.
		removed: removed.reverse().map(({ id, loss }) => {
			const node = graph.get(id)!
			return { id, name: label(node), kind: node.kind, loss_per_point: loss }
		}),
		ranked: Boolean(measure)
	}
}
