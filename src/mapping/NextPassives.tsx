import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import type { NormalizedBuild } from '../../workers/src/build'
import { buildEdit, editBuild } from '../../workers/src/build/model'
import { defenceStats, engineOptions } from '../../workers/src/combat/service'
import type { Calculation } from '../../workers/src/engine'
import { activeWeaponSets } from '../../workers/src/rules/validate'
import { browserCalculator } from '../combat/local'
import { format, Notes, statLabel } from '../combat/shared'
import { useBuild } from '../lib/build'
import { trpc } from '../lib/trpc'
import { Findings, Snapshot } from '../rules/shared'

const goals = { CombinedDPS: 'Main skill DPS', TotalEHP: 'Effective health' } as const
type Goal = keyof typeof goals
type Stats = Record<string, number>
/** Fresh PoB output for one path, or why it has none. */
type Outcome = { stats: Stats } | { error: string }
/** Results belong to the build and revision in `key`, so a changed build never shows them. */
type Ranking = {
	key: string
	pending: boolean
	base?: Calculation
	paths: Record<string, Outcome>
	error?: string
}

const message = (error: unknown) => (error instanceof Error ? error.message : 'Calculation failed.')
const percent = (before: number, after: number) =>
	before && Number.isFinite(after) ? (after / before - 1) * 100 : null
const signed = (value: number) => `${value > 0 ? '+' : ''}${format(value)}%`
const tone = (value: number | null) => (!value ? 'muted' : value > 0 ? 'delta-pos' : 'delta-neg')

/** The build with a path added to its shared passives. Weapon-set passives and saved choices stay as they are. */
const withPath = (build: NormalizedBuild, path: string[]) =>
	editBuild(build.xml, [buildEdit.parse({ op: 'nodes', id: build.active.tree, nodes: [...build.nodes, ...path] })])

