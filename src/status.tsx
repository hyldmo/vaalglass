import { Check, Copy, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { trpc } from './lib/trpc'
import { Badge } from './ui/badge'
import { Button, buttonClass } from './ui/button'
import { Page } from './ui/page'
import { Panel } from './ui/panel'
import { Select } from './ui/select'
import { Textarea } from './ui/textarea'

export function meta() {
	return [{ title: 'Service status · Vaalglass' }]
}

export default function Status() {
	const { data, error, refetch, isFetching } = trpc.status.health.useQuery()
	const draft = trpc.status.draft.useMutation()
	const [copied, setCopied] = useState(false)
	return (
		<Page>
			<h1>Service status</h1>
			<div className="actions">
				<Button type="button" variant="outline" disabled={isFetching} onClick={() => refetch()}>
					<RefreshCw size={15} aria-hidden="true" /> {isFetching ? 'Checking…' : 'Refresh'}
				</Button>
				<Link to="/changelog">Versions & fixes →</Link>
			</div>
			{error && (
				<p role="alert" className="error text-[#ffb0a7]">
					{error.message}
				</p>
			)}
			{data ? (
				<>
					<div className="grid">
						<Panel>
							<h2>Availability</h2>
							<dl className="kv-dl grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-[18px] gap-y-2">
								<dt className="muted text-muted">Filter studio</dt>
								<dd>{data.filters}</dd>
								<dt className="muted text-muted">
									<Link to="/combat">Browser calculator</Link>
								</dt>
								<dd>{data.browser}</dd>
							</dl>
						</Panel>
						<Panel>
							<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
								<h2>Catalog</h2>
								<Badge>{data.catalog}</Badge>
							</div>
							{data.snapshot && (
								<p>
									{data.snapshot.revision} · PoE2 {data.snapshot.game} · Tree {data.snapshot.tree}
								</p>
							)}
							<div className="chip-row flex flex-wrap items-center gap-1.5">
								{Object.entries(data.counts).map(([kind, count]) => (
									<Badge key={kind} className="num tabular-nums">
										{kind} · {count}
									</Badge>
								))}
							</div>
						</Panel>
					</div>
					<Panel>
						<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
							<h2>Upstream</h2>
							<span className="meta-strip text-[0.84rem] text-muted">
								{new Date(data.observed.checked).toLocaleString()}
							</span>
						</div>
						<p>
							Live {data.observed.live} · Export {data.observed.game} · Tree {data.observed.tree} · PoB{' '}
							{data.observed.pob}
						</p>
						{(data.updates.engine || data.updates.tree || data.updates.exportPending) && (
							<div className="chip-row flex flex-wrap items-center gap-1.5">
								{data.updates.engine && <Badge className="badge-gold">New PoB release</Badge>}
								{data.updates.tree && <Badge className="badge-gold">Tree update available</Badge>}
								{data.updates.exportPending && <Badge>Export pending</Badge>}
							</div>
						)}
					</Panel>
				</>
			) : (
				!error && <p className="muted text-muted">Checking services…</p>
			)}
			<Panel>
				<h2>Report an issue</h2>
				<form
					className="actions items-end"
					onSubmit={event => {
						event.preventDefault()
						setCopied(false)
						const { area, symptom } = event.currentTarget
						draft.mutate({ area: area.value, symptom: symptom.value })
					}}
				>
					<Select
						label="Area"
						name="area"
						options={['filters', 'catalog', 'build', 'calculation', 'market', 'game', 'other']}
					/>
					<Select
						label="Problem"
						name="symptom"
						options={['wrong result', 'missing data', 'unavailable', 'invalid output', 'other']}
					/>
					<Button type="submit" variant="outline" disabled={draft.isPending}>
						Generate draft
					</Button>
				</form>
				{draft.error && (
					<p role="alert" className="error text-[#ffb0a7]">
						{draft.error.message}
					</p>
				)}
				{draft.data && (
					<>
						<Textarea
							aria-label="Issue draft"
							key={draft.data.body}
							rows={7}
							defaultValue={draft.data.body}
						/>
						<div className="actions">
							<Button
								type="button"
								variant="outline"
								onClick={async () => {
									await navigator.clipboard.writeText(draft.data?.body ?? '')
									setCopied(true)
								}}
							>
								{copied ? (
									<>
										<Check size={15} aria-hidden="true" /> Copied
									</>
								) : (
									<>
										<Copy size={15} aria-hidden="true" /> Copy draft
									</>
								)}
							</Button>
							<a
								href="https://github.com/hyldmo/vaalglass/issues/new"
								target="_blank"
								rel="noreferrer"
								className={buttonClass.primary}
							>
								Open GitHub issue ↗
							</a>
						</div>
					</>
				)}
			</Panel>
		</Page>
	)
}
