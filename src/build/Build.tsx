import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerTitle } from '@ui-sdk/react/drawer'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu'
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs'
import { ArrowLeftRight, Check, Copy, Download, Ellipsis, FolderSync, Pin, Share2, ShieldCheck, X } from 'lucide-react'
import { type FormEvent, type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import type { BuildEdit, NormalizedBuild } from '../../workers/src/build'
import { buildEdit, buildFilename, editBuild, exportText } from '../../workers/src/build/model'
import { exportNative } from '../../workers/src/build/native'
import { describeBuild, summarizeBuildChanges } from '../combat/shared'
import { useBuild } from '../lib/build'
import { download } from '../lib/download'
import { FolderFiles } from '../lib/FolderFiles'
import { trpc, trpcClient } from '../lib/trpc'
import { Findings, Snapshot } from '../rules/shared'
import { BuildTree } from '../rules/Tree'
import './build.css'
import { Badge } from '../ui/badge'
import { Button, buttonClass } from '../ui/button'
import { Input } from '../ui/input'
import { Page } from '../ui/page'
import { Panel } from '../ui/panel'
import { Select } from '../ui/select'
import { Textarea } from '../ui/textarea'
import { Conditions } from './Conditions'
import { Equipment } from './Equipment'
import { BuildImport, importBuild } from './Import'
import { Library } from './Library'
import { Notes } from './Notes'
import { SkillsTab } from './Skills'
import { StatsPanel } from './Stats'
import { useSkillStats } from './skillStats'

export function meta() {
	return [
		{ title: 'Vaalglass · Build editor' },
		{ name: 'description', content: 'Import, edit and export Path of Building 2 builds.' }
	]
}

export type EditorProps = { build: NormalizedBuild; apply: (...edits: BuildEdit[]) => void }
type Kind = 'tree' | 'skills' | 'items' | 'config'
const SET_LABELS: Record<Kind, string> = {
	tree: 'Tree set',
	skills: 'Skill set',
	items: 'Item set',
	config: 'Config set'
}

const splitIds = (text: string) => text.match(/\d+/g) ?? []
const relative = new Intl.RelativeTimeFormat('en', { style: 'narrow' })
function ago(time: number) {
	const seconds = Math.round((time - Date.now()) / 1000)
	for (const [unit, size] of [
		['day', 86_400],
		['hour', 3_600],
		['minute', 60]
	] as const)
		if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit)
	return relative.format(seconds, 'second')
}