/** Cheapest legal paths to nearby notables, and their PoB gain per passive point on request. */
export function NextPassives({ build }: { build: NormalizedBuild }) {
	const titleId = useId()
	const { revision, build: draft, dirty, setBuild } = useBuild()
	const graph = trpc.rules.graph.useQuery({ revision })
	const analysis = trpc.rules.tree.useMutation()
	const { mutate } = analysis
	const snapshot = graph.data?.snapshot.revision
	const weaponSets = activeWeaponSets(build)
	useEffect(() => {
		if (!snapshot) return
		mutate({
			nodes: build.nodes,
			class_name: build.className,
			ascendancy: build.ascendancy || undefined,
			tree_version: build.treeVersion || undefined,
			weapon_sets: activeWeaponSets(build),
			choices: build.treeSets.find(set => set.id === build.active.tree)?.overrides.variants,
			revision: snapshot
		})
	}, [build, snapshot, mutate])
	const byId = useMemo(() => new Map(graph.data?.nodes.map(node => [node.id, node])), [graph.data])

	const [goal, setGoal] = useState<Goal>('CombinedDPS')
	const [ranking, setRanking] = useState<Ranking>()
	const [notice, setNotice] = useState<{ text: string; draft?: string; undo?: () => void }>()
	const controller = useRef<AbortController>(null)
	const key = `${snapshot}\n${build.xml}`
	// biome-ignore lint/correctness/useExhaustiveDependencies: A new build or revision, or leaving the page, stops the calculation.
	useEffect(() => () => controller.current?.abort(), [key])
	const current = ranking?.key === key ? ranking : undefined
	const isDraft = draft?.xml === build.xml
	const result =
		analysis.variables?.nodes === build.nodes && analysis.variables.revision === snapshot
			? analysis.data
			: undefined
	const nearby = result?.nearby ?? []

	async function rank() {
		controller.current?.abort()
		const request = new AbortController()
		controller.current = request
		const calculate = browserCalculator(request.signal, snapshot)
		const options = engineOptions(build, { build: build.xml, clean: false })
		let state: Ranking = { key, pending: true, paths: {} }
		const publish = (patch: Partial<Ranking>) => {
			state = { ...state, ...patch }
			if (!request.signal.aborted) setRanking(state)
		}
		publish({})
		try {
			const [base] = await calculate([options])
			publish({ base })
			// One PoB worker at a time keeps memory low, and each path shows as soon as it lands.
			for (const item of nearby) {
				let outcome: Outcome
				try {
					const [after] = await calculate([{ ...options, xml: withPath(build, item.path).xml }])
					if (JSON.stringify(after.version) !== JSON.stringify(base.version))
						throw new Error('The calculator release changed during ranking. Rank again.')
					if (after.skill !== base.skill || after.weaponSet !== base.weaponSet)
						throw new Error('This path changes the active skill or weapon set.')
					outcome = { stats: after.stats }
				} catch (error) {
					if (request.signal.aborted) return
					outcome = { error: message(error) }
				}
				publish({ paths: { ...state.paths, [item.path.join()]: outcome } })
			}
			publish({ pending: false })
		} catch (error) {
			publish({ pending: false, error: message(error) })
		}
	}

	function cancel() {
		controller.current?.abort()
		setRanking(value => value && { ...value, pending: false })
	}

	function add(name: string, path: string[]) {
		let next: NormalizedBuild
		try {
			next = withPath(build, path)
		} catch (error) {
			return setNotice({ text: message(error) })
		}
		setBuild(next, true)
		setNotice({
			text: `Added ${name} to your draft. Your compare baseline did not change.`,
			draft: next.xml,
			undo: () => {
				setBuild(build, dirty)
				setNotice(undefined)
			}
		})
	}

	const label = (id: string) => {
		const node = byId.get(id)
		return (node?.overrides[build.ascendancy] ?? node?.overrides[build.className])?.name ?? node?.name ?? id
	}
	const base = current?.base?.stats
	const rows = nearby.map(item => {
		const steps = item.path.flatMap(id => byId.get(id) ?? [])
		const attributes = steps.filter(node => node.text.includes('any Attribute')).length
		const choices = steps.filter((node, at) => node.variants.length || (node.choice && at === steps.length - 1))
		const outcome = current?.paths[item.path.join()]
		const after = outcome && 'stats' in outcome ? outcome.stats : undefined
		const change = (stat: string) => (base && after ? percent(base[stat], after[stat]) : null)
		const gain = change(goal)
		return {
			...item,
			ascendancy: Boolean(byId.get(item.id)?.ascendancy),
			via: item.path.slice(0, -1).map(label),
			notes: [
				...(attributes
					? [
							`Choose an attribute for ${attributes} "+5 to any Attribute" passive${attributes === 1 ? '' : 's'} in Path of Building. These gains may not include ${attributes === 1 ? 'it' : 'them'}.`
						]
					: []),
				...choices.map(
					node =>
						`Choose an effect for ${label(node.id)} in Path of Building. These gains may not include it.`
				)
			],
			error: outcome && 'error' in outcome ? outcome.error : undefined,
			after,
			change,
			// Free paths rank by their whole gain.
			perPoint: gain === null ? null : gain / Math.max(item.cost, 1),
			losses: base && after ? defenceStats.filter(stat => after[stat] < base[stat]) : []
		}
	})
	const ranked = base
		? rows.toSorted((a, b) => (b.perPoint ?? Number.NEGATIVE_INFINITY) - (a.perPoint ?? Number.NEGATIVE_INFINITY))
		: rows
	const done = Object.keys(current?.paths ?? {}).length
	const error = graph.error ?? analysis.error

	return (
		<section className="panel" aria-labelledby={titleId}>
			<div className="table-head">
				<h2 id={titleId}>Next passives</h2>
				<div className="actions items-end">
					<label>
						Rank by
						<select value={goal} onChange={event => setGoal(event.target.value as Goal)}>
							{Object.entries(goals).map(([value, text]) => (
								<option key={value} value={value}>
									{text} per point
								</option>
							))}
						</select>
					</label>
					{current?.pending ? (
						<button type="button" className="outline-button" onClick={cancel}>
							Cancel
						</button>
					) : (
						<button type="button" className="primary-button" disabled={!nearby.length} onClick={rank}>
							{current ? 'Rank again' : 'Rank with PoB'}
						</button>
					)}
				</div>
			</div>
			<p className="muted text-sm">
				The cheapest legal paths to the nearest 12 notables or keystones. Costs count passive points from your
				allocation. Vaalglass does not know how many points you have left.
				{weaponSets &&
					Object.keys(weaponSets).length > 0 &&
					' Paths add shared passives. Weapon-set passives stay as saved.'}{' '}
				Ranking runs Path of Building in your browser, one path at a time.
			</p>
			{!isDraft && (
				<p className="meta-strip">Open this build as your draft to add a path or show it on the tree.</p>
			)}
			{error && (
				<p role="alert" className="error">
					{error.message}
				</p>
			)}
			{current?.error && (
				<p role="alert" className="error">
					{current.error} Your build did not change.
				</p>
			)}
			<p role="status" className="meta-strip">
				{current?.pending
					? `Calculating ${current.base ? `path ${Math.min(done + 1, nearby.length)} of ${nearby.length}` : 'your build'}…`
					: (notice?.text ?? '')}
				{!current?.pending && notice?.undo && draft?.xml === notice.draft && (
					<>
						{' '}
						<button type="button" className="table-link" onClick={notice.undo}>
							Undo
						</button>
					</>
				)}
			</p>
			{base && !base[goal] && (
				<p className="muted">PoB calculated no {goals[goal]} for this build. Rank by the other goal.</p>
			)}
			{!(error || result) && <p className="muted">Finding nearby paths…</p>}
			{graph.data && !graph.data.nodes.length && <p className="muted">No passive tree data in this catalog.</p>}
			{result && !nearby.length && <p className="muted">No unallocated notable has a legal path from here.</p>}
			{ranked.length > 0 && (
				<ol className="flex flex-col">
					{ranked.map(row => (
						<li
							key={row.id}
							className="flex flex-col gap-1.5 border-(--outline) border-b py-3 last:border-b-0"
						>
							<div className="table-head">
								<h3>
									{row.name}
									{(row.kind === 'keystone' || row.ascendancy) && (
										<span className="muted">
											{' '}
											·{' '}
											{[row.ascendancy && 'ascendancy', row.kind === 'keystone' && 'keystone']
												.filter(Boolean)
												.join(' ')}
										</span>
									)}
								</h3>
								<span className="badge num">
									{row.cost === 0
										? 'Free'
										: `${row.cost} ${row.ascendancy ? 'ascendancy ' : ''}pt${row.cost === 1 ? '' : 's'}`}
								</span>
							</div>
							{row.via.length > 0 && <p className="meta-strip">via {row.via.join(' → ')}</p>}
							{row.text && <p className="muted whitespace-pre-line text-sm">{row.text}</p>}
							{base && row.after && (
								<div className="chip-row num text-sm">
									{(Object.keys(goals) as Goal[]).map(stat => {
										const change = row.change(stat)
										return (
											<span key={stat} className="badge">
												{goals[stat]}{' '}
												<span className={tone(change)}>
													{change === null ? '—' : signed(change)}
												</span>
												{stat === goal && change !== null && row.cost > 1 && (
													<span className={tone(change)}>
														({signed(change / row.cost)}/pt)
													</span>
												)}
											</span>
										)
									})}
									{row.losses.map(stat => (
										<span key={stat} className="badge badge-neg">
											{statLabel(stat)} {format(base[stat])} → {format(row.after?.[stat])}
										</span>
									))}
								</div>
							)}
							{row.error && <p className="error text-sm">Not calculated: {row.error}</p>}
							{row.notes.map(note => (
								<p key={note} className="meta-strip">
									{note}
								</p>
							))}
							{isDraft && (
								<div className="actions">
									<button
										type="button"
										className="compact-button outline-button"
										aria-label={`Add to draft: ${row.name}`}
										onClick={() => add(row.name, row.path)}
									>
										Add to draft
									</button>
									<Link
										to={`/tree?target=${encodeURIComponent(row.id)}`}
										aria-label={`Show on tree: ${row.name}`}
									>
										Show on tree
									</Link>
								</div>
							)}
						</li>
					))}
				</ol>
			)}
			{current?.base && (
				<>
					<p className="meta-strip">
						PoB2 · {current.base.skill} · Set {current.base.weaponSet} · changes against your build as it is
						now
					</p>
					<Notes title="Unsupported build details" items={current.base.unsupported} />
				</>
			)}
			{result && (result.findings.length > 0 || result.skipped.length > 0) && (
				<Findings findings={result.findings} skipped={result.skipped} />
			)}
			<Snapshot snapshot={graph.data?.snapshot} />
		</section>
	)
}
