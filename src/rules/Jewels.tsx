import { useEffect, useMemo, useRef, useState } from 'react'
import { type Observation, parseObservations, type searchObservations } from '../../workers/src/rules/jewels'
import { useBuild } from '../lib/build'
import { trpc } from '../lib/trpc'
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
	if (!import.meta.env.DEV)
		return (
			<main className="page">
				<h1>Timeless jewels</h1>
				<p>The jewel explorer is awaiting release approval. Unseen seeds cannot be predicted.</p>
			</main>
		)
	return <JewelExplorer />
}
function JewelExplorer() {
	const { revision } = useBuild()
	const [jewel, setJewel] = useState('')
	const [socket, setSocket] = useState('')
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
	const seedNumber = seed.trim() === '' ? undefined : Number(seed)
	const seedError =
		seedNumber === undefined
			? ''
			: !Number.isSafeInteger(seedNumber) || seedNumber < 0
				? 'The seed must be a whole number.'
				: current?.seedMin != null &&
						current.seedMax != null &&
						(seedNumber < current.seedMin || seedNumber > current.seedMax)
					? `${current.name} seeds run from ${current.seedMin} to ${current.seedMax}.`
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
				socket: socket || undefined,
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
		socket,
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
				source: 'Your notes'
			})
			setLocal(previous => [
				...previous,
				...added.map(item => ({
					...item,
					socket: resolve(item.socket, data?.sockets ?? []),
					node: resolve(item.node, data?.nodes ?? [])
				}))
			])
			setNotice(
				`Added ${added.length} observation${added.length === 1 ? '' : 's'}${rejected ? `, skipped ${rejected} incomplete` : ''}. They stay in this tab only.`
			)
			setPaste('')
		} catch {
			setNotice('Paste a JSON array of observations.')
		}
	}

	return (
		<main className="page">
			<header>
				<h1>Timeless jewels</h1>
				<p className="muted">
					Pick a socket, tribute and seed to see the passives in the jewel's radius and every recorded
					outcome. Vaalglass shows recorded observations only. It does not predict outcomes for seeds nobody
					has recorded.
				</p>
			</header>
			{query.error && <p className="error">{query.error.message}</p>}
			{data && data.unknown.length > 0 && (
				<ul className="muted list-disc pl-5 text-sm">
					{data.unknown.map(line => (
						<li key={line}>{line}</li>
					))}
				</ul>
			)}
			<div className="grid">
				<section className="panel" aria-labelledby="jewel-title">
					<h2 id="jewel-title">Jewel</h2>
					<label>
						Jewel
						<select value={current?.id ?? ''} onChange={event => setJewel(event.target.value)}>
							{!data?.jewels.length && <option value="">No jewels in catalog</option>}
							{data?.jewels.map(item => (
								<option key={item.id} value={item.id}>
									{item.name} · {item.id}
								</option>
							))}
						</select>
					</label>
					<label>
						Socket
						<select
							value={socket}
							onChange={event => {
								setSocket(event.target.value)
								setNode('')
							}}
						>
							<option value="">Choose a socket</option>
							{data?.sockets.map(item => (
								<option key={item.id} value={item.id}>
									{item.name} · {item.id}
								</option>
							))}
						</select>
					</label>
					{current?.tributes ? (
						<label>
							Tribute
							<select value={tribute} onChange={event => setTribute(event.target.value)}>
								<option value="">Any tribute</option>
								{current.tributes.map(item => (
									<option key={item}>{item}</option>
								))}
							</select>
						</label>
					) : (
						<label>
							Tribute
							<input
								value={tribute}
								placeholder="As shown on the jewel"
								onChange={event => setTribute(event.target.value)}
							/>
						</label>
					)}
					<label>
						Seed
						<input
							inputMode="numeric"
							value={seed}
							placeholder="Number shown on the jewel"
							aria-invalid={Boolean(seedError)}
							aria-describedby="seed-error"
							onChange={event => setSeed(event.target.value)}
						/>
						<span id="seed-error" className="error text-sm">
							{seedError}
						</span>
					</label>
					{current && (
						<div className="muted grid gap-1 text-sm">
							{current.text && <p className="whitespace-pre-line">{current.text}</p>}
							<p>
								Radius: {current.radius ?? 'unknown'} · Source: {current.source}
							</p>
						</div>
					)}
					<Snapshot snapshot={data?.snapshot} />
				</section>

				<section className="panel" aria-labelledby="radius-title" aria-live="polite">
					<h2 id="radius-title">Passives in radius</h2>
					{!socket ? (
						<p className="muted">Choose a socket.</p>
					) : !data?.nodes.length ? (
						<p className="muted">No passives found. The radius may be unknown for this jewel.</p>
					) : (
						<ul className="grid max-h-[32rem] gap-2 overflow-y-auto pr-1">
							{data.nodes.map(item => {
								const recorded = outcomes.get(item.id) ?? []
								return (
									<li key={item.id} className="rounded-lg border border-(--outline) p-2">
										<button
											type="button"
											className="w-full text-left"
											aria-pressed={node === item.id}
											onClick={() => setNode(node === item.id ? '' : item.id)}
										>
											{item.name} <span className="muted text-sm">· {item.type}</span>
										</button>
										{recorded.length ? (
											<ul className="mt-1 text-sm">
												{recorded.map(match => (
													<li
														key={`${match.seed}-${match.tribute}-${match.source}-${match.outcome}`}
													>
														{match.conflict && (
															<strong className="error">Conflict · </strong>
														)}
														Seed {match.seed}, {match.tribute}: {match.outcome}
													</li>
												))}
											</ul>
										) : (
											<p className="muted text-sm">No recorded outcome for this selection.</p>
										)}
									</li>
								)
							})}
						</ul>
					)}
				</section>
			</div>

			<section className="panel" aria-labelledby="records-title">
				<h2 id="records-title">Recorded observations</h2>
				<p className="muted text-sm">
					{search ? `${search.total} match${search.total === 1 ? '' : 'es'}` : 'Searching…'} of{' '}
					{observations.length} recorded for {current?.name ?? 'this jewel'}.
				</p>
				{search && search.conflicts.length > 0 && (
					<div className="error grid gap-1">
						<strong>Conflicting records</strong>
						{search.conflicts.map(conflict => (
							<p key={`${conflict.seed}-${conflict.tribute}-${conflict.socket}-${conflict.node}`}>
								Seed {conflict.seed}, {conflict.tribute}, {socketName(conflict.socket)},{' '}
								{nodeName(conflict.node)}: {conflict.outcomes.join(' / ')} (
								{conflict.sources.join(', ')})
							</p>
						))}
					</div>
				)}
				{search && search.matches.length > 0 && (
					<div className="overflow-x-auto">
						<table>
							<thead>
								<tr>
									<th>Seed</th>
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
										<td>{match.seed}</td>
										<td>{match.tribute}</td>
										<td>{socketName(match.socket)}</td>
										<td>{nodeName(match.node)}</td>
										<td>
											{match.conflict && <strong className="error">Conflict · </strong>}
											{match.outcome}
										</td>
										<td className="muted">
											{match.source} · game {match.game} · tree {match.tree}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
				<details>
					<summary>Add your own observations</summary>
					<div className="mt-3 grid gap-2">
						<label>
							JSON array with seed, tribute, socket, node and outcome
							<textarea
								rows={5}
								value={paste}
								placeholder='[{"seed": 1234, "tribute": "…", "socket": "…", "node": "…", "outcome": "…"}]'
								onChange={event => setPaste(event.target.value)}
							/>
						</label>
						<div className="actions">
							<button type="button" disabled={!paste.trim()} onClick={importObservations}>
								Add observations
							</button>
							{local.length > 0 && (
								<button type="button" onClick={() => setLocal([])}>
									Clear your observations
								</button>
							)}
						</div>
						{notice && <p className="muted text-sm">{notice}</p>}
					</div>
				</details>
			</section>
		</main>
	)
}