export default function Build() {
	const { revision, build, setBuild, baseline, setBaseline, dirty, markSaved } = useBuild()
	const [fileName, setFileName] = useState('')
	const [drawer, setDrawer] = useState<'import' | 'check' | null>(null)
	const skillStats = useSkillStats(build)
	const user = trpc.account.session.useQuery(undefined, { retry: false }).data?.user
	const sessions = trpc.helper.sessions.useQuery(undefined, { enabled: Boolean(user), refetchInterval: 30_000 })
	const synced = sessions.data?.reduce(
		(newest, session) => Math.max(newest, new Date(session.updatedAt).getTime()),
		0
	)
	const check = trpc.rules.build.useMutation()
	const queryClient = useQueryClient()
	const addBuild = useMutation({
		networkMode: 'always',
		gcTime: 0,
		mutationFn: (imported: NormalizedBuild) =>
			trpcClient.savedBuilds.save.mutate({ name: buildFilename(imported), xml: imported.xml }),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ['savedBuilds'] })
	})

	const edit = useMutation({
		networkMode: 'always',
		gcTime: 0,
		mutationFn: async ({ xml, edits }: { xml: string; edits: BuildEdit[] }) =>
			editBuild(
				xml,
				edits.map(entry => buildEdit.parse(entry))
			)
	})
	const exportBuild = useMutation({
		networkMode: 'always',
		gcTime: 0,
		mutationFn: async ({
			build,
			format,
			revision
		}: {
			build: NormalizedBuild
			format: 'xml' | 'native'
			revision?: string
		}) =>
			format === 'native'
				? exportNative(build, {}, await trpcClient.build.ids.query({ revision }).catch(() => null))
				: exportText(build.xml, format)
	})
	const copy = useMutation({ networkMode: 'always', gcTime: 0, mutationFn: (written: Promise<void>) => written })
	const openFile = useMutation({
		networkMode: 'always',
		gcTime: 0,
		mutationFn: async (file: File) => importBuild(await file.text(), revision)
	})

	const baselineDiff = build && baseline && build.xml !== baseline.xml ? summarizeBuildChanges(baseline, build) : []

	function onImportActive(imported: NormalizedBuild, filename = '') {
		setBuild(imported)
		setFileName(filename)
		openFile.reset()
		edit.reset()
		exportBuild.reset()
		setDrawer(null)
	}

	// Signed in, an import joins the saved builds, so the list grows instead of the draft being swapped out.
	function onAddBuild(imported: NormalizedBuild) {
		if (dirty && !window.confirm(`Replace your unexported edits with ${buildFilename(imported)}?`)) return
		onImportActive(imported)
		addBuild.mutate(imported)
	}

	function onImportBaseline(imported: NormalizedBuild) {
		setBaseline(imported)
		setDrawer(null)
	}

	function openLocal(file: File) {
		if (dirty && !window.confirm(`Replace your unexported edits with ${file.name}?`)) return
		openFile.mutate(file, {
			onSuccess: parsed => onImportActive(parsed, file.name.replace(/\.(xml|build)$/i, ''))
		})
	}

	async function plannerContent(current: NormalizedBuild) {
		const result = await exportBuild.mutateAsync({ build: current, format: 'native', revision })
		if (
			result.omissions.length &&
			!window.confirm(`Save .build with these omissions?\n\n${result.omissions.join('\n')}`)
		)
			throw new DOMException('Save cancelled.', 'AbortError')
		return result.content
	}

	const apply = (...edits: BuildEdit[]) =>
		build &&
		edit.mutate(
			{ xml: build.xml, edits },
			{
				onSuccess: next => {
					setBuild(next, true)
					exportBuild.reset()
				}
			}
		)

	function saveFile(current: NormalizedBuild, format: 'xml' | 'native') {
		exportBuild.mutate(
			{ build: current, format, revision },
			{
				onSuccess: ({ content, filename, omissions }) => {
					if (
						omissions.length &&
						!window.confirm(`Save .build with these omissions?\n\n${omissions.join('\n')}`)
					)
						return
					if (format === 'xml') markSaved(current.xml)
					download(content, filename)
				}
			}
		)
	}

	function copyCode(current: NormalizedBuild) {
		// Safari only lets the click itself write, so the code reaches the clipboard as a promise.
		const code = exportText(current.xml, 'code').then(({ content }) => new Blob([content], { type: 'text/plain' }))
		const written = new Promise<void>((resolve, reject) =>
			navigator.clipboard.write([new ClipboardItem({ 'text/plain': code })]).then(resolve, reject)
		)
		copy.mutate(written, {
			onSuccess: () => {
				markSaved(current.xml)
				setTimeout(copy.reset, 1500)
			}
		})
	}

	function runCheck(current: NormalizedBuild) {
		setDrawer('check')
		check.mutate({ build: current.xml, revision })
	}

	const error = openFile.error ?? edit.error ?? exportBuild.error ?? copy.error ?? addBuild.error
	const stem = build && (fileName.trim().replace(/\.(xml|build)$/i, '') || buildFilename(build))
	const folders = !synced && typeof window !== 'undefined' && 'showDirectoryPicker' in window && (
		<fieldset
			className="build-folders grid min-w-0 gap-[9px] border-0 p-0 text-base text-muted"
			disabled={openFile.isPending || edit.isPending || exportBuild.isPending}
		>
			{build && (
				<label>
					File name
					<Input
						value={fileName}
						placeholder={buildFilename(build)}
						onChange={event => setFileName(event.target.value)}
					/>
				</label>
			)}
			<FolderFiles
				kind="native"
				onOpen={openLocal}
				save={build ? { filename: `${stem}.build`, content: () => plannerContent(build) } : undefined}
			/>
			<FolderFiles
				kind="xml"
				onOpen={openLocal}
				save={
					build
						? {
								filename: `${stem}.xml`,
								content: async () => build.xml,
								onSaved: () => markSaved(build.xml)
							}
						: undefined
				}
			/>
		</fieldset>
	)
	const importer = (
		<fieldset
			className="build-import grid min-w-0 gap-[9px] border-0 p-0 text-base text-muted"
			disabled={openFile.isPending}
		>
			<BuildImport
				primaryLabel={user ? 'Add build' : build ? 'Replace active' : 'Import build'}
				secondaryAction={{ label: 'Set as baseline', onImport: onImportBaseline }}
				onImport={user ? onAddBuild : onImportActive}
			/>
			{folders}
		</fieldset>
	)

	return (
		<Page className="build-page">
			<h1>Build editor</h1>
			<Panel className="build-hero">
				<div className="build-hero-row">
					{build ? <Identity build={build} dirty={dirty} apply={apply} pending={edit.isPending} /> : <span />}
					<div className="build-hero-side">
						<Library
							label={fileName.trim() || (build ? buildFilename(build) : 'Builds')}
							onOpen={onImportActive}
							onSaved={markSaved}
							onImport={() => setDrawer('import')}
						/>
						{synced ? (
							<span className="sync-chip">
								<FolderSync size={14} aria-hidden="true" /> Synced with PoB2 · {ago(synced)}
							</span>
						) : null}
						{build && (
							<>
								<Button type="button" variant="outline" onClick={() => setBaseline(build)}>
									<Pin size={15} aria-hidden="true" /> {baseline ? 'Update baseline' : 'Pin baseline'}
								</Button>
								<Menu>
									<MenuTrigger className={buttonClass.outline}>
										<Share2 size={15} aria-hidden="true" /> Share
									</MenuTrigger>
									<MenuContent className="build-popover" align="end" sideOffset={6}>
										<MenuItem
											value="code"
											className="menu-row"
											closeOnSelect={false}
											onSelect={() => copyCode(build)}
										>
											{copy.isSuccess ? (
												<Check size={15} aria-hidden="true" />
											) : (
												<Copy size={15} aria-hidden="true" />
											)}
											{copy.isSuccess ? 'Copied' : 'Copy PoB code'}
										</MenuItem>
										<MenuItem
											value="xml"
											className="menu-row"
											onSelect={() => saveFile(build, 'xml')}
										>
											<Download size={15} aria-hidden="true" /> PoB XML
										</MenuItem>
										<MenuItem
											value="native"
											className="menu-row"
											onSelect={() => saveFile(build, 'native')}
										>
											<Download size={15} aria-hidden="true" /> Build Planner file
										</MenuItem>
									</MenuContent>
								</Menu>
								<Button type="button" variant="outline" onClick={() => runCheck(build)}>
									<ShieldCheck size={15} aria-hidden="true" /> Check
								</Button>
							</>
						)}
					</div>
				</div>
				{baseline && (
					<div className="baseline-bar flex flex-wrap items-center justify-between gap-x-[14px] gap-y-[10px] border border-outline border-solid bg-field px-[14px] py-3">
						<span className="muted text-muted">
							Baseline <strong className="text-ink">{describeBuild(baseline)}</strong>
						</span>
						<div className="chip-row flex flex-wrap items-center gap-1.5">
							{baselineDiff.map(tag => (
								<Badge key={tag} className="badge-gold">
									{tag}
								</Badge>
							))}
							<Link to="/compare" className={buttonClass.outline}>
								<ArrowLeftRight size={15} aria-hidden="true" /> Compare
							</Link>
							<Button
								type="button"
								variant="quiet"
								aria-label="Clear baseline"
								onClick={() => setBaseline(null)}
							>
								<X size={15} aria-hidden="true" />
							</Button>
						</div>
					</div>
				)}
				{build?.warnings.map(warning => (
					<p key={warning} className="error text-[#ffb0a7]">
						{warning}
					</p>
				))}
			</Panel>

			{error && (
				<p role="alert" className="error text-[#ffb0a7]">
					{error.message}
				</p>
			)}

			{!build && <Panel>{importer}</Panel>}

			{build && (
				<fieldset
					disabled={edit.isPending || openFile.isPending}
					className="build-grid grid min-w-0 gap-[9px] border-0 p-0 text-base text-muted"
				>
					<Panel className="build-gear">
						<Equipment
							build={build}
							apply={apply}
							header={<SetBar kind="items" build={build} apply={apply} />}
						/>
					</Panel>
					<Panel className="build-tabs">
						<Tabs defaultValue="skills">
							<TabsList aria-label="Build sections" className="build-tablist">
								<TabsTab value="skills" className="build-tab">
									Skills
								</TabsTab>
								<TabsTab value="tree" className="build-tab">
									Passive tree
								</TabsTab>
								<TabsTab value="conditions" className="build-tab">
									Conditions
								</TabsTab>
								<TabsTab value="notes" className="build-tab">
									Notes
								</TabsTab>
							</TabsList>
							<TabsPanel value="skills" className="build-tabpanel">
								<SetBar kind="skills" build={build} apply={apply} />
								<SkillsTab build={build} apply={apply} skillStats={skillStats} />
							</TabsPanel>
							<TabsPanel value="tree" className="build-tabpanel">
								<SetBar kind="tree" build={build} apply={apply}>
									<Link to="/tree">Open map</Link>
								</SetBar>
								<BuildTree build={build} revision={revision} />
								<TreeIds build={build} apply={apply} />
							</TabsPanel>
							<TabsPanel value="conditions" className="build-tabpanel">
								<SetBar kind="config" build={build} apply={apply} />
								<Conditions build={build} apply={apply} options={skillStats.options} />
							</TabsPanel>
							<TabsPanel value="notes" className="build-tabpanel">
								<Notes build={build} apply={apply} />
							</TabsPanel>
						</Tabs>
					</Panel>
					<div className="build-stats">
						<StatsPanel
							stats={{ ...build.stats, ...skillStats.bySkill.get(build.mainSkill?.index ?? 0) }}
						/>
					</div>
				</fieldset>
			)}

			<SideDrawer open={drawer === 'import'} onClose={() => setDrawer(null)} title="Import">
				{importer}
			</SideDrawer>
			<SideDrawer open={drawer === 'check'} onClose={() => setDrawer(null)} title="Server check">
				{check.isPending && <p role="status">Checking…</p>}
				{check.error && (
					<p role="alert" className="error text-[#ffb0a7]">
						{check.error.message}
					</p>
				)}
				{build &&
					check.data &&
					check.variables?.build === build.xml &&
					check.variables.revision === revision && (
						<>
							<Snapshot snapshot={check.data.snapshot} />
							<Findings {...check.data} />
						</>
					)}
				{build && (
					<div className="actions">
						<Button
							type="button"
							variant="outline"
							disabled={check.isPending}
							onClick={() => runCheck(build)}
						>
							Run again
						</Button>
						<Link to="/combat">Recalculate</Link>
					</div>
				)}
			</SideDrawer>
		</Page>
	)
}

