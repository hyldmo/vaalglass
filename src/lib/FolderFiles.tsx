import { FolderOpen, FolderSync, RefreshCw, Save, Unlink } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '../ui/button'
import { safeFilename } from './filename'
import { idb } from './storage'

type Kind = 'filter' | 'native' | 'xml'
type Slot = 'poe2' | 'pob2'
type Entry = { handle: FileSystemFileHandle; name: string; modified: number; online?: true }

// The game keeps the filters it syncs from pathofexile.com here, under random names without an extension.
const ONLINE_FILTERS = 'OnlineFilters'

// TypeScript's DOM lib does not ship these File System Access members yet.
type Folder = FileSystemDirectoryHandle & {
	queryPermission: (options: { mode: 'readwrite' }) => Promise<PermissionState>
	requestPermission: (options: { mode: 'readwrite' }) => Promise<PermissionState>
	values: () => AsyncIterable<FileSystemFileHandle | FileSystemDirectoryHandle>
}
type Picker = (options: { id: string; mode: 'readwrite'; startIn: 'documents' }) => Promise<Folder>

const KINDS: Record<Kind, { slot: Slot; dir?: string; ext: string; noun: string }> = {
	filter: { slot: 'poe2', ext: '.filter', noun: 'loot filters' },
	native: { slot: 'poe2', dir: 'buildplanner', ext: '.build', noun: 'Build Planner builds' },
	xml: { slot: 'pob2', ext: '.xml', noun: 'PoB2 builds' }
}
const SLOTS: Record<Slot, { label: string; hint: string }> = {
	poe2: { label: 'PoE2 folder', hint: 'Documents/My Games/Path of Exile 2' },
	pob2: { label: 'PoB2 folder', hint: 'Documents/Path of Building (PoE2)/Builds' }
}

const isMissing = (error: unknown) => (error as { name?: string })?.name === 'NotFoundError'

async function subfolder(folder: Folder, dir: string | undefined, create = false) {
	return (dir ? await folder.getDirectoryHandle(dir, { create }) : folder) as Folder
}

async function listFiles(folder: Folder, dir: string | undefined) {
	let target: Folder
	try {
		target = await subfolder(folder, dir)
	} catch (error) {
		if (isMissing(error)) return []
		throw error
	}
	const files: FileSystemFileHandle[] = []
	for await (const handle of target.values()) if (handle.kind === 'file') files.push(handle)
	return files
}

// shortcut: lists only the top level of the folder, add recursion if people keep builds in subfolders.
async function readFiles(folder: Folder, kind: Kind) {
	const { dir, ext } = KINDS[kind]
	const entries: Entry[] = []
	for (const handle of await listFiles(folder, dir)) {
		if (handle.name.toLowerCase().endsWith(ext)) {
			entries.push({ handle, name: handle.name, modified: (await handle.getFile()).lastModified })
		}
	}
	if (kind === 'filter')
		for (const handle of await listFiles(folder, ONLINE_FILTERS)) {
			const file = await handle.getFile()
			const head = await file.slice(0, 1024).text()
			const name = head.startsWith('#Online Item Filter') && /^#name:(.+)$/m.exec(head)?.[1].trim()
			if (name) entries.push({ handle, name, modified: file.lastModified, online: true })
		}
	return entries.sort((a, b) => b.modified - a.modified)
}

function describe(error: unknown) {
	const name = (error as { name?: string })?.name
	if (name === 'AbortError') return ''
	if (name === 'NotAllowedError') return 'The browser blocked folder access. Reconnect the folder and try again.'
	if (name === 'NotFoundError') return 'The folder or file is gone. Disconnect and link the folder again.'
	return error instanceof Error ? error.message : String(error)
}

