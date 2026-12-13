import { useMutation, useQuery } from '@tanstack/react-query'
import { Save, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { NormalizedBuild } from '../../workers/src/build'
import { buildFilename, parseBuild } from '../../workers/src/build/model'
import { useAccount } from '../lib/account'
import { useBuild } from '../lib/build'
import { trpcClient } from '../lib/trpc'

type Props = {
	onOpen: (build: NormalizedBuild, name: string) => void
	onSaved: (xml: string) => void
}

export function Library(props: Props) {
	const { user, button, form, error } = useAccount()
	const { build, baseline, setBuild, setBaseline, draftStatus } = useBuild()
	const [clearing, setClearing] = useState(false)
	if (!(button || draftStatus || error)) return null
	return (
		<section className="panel">
			<div className="table-head">
				<div className="actions">
					<h2>{user ? 'My builds' : 'Build draft'}</h2>
					<span className="meta-strip" role="status">
						{draftStatus}
					</span>
				</div>
				<div className="actions">
					{(build || baseline) &&
						(clearing ? (
							<>
								<span>
									Clear {build && baseline ? 'build and baseline' : build ? 'build' : 'baseline'} from
									this device?
								</span>
								<button className="quiet-button" type="button" onClick={() => setClearing(false)}>
									Cancel
								</button>
								<button
									className="primary-button"
									type="button"
									onClick={() => {
										setClearing(false)
										setBuild(null)
										setBaseline(null)
									}}
								>
									Clear from device
								</button>
							</>
						) : (
							<button className="quiet-button" type="button" onClick={() => setClearing(true)}>
								Clear draft
							</button>
						))}
					{user && <span className="muted">{user.name}</span>}
					{button}
				</div>
			</div>
			{error && (
				<p className="error" role="alert">
					{error}
				</p>
			)}
			{form}
			{user && <SavedBuilds key={user.id} owner={user.id} {...props} />}
		</section>
	)
}

function SavedBuilds({ owner, onOpen, onSaved }: Props & { owner: string }) {
	const { build } = useBuild()
	const [name, setName] = useState('')
	const [notice, setNotice] = useState('')
	const api = trpcClient.savedBuilds
	const library = useQuery({
		queryKey: ['savedBuilds', owner],
		queryFn: () => api.list.query(),
		gcTime: 0,
		retry: false
	})
	const action = useMutation({
		gcTime: 0,
		networkMode: 'always',
		mutationFn: async (task: () => Promise<void>) => {
			setNotice('')
			await task()
		}
	})
	function save(name: string, id?: string) {
		if (!build || (id && !window.confirm(`Replace “${name}” with the active build?`))) return
		action.mutate(async () => {
			await api.save.mutate({ name, id, xml: build.xml })
			onSaved(build.xml)
			setName('')
			setNotice(`Saved “${name}” to your account.`)
			await library.refetch()
		})
	}
	const error = action.error ?? library.error
	return (
		<fieldset disabled={action.isPending}>
			{build && (
				<form
					className="actions"
					onSubmit={event => {
						event.preventDefault()
						save(name.trim() || buildFilename(build))
					}}
				>
					<label className="actions">
						Build name
						<input
							value={name}
							onChange={event => setName(event.target.value)}
							placeholder={buildFilename(build)}
						/>
					</label>
					<button className="outline-button" type="submit">
						<Save size={15} aria-hidden="true" /> Save to account
					</button>
				</form>
			)}
			{notice && <p role="status">{notice}</p>}
			{error && (
				<p role="alert" className="error">
					{error.message}
				</p>
			)}
			{library.data && library.data.length > 0 && (
				<ul className="max-h-56 overflow-y-auto">
					{library.data.map(item => (
						<li key={item.id} className="table-head">
							<button
								type="button"
								className="quiet-button max-w-full"
								title={`Open ${item.name}`}
								onClick={() => {
									if (build && !window.confirm(`Replace the active draft with “${item.name}”?`))
										return
									action.mutate(async () => {
										const saved = await api.get.query({ id: item.id })
										onOpen(await parseBuild(saved.xml), saved.name)
										setName('')
									})
								}}
							>
								<span className="truncate">{item.name}</span>
							</button>
							<div className="actions">
								{build && (
									<button
										type="button"
										className="quiet-button"
										onClick={() => save(item.name, item.id)}
									>
										Replace
									</button>
								)}
								<button
									type="button"
									className="quiet-button"
									aria-label={`Delete ${item.name}`}
									onClick={() => {
										if (!window.confirm(`Delete “${item.name}” from your account?`)) return
										action.mutate(async () => {
											await api.remove.mutate({ id: item.id })
											await library.refetch()
										})
									}}
								>
									<Trash2 size={16} aria-hidden="true" />
								</button>
							</div>
						</li>
					))}
				</ul>
			)}
		</fieldset>
	)
}
