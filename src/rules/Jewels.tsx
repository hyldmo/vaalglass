import { useEffect, useMemo, useRef, useState } from 'react'
import { type Observation, parseObservations, type searchObservations } from '../../workers/src/rules/jewels'
import { useBuild } from '../lib/build'
import { trpc } from '../lib/trpc'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Page } from '../ui/page'
import { Panel } from '../ui/panel'
import { Select } from '../ui/select'
import { Textarea } from '../ui/textarea'
import { Snapshot } from './shared'

export function meta() {
	return [
		{ title: 'Timeless jewels · Vaalglass' },
		{
			name: 'description',
			content:
				'Pick an Undying Hate socket, tribute and seed, and review recorded passive outcomes in its radius.'
		}
	]
}

type Search = ReturnType<typeof searchObservations> & { id: number }

export default function Jewels() {
	const { revision } = useBuild()
	const [jewel, setJewel] = useState('')
	const [socket, setSocket] = useState<string | null>(null)
	const [tribute, setTribute] = useState('')
	const [seed, setSeed] = useState('')
	const [node, setNode] = useState('')
	const [local, setLocal] = useState<Observation[]>([])
	const [paste, setPaste] = useState('')
	const [notice, setNotice] = useState('')
	const [search, setSearch] = useState<Search | null>(null)
	const worker = useRef<Worker | null>(null)
	const request = useRef(0)

	const query = trpc.rules.jewel.useQuery(
		{ revision, jewel: jewel || undefined, socket: socket || undefined },
		{ placeholderData: previous => previous }
	)
	const data = query.data
	const current = data?.jewel
	const activeSocket = socket ?? data?.sockets[0]?.id ?? ''

	useEffect(() => {
		if (socket === null && data?.sockets[0]?.id) setSocket(data.sockets[0].id)
	}, [socket, data?.sockets])

	const seedNumber = seed.trim() === '' ? undefined : Number(seed)
	const seedError =
		seedNumber === undefined
			? ''
			: !Number.isSafeInteger(seedNumber) || seedNumber < 0
				? 'Seed must be a whole number.'
				: current?.seedMin != null &&
						current.seedMax != null &&
						(seedNumber < current.seedMin || seedNumber > current.seedMax)
					? `${current.seedMin}–${current.seedMax}`
					: ''
	const observations = useMemo(() => [...(data?.observations ?? []), ...local], [data?.observations, local])

	useEffect(() => {
		const instance = new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module' })
		instance.addEventListener('message', (event: MessageEvent<Search>) => {
			if (event.data.id === request.current) setSearch(event.data)
		})
		worker.current = instance
		return () => instance.terminate()
	}, [])

	useEffect(() => {
		request.current++
		worker.current?.postMessage({
			id: request.current,
			observations,
			query: {
				game: data?.snapshot.game,
				tree: data?.snapshot.tree,
				jewel: current?.name,
				tribute: tribute || undefined,
				seed: seedError ? undefined : seedNumber,
				socket: activeSocket || undefined,
				node: node || undefined
			}
		})
	}, [
		observations,
		data?.snapshot.game,
		data?.snapshot.tree,
		current?.name,
		tribute,
		seedNumber,
		seedError,
		activeSocket,
		node
	])

	const outcomes = new Map<string, Search['matches']>()
	for (const match of search?.matches ?? []) outcomes.set(match.node, [...(outcomes.get(match.node) ?? []), match])
	const nodeName = (id: string) => data?.nodes.find(item => item.id === id)?.name ?? id
	const socketName = (id: string) => data?.sockets.find(item => item.id === id)?.name ?? id

	function importObservations() {
		try {
			const resolve = (ref: string, list: { id: string; name: string }[]) =>
				list.find(item => item.id === ref || item.name.toLowerCase() === ref.toLowerCase())?.id ?? ref
			const { observations: added, rejected } = parseObservations(JSON.parse(paste), {
				game: data?.snapshot.game,
				tree: data?.snapshot.tree,
				jewel: current?.name,
				source: 'Local'
			})
			setLocal(previous => [
				...previous,
				...added.map(item => ({
					...item,
					socket: resolve(item.socket, data?.sockets ?? []),
					node: resolve(item.node, data?.nodes ?? [])
				}))
			])
			setNotice(`Added ${added.length}${rejected ? ` · skipped ${rejected}` : ''}`)
			setPaste('')
		} catch {
			setNotice('Invalid JSON array.')
		}
	}

	return (
		<Page>
			<h1>Timeless jewels</h1>
			{query.error && (
				<p role="alert" className="error text-[#ffb0a7]">
					{query.error.message}
				</p>
			)}
			{data && data.unknown.length > 0 && (
				<ul className="muted list-disc pl-5 text-muted text-sm">
					{data.unknown.map(line => (
						<li key={line}>{line}</li>
					))}
				</ul>
			)}
			<div className="grid">
				<Panel aria-labelledby="jewel-title">
					<h2 id="jewel-title">Jewel</h2>
					<Select
						label="Jewel"
						value={current?.id ?? ''}
						onChange={setJewel}
						options={
							data?.jewels.length
								? data.jewels.map(item => ({ value: item.id, label: `${item.name} · ${item.id}` }))
								: [{ value: '', label: 'No jewels' }]
						}
					/>
					<Select
						label="Socket"
						value={activeSocket}
						onChange={next => {
							setSocket(next)
							setNode('')
						}}
						options={[
							{ value: '', label: 'All sockets' },
							...(data?.sockets.map(item => ({ value: item.id, label: `${item.name} · ${item.id}` })) ??
								[])
						]}
					/>
					{current?.tributes ? (
						<Select
							label="Tribute"
							value={tribute}
							onChange={setTribute}
							options={[{ value: '', label: 'Any tribute' }, ...current.tributes]}
						/>
					) : (
						<label>
							Tribute
							<Input
								value={tribute}
								placeholder="Tribute name"
								onChange={event => setTribute(event.target.value)}
							/>
						</label>
					)}
					<label>
						Seed
						<Input
							inputMode="numeric"
							value={seed}
							placeholder={
								current?.seedMin != null && current.seedMax != null
									? `${current.seedMin}–${current.seedMax}`
									: 'Seed number'
							}
							aria-invalid={Boolean(seedError)}
							aria-describedby="seed-error"
							onChange={event => setSeed(event.target.value)}
						/>
						{seedError && (
							<span id="seed-error" className="error text-[#ffb0a7] text-sm">
								{seedError}
							</span>
						)}
					</label>
					{current && (
						<div className="muted grid gap-1 text-muted text-sm">
							{current.text && <p className="whitespace-pre-line">{current.text}</p>}
							<p>
								Radius {current.radius ?? '—'} · {current.source}
							</p>
						</div>
					)}
					<Snapshot snapshot={data?.snapshot} />
				</Panel>

				<Panel aria-labelledby="radius-title" aria-live="polite">
					<h2 id="radius-title">Passives in radius</h2>
					{!activeSocket ? (
						<p className="muted text-muted">All sockets</p>
					) : !data?.nodes.length ? (
						<p className="muted text-muted">No passives in radius</p>
					) : (
						<ul className="grid max-h-[32rem] gap-2 overflow-y-auto pr-1">
							{data.nodes.map(item => {
								const recorded = outcomes.get(item.id) ?? []
								return (
									<li key={item.id} className="border border-outline bg-field p-2.5">
										<button
											type="button"
											className="flex w-full items-baseline justify-between gap-2 text-left"
											style={{ background: 'none', border: 0, padding: 0 }}
											aria-pressed={node === item.id}
											onClick={() => setNode(node === item.id ? '' : item.id)}
										>
											<span>
												{item.name}{' '}
												<span className="muted text-muted text-sm">· {item.type}</span>
											</span>
											{!recorded.length && (
												<span className="muted text-muted text-xs">Unrecorded</span>
											)}
										</button>
										{recorded.length > 0 && (
											<ul className="mt-1.5 text-sm">
												{recorded.map(match => (
													<li
														key={`${match.seed}-${match.tribute}-${match.source}-${match.outcome}`}
													>
														{match.conflict && (
															<strong className="error text-[#ffb0a7]">
																Conflict ·{' '}
															</strong>
														)}
														{match.seed} ({match.tribute}): {match.outcome}
													</li>
												))}
											</ul>
										)}
									</li>
								)
							})}
						</ul>
					)}
				</Panel>
			</div>

			<Panel aria-labelledby="records-title">
				<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
					<h2 id="records-title">Recorded observations</h2>
					<div className="chip-row flex flex-wrap items-center gap-1.5">
						<Badge>Recorded only</Badge>
						<span className="meta-strip text-[0.84rem] text-muted">
							{search ? `${search.total} / ${observations.length}` : 'Searching…'}
						</span>
					</div>
				</div>
				{search && search.conflicts.length > 0 && (
					<div className="error grid gap-1 text-[#ffb0a7]">
						<strong>Conflicting records</strong>
						{search.conflicts.map(conflict => (
							<p key={`${conflict.seed}-${conflict.tribute}-${conflict.socket}-${conflict.node}`}>
								{conflict.seed} · {conflict.tribute} · {socketName(conflict.socket)} ·{' '}
								{nodeName(conflict.node)}: {conflict.outcomes.join(' / ')} (
								{conflict.sources.join(', ')})
							</p>
						))}
					</div>
				)}
				{search && search.matches.length > 0 && (
					<div className="overflow-x-auto">
						<table className="data-table [&_td.num]:whitespace-nowrap [&_td.num]:text-right [&_th.num]:whitespace-nowrap [&_th.num]:text-right [&_th[scope=row]]:whitespace-nowrap [&_th[scope=row]]:[overflow-wrap:normal]">
							<thead>
								<tr>
									<th className="num tabular-nums">Seed</th>
									<th>Tribute</th>
									<th>Socket</th>
									<th>Passive</th>
									<th>Outcome</th>
									<th>Source</th>
								</tr>
							</thead>
							<tbody>
								{search.matches.map(match => (
									<tr
										key={`${match.seed}-${match.tribute}-${match.socket}-${match.node}-${match.source}-${match.outcome}`}
									>
										<td className="num tabular-nums">{match.seed}</td>
										<td>{match.tribute}</td>
										<td>{socketName(match.socket)}</td>
										<td>{nodeName(match.node)}</td>
										<td>
											{match.conflict && (
												<strong className="error text-[#ffb0a7]">Conflict · </strong>
											)}
											{match.outcome}
										</td>
										<td className="muted text-muted">
											{match.source} · {match.game} · {match.tree}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
				<details>
					<summary>Import local observations</summary>
					<div className="mt-3 grid gap-2">
						<label>
							Observations JSON
							<Textarea
								rows={5}
								value={paste}
								placeholder='[{"seed": 1234, "tribute": "…", "socket": "…", "node": "…", "outcome": "…"}]'
								onChange={event => setPaste(event.target.value)}
							/>
						</label>
						<div className="actions">
							<Button
								type="button"
								variant="outline"
								disabled={!paste.trim()}
								onClick={importObservations}
							>
								Add
							</Button>
							{local.length > 0 && (
								<Button type="button" variant="quiet" onClick={() => setLocal([])}>
									Clear local ({local.length})
								</Button>
							)}
						</div>
						{notice && <p className="meta-strip text-[0.84rem] text-muted">{notice}</p>}
					</div>
				</details>
			</Panel>
		</Page>
	)
}