export function FolderFiles({
	kind,
	onOpen,
	save
}: {
	kind: Kind
	onOpen: (file: File) => void
	save?: { filename: string; content: () => Promise<string>; onSaved?: () => void }
}) {
	const supported = typeof window !== 'undefined' && 'showDirectoryPicker' in window
	const [folder, setFolder] = useState<Folder | null>()
	const [granted, setGranted] = useState(false)
	const [files, setFiles] = useState<Entry[]>([])
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState('')
	const [status, setStatus] = useState('')
	const { slot, dir, ext, noun } = KINDS[kind]

	useEffect(() => {
		if (!supported) return
		let live = true
		idb<Folder | undefined>('handles', 'readonly', store => store.get(slot))
			.then(async stored => {
				const access = (await stored?.queryPermission({ mode: 'readwrite' })) === 'granted'
				if (!live) return
				setFolder(stored ?? null)
				setGranted(access)
				if (stored && access) {
					setBusy(true)
					const list = await readFiles(stored, kind)
					if (live) setFiles(list)
				}
			})
			.catch(error => {
				if (live) setError(describe(error))
			})
			.finally(() => {
				if (live) setBusy(false)
			})
		return () => {
			live = false
		}
	}, [supported, slot, kind])

	if (!supported) return null

	// Starts the task inside the click, so pickers and permission prompts keep the user gesture.
	function run(task: () => Promise<unknown>) {
		setBusy(true)
		setError('')
		setStatus('')
		task()
			.catch(error => {
				if (error?.name === 'NotAllowedError') setGranted(false)
				setError(describe(error))
			})
			.finally(() => setBusy(false))
	}

	const link = () =>
		run(async () => {
			const picked = await (window as unknown as { showDirectoryPicker: Picker }).showDirectoryPicker({
				id: `vaalglass-${slot}`,
				mode: 'readwrite',
				startIn: 'documents'
			})
			if (slot === 'poe2' && picked.name.toLowerCase() === 'buildplanner')
				throw new Error('Pick the Path of Exile 2 folder that holds buildplanner, not buildplanner itself.')
			await idb('handles', 'readwrite', store => store.put(picked, slot))
			setFolder(picked)
			setGranted(true)
			setFiles(await readFiles(picked, kind))
		})

	const reconnect = (target: Folder) =>
		run(async () => {
			if ((await target.requestPermission({ mode: 'readwrite' })) !== 'granted')
				throw new Error('Folder access was not allowed.')
			setGranted(true)
			setFiles(await readFiles(target, kind))
		})

	const disconnect = () =>
		run(async () => {
			await idb('handles', 'readwrite', store => store.delete(slot))
			setFolder(null)
			setGranted(false)
			setFiles([])
		})

	const where = folder ? `${folder.name}${dir ? `/${dir}` : ''}` : ''

	async function write(target: Folder, name: string) {
		if (!save) return
		const content = await save.content()
		const directory = await subfolder(target, dir, true)
		let file: FileSystemFileHandle
		try {
			file = await directory.getFileHandle(name)
			if (!window.confirm(`Replace ${name} in ${where}?`)) return
		} catch (error) {
			if (!isMissing(error)) throw error
			file = await directory.getFileHandle(name, { create: true })
		}
		await new Blob([content]).stream().pipeTo(await file.createWritable())
		setStatus(`Saved ${name} to ${where}.`)
		save.onSaved?.()
		setFiles(await readFiles(target, kind))
	}
	const filename = save && safeFilename(save.filename, ext)

	return (
		<div className="wrap-anywhere flex min-w-0 flex-col gap-2">
			{folder === null && (
				<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
					<span className="meta-strip text-[0.84rem] text-muted">{SLOTS[slot].hint}</span>
					<Button type="button" variant="outline" disabled={busy} onClick={link}>
						<FolderOpen size={15} aria-hidden="true" /> Link {SLOTS[slot].label}
					</Button>
				</div>
			)}

			{folder && (
				<div className="table-head flex flex-wrap items-center justify-between gap-x-4 gap-y-[10px]">
					<p className="flex items-center gap-2">
						<FolderOpen size={15} aria-hidden="true" />
						<strong>{where}</strong>
					</p>
					<div className="flex flex-wrap items-center gap-2">
						{granted ? (
							<Button
								type="button"
								variant="quiet"
								disabled={busy}
								onClick={() => run(async () => setFiles(await readFiles(folder, kind)))}
							>
								<RefreshCw size={15} aria-hidden="true" /> Refresh
							</Button>
						) : (
							<Button type="button" variant="outline" disabled={busy} onClick={() => reconnect(folder)}>
								<FolderSync size={15} aria-hidden="true" /> Reconnect
							</Button>
						)}
						<Button
							type="button"
							variant="quiet"
							disabled={busy}
							title="Forget this folder. Your files stay on disk."
							onClick={disconnect}
						>
							<Unlink size={15} aria-hidden="true" /> Disconnect
						</Button>
					</div>
				</div>
			)}

			{folder &&
				granted &&
				(files.length ? (
					<ul aria-label={noun} className="max-h-56 overflow-y-auto">
						{files.map(({ handle, name, modified, online }) => (
							<li key={handle.name} className="flex items-center justify-between gap-3">
								<Button
									type="button"
									variant="quiet"
									className="min-w-0"
									disabled={busy}
									title={`Open ${name}`}
									onClick={() =>
										run(async () => {
											const file = await handle.getFile()
											onOpen(online ? new File([file], safeFilename(name, ext)) : file)
										})
									}
								>
									<span className="truncate">{name}</span>
								</Button>
								<span className="muted shrink-0 text-muted text-sm">
									{online && 'Online · '}
									{new Date(modified).toLocaleString(undefined, {
										dateStyle: 'medium',
										timeStyle: 'short'
									})}
								</span>
							</li>
						))}
					</ul>
				) : (
					<p className="muted text-muted text-sm">
						No {ext} files in {where} yet.
					</p>
				))}

			{folder && granted && filename && (
				<div className="flex flex-wrap items-center gap-2">
					<Button
						type="button"
						variant="outline"
						disabled={busy}
						onClick={() => run(() => write(folder, filename))}
					>
						<Save size={15} aria-hidden="true" /> Save to{' '}
						{kind === 'native' ? 'Build Planner' : slot === 'poe2' ? 'PoE2' : 'PoB2'}
					</Button>
					<span className="meta-strip text-[0.84rem] text-muted">{filename}</span>
				</div>
			)}

			{error && (
				<p role="alert" className="error text-[#ffb0a7]">
					{error}
				</p>
			)}
			{status && (
				<p role="status" className="muted text-muted text-sm">
					{status}
				</p>
			)}
		</div>
	)
}
