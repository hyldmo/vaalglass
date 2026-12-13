import { createContext, type ReactNode, useContext, useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import type { NormalizedBuild } from '../../workers/src/build'
import { load, normalize } from '../../workers/src/build/model'
import { idb } from './storage'
import { trpc } from './trpc'

type Selection = NormalizedBuild | null
type Draft = { build?: string; baseline?: string; revision?: string; dirty?: boolean }
const BuildContext = createContext<{
	revision?: string
	setRevision: (revision?: string) => void
	build: Selection
	baseline: Selection
	setBuild: (build: Selection, edited?: boolean) => void
	dirty: boolean
	markSaved: (xml: string) => void
	setBaseline: (build: Selection) => void
	draftStatus: string
} | null>(null)

function restore(xml?: string) {
	return xml ? normalize(load(xml), xml) : null
}

function readDraft(key: string) {
	return idb<Draft | undefined>('drafts', 'readonly', store => store.get(key))
}

export function BuildProvider({ children }: { children: ReactNode }) {
	const { pathname } = useLocation()
	const session = trpc.account.session.useQuery(undefined, { retry: false, networkMode: 'always' })
	const owner = session.isPending ? undefined : (session.data?.user?.id ?? 'guest')
	const [loaded, setLoaded] = useState<string>()
	const [revision, setRevision] = useState<string>()
	const [build, setBuild] = useState<Selection>(null)
	const [unexported, setUnexported] = useState<string>()
	const dirty = unexported !== undefined
	const [baseline, setBaseline] = useState<Selection>(null)
	const [status, setStatus] = useState('')
	const [changed, setChanged] = useState(false)

	useEffect(() => {
		if (!owner) return
		let live = true
		setStatus('')
		setChanged(false)
		async function restoreDraft(key: string) {
			const draft = (await readDraft(key)) ?? (key !== 'guest' ? await readDraft('guest') : undefined)
			if (!live) return
			const active = restore(draft?.build)
			const pinned = restore(draft?.baseline)
			setBuild(active)
			setUnexported(draft?.dirty ? active?.xml : undefined)
			setBaseline(pinned)
			setRevision(draft?.revision)
			setStatus(active || pinned ? 'Saved on this device' : '')
		}
		restoreDraft(owner)
			.catch(() => {
				if (!live) return
				setBuild(null)
				setUnexported(undefined)
				setBaseline(null)
				setStatus('Could not restore the local draft.')
			})
			.finally(() => {
				if (live) setLoaded(owner)
			})
		return () => {
			live = false
		}
	}, [owner])

	useEffect(() => {
		if (!owner || loaded !== owner || !changed) return
		let live = true
		setStatus('Saving on this device…')
		const draft: Draft = { build: build?.xml, baseline: baseline?.xml, revision, dirty }
		idb('drafts', 'readwrite', store => store.put(draft, owner))
			.then(() => {
				if (!live) return
				setStatus(build || baseline ? 'Saved on this device' : '')
				setChanged(false)
			})
			.catch(() => {
				if (live) setStatus('Local save failed. Export or save to your account before leaving.')
			})
		return () => {
			live = false
		}
	}, [owner, loaded, changed, build, baseline, revision, dirty])

	useEffect(() => {
		if (!changed) return
		function warn(event: BeforeUnloadEvent) {
			event.preventDefault()
		}
		window.addEventListener('beforeunload', warn)
		return () => window.removeEventListener('beforeunload', warn)
	}, [changed])

	const ready = loaded === owner && !!owner
	if (!ready && pathname !== '/') return <main className="page loading">Loading Vaalglass…</main>
	return (
		<BuildContext.Provider
			value={{
				revision,
				setRevision: value => {
					setRevision(value)
					setChanged(true)
				},
				build: ready ? build : null,
				setBuild: (value, edited = false) => {
					setBuild(value)
					setUnexported(edited ? value?.xml : undefined)
					setChanged(true)
				},
				dirty,
				markSaved: xml => {
					setUnexported(current => (current === xml ? undefined : current))
					setChanged(true)
				},
				baseline: ready ? baseline : null,
				setBaseline: value => {
					setBaseline(value)
					setChanged(true)
				},
				draftStatus: status
			}}
		>
			{children}
		</BuildContext.Provider>
	)
}

export function useBuild() {
	const value = useContext(BuildContext)
	if (!value) throw new Error('Build provider is missing.')
	return value
}
