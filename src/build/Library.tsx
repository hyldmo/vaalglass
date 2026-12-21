import { useMutation, useQuery } from '@tanstack/react-query'
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover'
import { ChevronDown, Save, Trash2, Upload } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import type { NormalizedBuild } from '../../workers/src/build'
import { buildFilename, parseBuild } from '../../workers/src/build/model'
import { useAccount } from '../lib/account'
import { useBuild } from '../lib/build'
import { trpcClient } from '../lib/trpc'
import { Button, buttonClass } from '../ui/button'
import { Input } from '../ui/input'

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
				<PopoverTrigger className={buttonClass.outline}>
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
					<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
						<span className="meta-strip text-[0.84rem] text-muted" role="status">
							{draftStatus}
						</span>
						<div className="actions">
							{user && <span className="muted text-muted">{user.name}</span>}
							{button}
						</div>
					</div>
					{error && (
						<p className="error text-[#ffb0a7]" role="alert">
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
						<Button
							type="button"
							variant="outline"
							onClick={() => {
								setOpen(false)
								onImport()
							}}
						>
							<Upload size={15} aria-hidden="true" /> Import
						</Button>
						{(build || baseline) &&
							(clearing ? (
								<>
									<Button variant="quiet" type="button" onClick={() => setClearing(false)}>
										Cancel
									</Button>
									<Button
										variant="primary"
										type="button"
										onClick={() => {
											setClearing(false)
											setBuild(null)
											setBaseline(null)
										}}
									>
										Clear {build && baseline ? 'build and baseline' : build ? 'build' : 'baseline'}
									</Button>
								</>
							) : (
								<Button variant="quiet" type="button" onClick={() => setClearing(true)}>
									Clear draft
								</Button>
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
	function save(name: string, id?: string, version?: string) {
		if (!build || (id && !window.confirm(`Replace “${name}” with the active build?`))) return
		action.mutate(async () => {
			await api.save.mutate({ name, id, version, xml: build.xml })
			onSaved(build.xml)
			setName('')
			setNotice(`Saved “${name}”`)
			await library.refetch()
		})
	}
	const error = action.error ?? library.error
	return (
		<fieldset disabled={action.isPending} className="grid min-w-0 gap-[9px] border-0 p-0 text-base text-muted">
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
								<Button
									type="button"
									variant="quiet"
									onClick={() => save(item.name, item.id, item.version)}
								>
									Replace
								</Button>
							)}
							<Button
								type="button"
								variant="quiet"
								aria-label={`Delete ${item.name}`}
								onClick={() => {
									if (!window.confirm(`Delete “${item.name}” from your account?`)) return
									action.mutate(async () => {
										await api.remove.mutate({ id: item.id, version: item.version })
										await library.refetch()
									})
								}}
							>
								<Trash2 size={15} aria-hidden="true" />
							</Button>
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
					<Input
						aria-label="Build name"
						value={name}
						onChange={event => setName(event.target.value)}
						placeholder={buildFilename(build)}
					/>
					<Button variant="outline" type="submit">
						<Save size={15} aria-hidden="true" /> Save as new
					</Button>
				</form>
			)}
			{notice && <p role="status">{notice}</p>}
			{error && (
				<p role="alert" className="error text-[#ffb0a7]">
					{error.message}
				</p>
			)}
		</fieldset>
	)
}