function Identity({ build, dirty, apply, pending }: EditorProps & { dirty: boolean; pending: boolean }) {
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		const level = Number(new FormData(event.currentTarget).get('level'))
		if (!(Number.isInteger(level) && level >= 1 && level <= 100)) return event.currentTarget.reset()
		if (level !== build.level && !pending) apply({ op: 'level', level })
	}
	return (
		<div className="build-identity">
			<form className="eyebrow" key={build.level} noValidate onSubmit={submit}>
				{build.className} ·{' '}
				<label className="inline">
					Level
					<input
						name="level"
						className="level-input"
						type="number"
						min={1}
						max={100}
						defaultValue={build.level}
						onBlur={event => event.currentTarget.form?.requestSubmit()}
					/>
				</label>
			</form>
			<h2>{build.ascendancy || build.className}</h2>
			<p className="muted text-muted">
				Main skill <strong className="text-ink">{build.mainSkill?.name ?? '—'}</strong>
				{dirty && <Badge>Unexported edits</Badge>}
			</p>
		</div>
	)
}

function SideDrawer({
	open,
	onClose,
	title,
	children
}: {
	open: boolean
	onClose: () => void
	title: string
	children: ReactNode
}) {
	return (
		<Drawer side="right" open={open} onOpenChange={next => !next && onClose()}>
			<DrawerBackdrop className="dialog-backdrop fixed inset-0 m-0 h-full w-full border-0 bg-[rgb(5_3_2_/_0.72)] p-0" />
			<DrawerContent className="build-drawer">
				<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
					<DrawerTitle>{title}</DrawerTitle>
					<DrawerClose className={buttonClass.quiet} aria-label="Close">
						<X size={18} aria-hidden="true" />
					</DrawerClose>
				</div>
				{children}
			</DrawerContent>
		</Drawer>
	)
}

