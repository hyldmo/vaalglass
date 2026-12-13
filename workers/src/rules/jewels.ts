/** A recorded Timeless jewel outcome. Vaalglass never predicts unseen seeds. */
export type Observation = {
	game: string
	tree: string
	jewel: string
	tribute: string
	seed: number
	socket: string
	node: string
	outcome: string
	source: string
}
export type ObservationQuery = {
	game?: string
	tree?: string
	jewel?: string
	tribute?: string
	seed?: number
	socket?: string
	node?: string
	text?: string
}

const required = ['game', 'tree', 'jewel', 'tribute', 'socket', 'node', 'outcome', 'source'] as const

/** Keeps only complete records. This runs on catalog data and on lists pasted in the browser. */
export function parseObservations(value: unknown, defaults: Partial<Observation> = {}) {
	const observations: Observation[] = []
	let rejected = Array.isArray(value) ? 0 : 1
	for (const item of Array.isArray(value) ? value : []) {
		const record: Record<string, unknown> = { ...defaults, ...(item && typeof item === 'object' ? item : {}) }
		const seed = typeof record.seed === 'string' && record.seed.trim() ? Number(record.seed) : record.seed
		if (
			!(
				typeof seed === 'number' &&
				seed >= 0 &&
				Number.isSafeInteger(seed) &&
				required.every(key => typeof record[key] === 'string' && record[key].trim())
			)
		) {
			rejected++
			continue
		}
		const observation = { seed } as Observation
		for (const key of required) observation[key] = (record[key] as string).trim()
		observations.push(observation)
	}
	return { observations, rejected }
}

const same = (a: string, b?: string) => !b || a.toLowerCase() === b.trim().toLowerCase()
const key = (o: Observation) =>
	[o.game, o.tree, o.jewel, o.tribute, o.seed, o.socket, o.node]
		.map(part => String(part).toLowerCase())
		.join('\u0000')

/** Filters observations and flags any game, tree, jewel, tribute, seed, socket and node with two outcomes. */
export function searchObservations(observations: Observation[], query: ObservationQuery) {
	const groups = new Map<string, Observation[]>()
	for (const observation of observations) {
		const group = groups.get(key(observation))
		if (group) group.push(observation)
		else groups.set(key(observation), [observation])
	}
	const conflicting = new Set(
		[...groups].filter(([, group]) => new Set(group.map(o => o.outcome.toLowerCase())).size > 1).map(([id]) => id)
	)
	const text = query.text?.trim().toLowerCase()
	const matches = observations.filter(
		o =>
			same(o.game, query.game) &&
			same(o.tree, query.tree) &&
			same(o.jewel, query.jewel) &&
			same(o.tribute, query.tribute) &&
			same(o.socket, query.socket) &&
			same(o.node, query.node) &&
			(query.seed === undefined || o.seed === query.seed) &&
			(!text || `${o.node} ${o.outcome}`.toLowerCase().includes(text))
	)
	const conflicts = [...new Set(matches.map(key))]
		.filter(id => conflicting.has(id))
		.map(id => {
			const group = groups.get(id)!
			return { ...group[0], outcomes: [...new Set(group.map(o => o.outcome))], sources: group.map(o => o.source) }
		})
	return {
		total: matches.length,
		matches: matches.map(o => ({ ...o, conflict: conflicting.has(key(o)) })),
		conflicts
	}
}
