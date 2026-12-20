import { Footprints, Network, Scale, ShieldCheck, Undo2 } from 'lucide-react'
import { Activity, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { editBuild, type NormalizedBuild } from '../../workers/src/build/model'
import { BuildImport } from '../build/Import'
import { useBuild } from '../lib/build'
import { MapRuns } from './MapRuns'
import { NextPassives } from './NextPassives'
import { Readiness } from './Readiness'
import { TryDrop } from './TryDrop'
import './mapping.css'
import { Button } from '../ui/button'
import { Page } from '../ui/page'
import { Panel } from '../ui/panel'

export function meta() {
	return [{ title: 'Mapping · Vaalglass' }]
}

const tabs = [
	['check', 'Map check', ShieldCheck],
	['loot', 'Try loot', Scale],
	['passives', 'Next passives', Network],
	['runs', 'Map runs', Footprints]
] as const

export type DraftProps = {
	build: NormalizedBuild
	apply: (next: NormalizedBuild, note: string, weaponSet?: number) => void
}

type Edit = {
	previous: NormalizedBuild
	next: NormalizedBuild
	dirty: boolean
	note: string
	weaponSet?: number
}

// Reapply the helper's level change to both sides. Never roll back an unrelated edit.
function review(edit: Edit | undefined, build: NormalizedBuild | null) {
	if (!(edit && build)) return
	if (edit.next === build) return edit
	const level = { op: 'level', level: build.level } as const
	try {
		if (editBuild(edit.next.xml, [level]).xml === build.xml)
			return { ...edit, previous: editBuild(edit.previous.xml, [level]) }
	} catch {
		// The previous build may no longer fit the import size limit with the updated level.
		return
	}
}

export default function Mapping() {
	const { build, dirty, setBuild } = useBuild()
	const [last, setLast] = useState<Edit>()
	const edit = useMemo(() => review(last, build), [last, build])
	const [params] = useSearchParams()
	const tab = tabs.find(([key]) => key === params.get('tab'))?.[0] ?? 'check'

	function apply(next: NormalizedBuild, note: string, weaponSet?: number) {
		if (!build) return
		setLast({ previous: build, next, dirty, note, weaponSet })
		setBuild(next, true)
		window.scrollTo(0, 0)
	}

	return (
		<Page className="mapping">
			<h1>Mapping</h1>
			<nav className="map-tabs" aria-label="Mapping tools">
				{tabs.map(([key, label, Icon]) => (
					<Link
						key={key}
						to={key === 'check' ? '/mapping' : `?tab=${key}`}
						aria-current={tab === key ? 'page' : undefined}
					>
						<Icon size={17} aria-hidden="true" />
						{label}
					</Link>
				))}
			</nav>
			{edit && (
				<div role="status" className="map-callout actions">
					{edit.note} Your comparison baseline is unchanged.
					{tab !== 'check' && <Link to="/mapping">Check defences</Link>}
					<Button
						type="button"
						variant="outline"
						className="compact-button min-h-8! px-[11px]! py-1! text-[0.86rem]!"
						onClick={() => {
							setBuild(edit.previous, edit.dirty)
							setLast(undefined)
						}}
					>
						<Undo2 size={15} aria-hidden="true" /> Undo
					</Button>
				</div>
			)}
			<Activity mode={tab === 'check' ? 'visible' : 'hidden'}>
				<Readiness weaponSet={edit?.weaponSet} />
			</Activity>
			<Activity mode={tab === 'runs' ? 'visible' : 'hidden'}>
				<MapRuns />
			</Activity>
			{(tab === 'loot' || tab === 'passives') &&
				(!build ? (
					<Panel>
						<h2>{tab === 'loot' ? 'Try loot on your character' : 'Plan your next passive points'}</h2>
						<p className="muted text-muted">
							Use a PoB2 build with your current equipment and main skill. You can also{' '}
							<Link to="/build">open a saved build</Link>.
						</p>
						<BuildImport compact onImport={setBuild} />
					</Panel>
				) : tab === 'loot' ? (
					<TryDrop build={build} apply={apply} />
				) : (
					<NextPassives build={build} apply={apply} />
				))}
		</Page>
	)
}