function SetBar({ kind, build, apply, children }: EditorProps & { kind: Kind; children?: ReactNode }) {
	const sets = { tree: build.treeSets, skills: build.skillSets, items: build.itemSets, config: build.configSets }[
		kind
	]
	const id = build.active[kind]
	const [title, setTitle] = useState('')
	const [open, setOpen] = useState(false)
	if (!sets.length) return null
	const current = sets.find(set => set.id === id)
	const run = (edit: BuildEdit) => {
		apply(edit)
		setTitle('')
		setOpen(false)
	}
	return (
		<div className="set-bar">
			<Select
				compact
				label={<span className="eyebrow">{SET_LABELS[kind]}</span>}
				value={id}
				onChange={next => apply({ op: 'activate', kind, id: next })}
				options={sets.map(set => ({ value: set.id, label: set.title || `Set ${set.id}` }))}
			/>
			<Popover open={open} onOpenChange={setOpen}>
				<PopoverTrigger className={buttonClass.quiet} aria-label={`${SET_LABELS[kind]} actions`}>
					<Ellipsis size={16} aria-hidden="true" />
				</PopoverTrigger>
				<PopoverContent className="build-popover" align="start" sideOffset={6} aria-label={SET_LABELS[kind]}>
					<form
						className="build-save"
						onSubmit={event => {
							event.preventDefault()
							if (title.trim()) run({ op: 'renameSet', kind, id, title })
						}}
					>
						<Input
							aria-label="Set name"
							value={title}
							placeholder={current?.title || `Set ${id}`}
							onChange={event => setTitle(event.target.value)}
							maxLength={100}
						/>
						<Button type="submit" variant="outline" disabled={!title.trim()}>
							Rename
						</Button>
					</form>
					<button
						type="button"
						className="menu-row"
						onClick={() => run({ op: 'copySet', kind, id, title: title.trim() || undefined })}
					>
						Duplicate
					</button>
					{sets.length > 1 && (
						<button type="button" className="menu-row" onClick={() => run({ op: 'removeSet', kind, id })}>
							Remove
						</button>
					)}
				</PopoverContent>
			</Popover>
			{children}
		</div>
	)
}

