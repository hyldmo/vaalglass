import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import type { NormalizedBuild } from '../../workers/src/build'
import { editBuild, load, normalize } from '../../workers/src/build/model'
import { Page } from '../ui/page'
import { idb } from './storage'
import { trpc, trpcClient } from './trpc'

type Selection = NormalizedBuild | null
type Character = { name: string; class: string; level: number }
/** Names marked "Not mine" on the Game page, kept in this browser. */
export const hiddenCharacters = 'vaalglass.hiddenCharacters'
/**
 * `updatedAt` is missing on drafts saved before account sync.
 * `base` is the version of the account copy these edits start from, null when the account had none.
 */
type Draft = {
	build?: string
	baseline?: string
	revision?: string
	dirty?: boolean
	updatedAt?: number
	base?: number | null
}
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
	/** Characters from a Client.txt chosen in this browser. They take the place of the Helper's. */
	setCharacters: (characters: Character[]) => void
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
	const sending = useRef<Promise<unknown>>(Promise.resolve())
	const base = useRef<number | null>(null)
	const latest = useRef<Draft>(undefined)
	const [picked, setPicked] = useState<Character[]>()
	const live = trpc.helper.game.useQuery(undefined, {
		enabled: Boolean(session.data?.user),
		refetchInterval: 60_000
	}).data
	const characters = picked ?? live?.game?.characters

	// The game knows the level better than a saved build. Follow your newest character of the build's class.
	useEffect(() => {
		if (!(build && characters)) return
		const hidden: string[] = JSON.parse(localStorage.getItem(hiddenCharacters) ?? '[]')
		const level = characters.find(
			({ name, class: characterClass }) =>
				!hidden.includes(name) && (characterClass === build.ascendancy || characterClass === build.className)
		)?.level
		if (!level || level === build.level) return
		let next: NormalizedBuild
		try {
			next = editBuild(build.xml, [{ op: 'level', level }])
		} catch {
			return // A build at the size limit keeps its level. The player can still set it on the Build page.
		}
		setBuild(next)
		setUnexported(current => current && next.xml)
		setChanged(true)
	}, [build, characters])

	useEffect(() => {
		if (!owner) return
		let live = true
		setStatus('')
		setChanged(false)
		async function restoreDraft(key: string) {
			const own = await readDraft(key)
			// Undefined for guests and when the account cannot be reached, null when the account has no draft yet.
			const remote =
				key === 'guest' ? undefined : await trpcClient.savedBuilds.draft.query().catch(() => undefined)
			// Every computer opens the account's draft, unless this device holds edits it has not sent yet
			// that start from that same draft.
			const pending =
				remote === null || (!!remote && own?.base === remote.version && own.updatedAt !== remote.updatedAt)
			const draft = (pending ? own : remote) ?? own ?? (key !== 'guest' ? await readDraft('guest') : undefined)
			if (!live) return
			base.current = remote ? remote.version : remote === null ? null : (own?.base ?? null)
			const active = restore(draft?.build)
			const pinned = restore(draft?.baseline)
			setBuild(active)
			setUnexported(draft?.dirty ? active?.xml : undefined)
			setBaseline(pinned)
			setRevision(draft?.revision)
			setStatus(active || pinned ? (draft === remote ? 'Saved to your account' : 'Saved on this device') : '')
			if (pending && (active || pinned)) setChanged(true)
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
		const account = owner !== 'guest'
		setStatus(account ? 'Saving…' : 'Saving on this device…')
		const draft = { build: build?.xml, baseline: baseline?.xml, revision, dirty, updatedAt: Date.now() }
		latest.current = draft
		const kept = idb('drafts', 'readwrite', store =>
			store.put({ ...draft, base: base.current } satisfies Draft, owner)
		)
		// One request at a time, so a slow request never overwrites a newer draft on the account.
		const sent = account
			? sending.current
					.catch(() => undefined)
					.then(async () => {
						// A newer draft is waiting, so this one need not go out.
						if (latest.current !== draft) return
						const from = base.current
						try {
							base.current = (
								await trpcClient.savedBuilds.saveDraft.mutate({ ...draft, base: from })
							).version
						} catch (error) {
							// The next load sends these edits, but only if the account still holds the copy they start from.
							if (latest.current === draft)
								await idb('drafts', 'readwrite', store =>
									store.put({ ...draft, base: from }, owner)
								).catch(() => undefined)
							throw error
						}
					})
			: undefined
		if (sent) sending.current = sent
		Promise.allSettled([kept, sent]).then(([local, synced]) => {
			if (!live) return
			const empty = !(build || baseline)
			if (account && synced.status === 'fulfilled') setStatus(empty ? '' : 'Saved to your account')
			else if (local.status === 'fulfilled')
				setStatus(
					empty
						? ''
						: synced.status === 'rejected'
							? `Saved on this device only. ${synced.reason instanceof Error ? synced.reason.message : ''}`.trim()
							: 'Saved on this device'
				)
			else return setStatus('Local save failed. Export or save to your account before leaving.')
			setChanged(false)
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
	if (!ready && pathname !== '/') return <Page className="loading">Loading Vaalglass…</Page>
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
				draftStatus: status,
				setCharacters: setPicked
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
