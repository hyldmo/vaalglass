import { useMutation, useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import type { PlanDocument } from '../../workers/src/plan'
import { useAccount } from '../lib/account'
import { trpc, trpcClient } from '../lib/trpc'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Page } from '../ui/page'
import { Panel } from '../ui/panel'
import { PlanSheet } from './PlanSheet'

export function meta() {
	return [
		{ title: 'Gear plan · Vaalglass' },
		{
			name: 'description',
			content: 'Track a gear plan: what to buy for each slot, what it costs and what you bought.'
		}
	]
}

export default function Plan() {
	const [params] = useSearchParams()
	const id = params.get('id')
	const session = trpc.account.session.useQuery(undefined, { retry: false })
	const { user, button, form, error } = useAccount()
	return (
		<Page>
			<h1>Gear plan</h1>
			{error && (
				<p role="alert" className="error text-[#ffb0a7]">
					{error}
				</p>
			)}
			{session.isPending ? (
				<p role="status" className="muted text-muted">
					Loading your account…
				</p>
			) : !user ? (
				<Panel>
					<h2>Gear plans live on your account</h2>
					<p className="muted text-muted">
						Sign in to see the plans that you or an MCP client saved, and to make a new plan.
					</p>
					<div className="actions">{button}</div>
					{form}
				</Panel>
			) : id ? (
				<PlanSheet key={`${user.id}:${id}`} id={id} owner={user.id} />
			) : (
				<Plans owner={user.id} />
			)}
		</Page>
	)
}

function Plans({ owner }: { owner: string }) {
	const navigate = useNavigate()
	const [name, setName] = useState('')
	const [league, setLeague] = useState('')
	const plans = useQuery({
		queryKey: ['plans', owner],
		queryFn: () => trpcClient.plans.list.query(),
		gcTime: 0,
		retry: false
	})
	const builds = useQuery({
		queryKey: ['savedBuilds', owner],
		queryFn: () => trpcClient.savedBuilds.list.query(),
		gcTime: 0,
		retry: false
	})
	const current = trpc.companion.leagues.useQuery().data?.leagues[0]?.name ?? ''
	const create = useMutation({
		networkMode: 'always',
		gcTime: 0,
		mutationFn: (plan: PlanDocument) => trpcClient.plans.save.mutate({ plan }),
		onSuccess: ({ id }) => navigate(`?id=${id}`)
	})
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		create.mutate({ name: name.trim(), league: league.trim() || current, currency: 'exalted', slots: [] })
	}
	const error = create.error ?? plans.error
	return (
		<>
			<Panel>
				<h2>Your gear plans</h2>
				{plans.data?.length ? (
					<div className="overflow-x-auto">
						<table className="data-table">
							<thead>
								<tr>
									<th>Plan</th>
									<th>Linked build</th>
									<th>Last change</th>
								</tr>
							</thead>
							<tbody>
								{plans.data.map(plan => (
									<tr key={plan.id}>
										<td>
											<Link to={`?id=${plan.id}`}>{plan.name}</Link>
										</td>
										<td>{builds.data?.find(entry => entry.id === plan.build_id)?.name ?? '—'}</td>
										{/* The version is the time of the last save, in milliseconds. */}
										<td className="whitespace-nowrap">
											{new Date(Number(plan.version)).toLocaleString()}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				) : plans.data ? (
					<p className="muted text-muted">
						No plans yet. Make one below, or ask an MCP client for a gear plan with a budget.
					</p>
				) : (
					!plans.error && (
						<p role="status" className="muted text-muted">
							Loading plans…
						</p>
					)
				)}
				{error && (
					<p role="alert" className="error text-[#ffb0a7]">
						{error.message}
					</p>
				)}
			</Panel>
			<Panel>
				<h2>New plan</h2>
				<form className="actions items-end" onSubmit={submit}>
					<Input
						label="Name"
						required
						maxLength={100}
						value={name}
						onChange={event => setName(event.target.value)}
					/>
					<Input
						label="League"
						required={!current}
						maxLength={80}
						placeholder={current}
						value={league}
						onChange={event => setLeague(event.target.value)}
					/>
					<Button type="submit" variant="outline" disabled={create.isPending}>
						<Plus size={15} aria-hidden="true" /> New plan
					</Button>
				</form>
			</Panel>
		</>
	)
}