function TreeIds({ build, apply }: EditorProps) {
	const tree = build.treeSets.find(set => set.id === build.active.tree)
	if (!tree) return null
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		if (!tree) return
		const form = new FormData(event.currentTarget)
		apply({
			op: 'nodes',
			id: tree.id,
			nodes: splitIds(String(form.get('nodes'))),
			weaponSets: {
				1: splitIds(String(form.get('set1'))),
				2: splitIds(String(form.get('set2'))),
				3: splitIds(String(form.get('set3')))
			}
		})
	}
	return (
		<details className="cond-group">
			<summary>Passive IDs</summary>
			<form
				className="build-form"
				key={`${tree.id}-${tree.nodes.join()}-${JSON.stringify(tree.weaponSets)}`}
				onSubmit={submit}
			>
				<label>
					Allocated node IDs
					<Textarea name="nodes" rows={3} defaultValue={tree.nodes.join(', ')} />
				</label>
				<div className="grid">
					{(['1', '2', '3'] as const).map(set => (
						<label key={set}>
							Weapon set {set} nodes
							<Input name={`set${set}`} defaultValue={(tree.weaponSets[set] ?? []).join(', ')} />
						</label>
					))}
				</div>
				{tree.jewels.length > 0 && (
					<p className="muted text-muted">
						Jewels: {tree.jewels.map(jewel => `${jewel.name || 'Unnamed'} (${jewel.nodeId})`).join(', ')}
					</p>
				)}
				<div className="actions">
					<Button type="submit" variant="outline">
						Save tree
					</Button>
				</div>
			</form>
		</details>
	)
}
