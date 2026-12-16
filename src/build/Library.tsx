import { useMutation, useQuery } from '@tanstack/react-query'
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover'
import { ChevronDown, Save, Trash2, Upload } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import type { NormalizedBuild } from '../../workers/src/build'
import { buildFilename, parseBuild } from '../../workers/src/build/model'
import { useAccount } from '../lib/account'
import { useBuild } from '../lib/build'
import { trpcClient } from '../lib/trpc'

type Props = {
	onOpen: (build: NormalizedBuild, name: string) => void
	onSaved: (xml: string) => void
}

/** The build switcher: saved builds, the draft and Import, behind one button in the page header. */
export function Library({ label, onImport, ...props }: Props & { label: ReactNode; onImport: () => void }) {
	const { user, button, form, error } = useAccount()
	const { build, baseline, setBuild, setBaseline, draftStatus } = useBuild()
	const [open, setOpen] = useState(false)
	const [clearing, setClearing] = useState(false)
	return (
		<>
			<Popover open={open} onOpenChange={setOpen}>
				<PopoverTrigger className="outline-button">
					<span className="truncate">{label}</span>
					<ChevronDown size={15} aria-hidden="true" />
				</PopoverTrigger>
				{/* Kept mounted so a save or delete still finishes and reports after the popover closes. */}
				<PopoverContent
					className="build-popover build-library"
					align="end"
					sideOffset={6}
					keepMounted
					aria-label="Builds"
				>
					<div className="table-head">
						<span className="meta-strip" role="status">
							{draftStatus}
						</span>
						<div className="actions">
							{user && <span className="muted">{user.name}</span>}
							{button}
						</div>
					</div>
					{error && (
						<p className="error" role="alert">
							{error}
						</p>
					)}
					{user && (
						<SavedBuilds
							key={user.id}
							owner={user.id}
							onSaved={props.onSaved}
							onOpen={(opened, name) => {
								setOpen(false)
								props.onOpen(opened, name)
							}}
						/>
					)}
					<div className="actions">
						<button
							type="button"
							className="outline-button"
							onClick={() => {
								setOpen(false)
								onImport()
							}}
						>
							<Upload size={15} aria-hidden="true" /> Import
						</button>
						{(build || baseline) &&
							(clearing ? (
								<>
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
										Clear {build && baseline ? 'build and baseline' : build ? 'build' : 'baseline'}
									</button>
								</>
							) : (
								<button className="quiet-button" type="button" onClick={() => setClearing(true)}>
									Clear draft
								</button>
							))}
					</div>
				</PopoverContent>
			</Popover>
			{/* Outside the popover, which closes when the sign-in dialog takes focus. */}
			{form}
		</>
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
			setNotice(`Saved “${name}”`)
			await library.refetch()
		})
	}
	const error = action.error ?? library.error
	return (
		<fieldset disabled={action.isPending}>
			{library.data && library.data.length > 0 && (
				<ul className="build-library-list">
					{library.data.map(item => (
						<li key={item.id}>
							<button
								type="button"
								className="menu-row"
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
							{build && (
								<button type="button" className="quiet-button" onClick={() => save(item.name, item.id)}>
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
								<Trash2 size={15} aria-hidden="true" />
							</button>
						</li>
					))}
				</ul>
			)}
			{build && (
				<form
					className="build-save"
					onSubmit={event => {
						event.preventDefault()
						save(name.trim() || buildFilename(build))
					}}
				>
					<input
						aria-label="Build name"
						value={name}
						onChange={event => setName(event.target.value)}
						placeholder={buildFilename(build)}
					/>
					<button className="outline-button" type="submit">
						<Save size={15} aria-hidden="true" /> Save as
					</button>
				</form>
			)}
			{notice && <p role="status">{notice}</p>}
			{error && (
				<p role="alert" className="error">
					{error.message}
				</p>
			)}
		</fieldset>
	)
}
