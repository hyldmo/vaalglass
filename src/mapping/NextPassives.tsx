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
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Panel } from '../ui/panel'
import { Select } from '../ui/select'
import type { DraftProps } from './Mapping'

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
const tone = (value: number | null) =>
	!value ? 'muted text-muted' : value > 0 ? 'delta-pos text-[#a9d494]' : 'delta-neg text-[#ff9f96]'

/** The build with a path added to its shared passives. Weapon-set passives and saved choices stay as they are. */
const withPath = (build: NormalizedBuild, path: string[]) =>
	editBuild(build.xml, [buildEdit.parse({ op: 'nodes', id: build.active.tree, nodes: [...build.nodes, ...path] })])

/** Cheapest legal paths to nearby notables, and their PoB gain per passive point on request. */
export function NextPassives({ build, apply }: DraftProps) {
	const titleId = useId()
	const { revision } = useBuild()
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
	const [applyError, setApplyError] = useState('')
	const controller = useRef<AbortController>(null)
	const key = `${snapshot}\n${build.xml}`
	// biome-ignore lint/correctness/useExhaustiveDependencies: A new build or revision, or leaving the page, stops the calculation.
	useEffect(() => () => controller.current?.abort(), [key])
	const current = ranking?.key === key ? ranking : undefined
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
					const [after] = await calculate([
						engineOptions(withPath(build, item.path), { build: build.xml, clean: false })
					])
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
		try {
			setApplyError('')
			const next = withPath(build, path)
			cancel()
			apply(next, `Added ${name} to your draft.`)
		} catch (error) {
			setApplyError(message(error))
		}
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
		<Panel aria-labelledby={titleId}>
			<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
				<h2 id={titleId}>Next passives</h2>
				<div className="actions items-end">
					<Select
						label="Rank by"
						value={goal}
						onChange={setGoal}
						options={(Object.keys(goals) as Goal[]).map(value => ({
							value,
							label: `${goals[value]} per point`
						}))}
					/>
					{current?.pending ? (
						<Button type="button" variant="outline" onClick={cancel}>
							Cancel
						</Button>
					) : (
						<Button type="button" variant="primary" disabled={!nearby.length} onClick={rank}>
							{current ? 'Rank again' : 'Rank with PoB'}
						</Button>
					)}
				</div>
			</div>
			<p className="muted text-muted text-sm">
				The cheapest legal paths to the nearest 12 notables or keystones. Costs count passive points from your
				allocation. Vaalglass does not know how many points you have left.
				{weaponSets &&
					Object.keys(weaponSets).length > 0 &&
					' Paths add shared passives. Weapon-set passives stay as saved.'}{' '}
				Ranking runs Path of Building in your browser, one path at a time.
			</p>
			{applyError && (
				<p role="alert" className="error text-[#ffb0a7]">
					{applyError}
				</p>
			)}
			{error && (
				<p role="alert" className="error text-[#ffb0a7]">
					{error.message}
				</p>
			)}
			{current?.error && (
				<p role="alert" className="error text-[#ffb0a7]">
					{current.error} Your build did not change.
				</p>
			)}
			{current?.pending && (
				<p role="status" className="meta-strip text-[0.84rem] text-muted">
					Calculating{' '}
					{current.base ? `path ${Math.min(done + 1, nearby.length)} of ${nearby.length}` : 'your build'}…
				</p>
			)}
			{base && !base[goal] && (
				<p className="muted text-muted">
					PoB calculated no {goals[goal]} for this build. Rank by the other goal.
				</p>
			)}
			{!(error || result) && <p className="muted text-muted">Finding nearby paths…</p>}
			{graph.data && !graph.data.nodes.length && (
				<p className="muted text-muted">No passive tree data in this catalog.</p>
			)}
			{result && !nearby.length && (
				<p className="muted text-muted">No unallocated notable has a legal path from here.</p>
			)}
			{ranked.length > 0 && (
				<ol className="flex flex-col">
					{ranked.map(row => (
						<li key={row.id} className="flex flex-col gap-1.5 border-outline border-b py-3 last:border-b-0">
							<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
								<h3>
									{row.name}
									{(row.kind === 'keystone' || row.ascendancy) && (
										<span className="muted text-muted">
											{' '}
											·{' '}
											{[row.ascendancy && 'ascendancy', row.kind === 'keystone' && 'keystone']
												.filter(Boolean)
												.join(' ')}
										</span>
									)}
								</h3>
								<Badge className="num tabular-nums">
									{row.cost === 0
										? 'Free'
										: `${row.cost} ${row.ascendancy ? 'ascendancy ' : ''}pt${row.cost === 1 ? '' : 's'}`}
								</Badge>
							</div>
							{row.via.length > 0 && (
								<p className="meta-strip text-[0.84rem] text-muted">via {row.via.join(' → ')}</p>
							)}
							{row.text && <p className="muted whitespace-pre-line text-muted text-sm">{row.text}</p>}
							{base && row.after && (
								<div className="chip-row num flex flex-wrap items-center gap-1.5 text-sm tabular-nums">
									{(Object.keys(goals) as Goal[]).map(stat => {
										const change = row.change(stat)
										return (
											<Badge key={stat}>
												{goals[stat]}{' '}
												<span className={tone(change)}>
													{change === null ? '—' : signed(change)}
												</span>
												{stat === goal && change !== null && row.cost > 1 && (
													<span className={tone(change)}>
														({signed(change / row.cost)}/pt)
													</span>
												)}
											</Badge>
										)
									})}
									{row.losses.map(stat => (
										<Badge key={stat} className="badge-neg">
											{statLabel(stat)} {format(base[stat])} → {format(row.after?.[stat])}
										</Badge>
									))}
								</div>
							)}
							{row.error && <p className="error text-[#ffb0a7] text-sm">Not calculated: {row.error}</p>}
							{row.notes.map(note => (
								<p key={note} className="meta-strip text-[0.84rem] text-muted">
									{note}
								</p>
							))}
							<div className="actions">
								<Button
									type="button"
									variant="outline"
									className="compact-button min-h-8! px-[11px]! py-1! text-[0.86rem]!"
									aria-label={`Add to draft: ${row.name}`}
									onClick={() => add(row.name, row.path)}
								>
									Add to draft
								</Button>
								<Link
									to={`/tree?target=${encodeURIComponent(row.id)}`}
									aria-label={`Show on tree: ${row.name}`}
								>
									Show on tree
								</Link>
							</div>
						</li>
					))}
				</ol>
			)}
			{current?.base && (
				<>
					<p className="meta-strip text-[0.84rem] text-muted">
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
		</Panel>
	)
}
