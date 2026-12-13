import { createContext, type ReactNode, useContext, useEffect, useState } from 'react'
import type { NormalizedBuild } from '../../workers/src/build'

type Selection = NormalizedBuild | null
const BuildContext = createContext<{
	revision?: string
	setRevision: (revision?: string) => void
	build: Selection
	baseline: Selection
	setBuild: (build: Selection) => void
	setBaseline: (build: Selection) => void
} | null>(null)

export function BuildProvider({ children }: { children: ReactNode }) {
	const [revision, setRevision] = useState<string>()
	const [build, setBuild] = useState<Selection>(null)
	const [baseline, setBaseline] = useState<Selection>(null)
	const hasDraft = Boolean(build || baseline)
	useEffect(() => {
		if (!hasDraft) return
		function warn(event: BeforeUnloadEvent) {
			event.preventDefault()
		}
		window.addEventListener('beforeunload', warn)
		return () => window.removeEventListener('beforeunload', warn)
	}, [hasDraft])
	return (
		<BuildContext.Provider value={{ revision, setRevision, build, setBuild, baseline, setBaseline }}>
			{children}
		</BuildContext.Provider>
	)
}

export function useBuild() {
	const value = useContext(BuildContext)
	if (!value) throw new Error('Build provider is missing.')
	return value
}
