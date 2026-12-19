import { Footprints, Network, Scale, ShieldCheck, Undo2 } from 'lucide-react'
import { Activity, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { NormalizedBuild } from '../../workers/src/build'
import { BuildImport } from '../build/Import'
import { useBuild } from '../lib/build'
import { MapRuns } from './MapRuns'
import { NextPassives } from './NextPassives'
import { Readiness } from './Readiness'
import { TryDrop } from './TryDrop'
import './mapping.css'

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
	apply: (next: NormalizedBuild, note: string) => void
}

export default function Mapping() {
	const { build, dirty, setBuild } = useBuild()
	const [edit, setEdit] = useState<{ next: NormalizedBuild; note: string; undo: () => void }>()
	const [params] = useSearchParams()
	const tab = tabs.find(([key]) => key === params.get('tab'))?.[0] ?? 'check'

	function apply(next: NormalizedBuild, note: string) {
		setEdit({
			next,
			note,
			undo: () => {
				setBuild(build, dirty)
				setEdit(undefined)
			}
		})
		setBuild(next, true)
		window.scrollTo(0, 0)
	}

	return (
		<main className="page mapping">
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
			{edit?.next === build && (
				<div role="status" className="map-callout actions">
					{edit.note} Your comparison baseline is unchanged.
					{tab !== 'check' && <Link to="/mapping">Check defences</Link>}
					<button type="button" className="compact-button outline-button" onClick={edit.undo}>
						<Undo2 size={15} aria-hidden="true" /> Undo
					</button>
				</div>
			)}
			<Activity mode={tab === 'check' ? 'visible' : 'hidden'}>
				<Readiness />
			</Activity>
			<Activity mode={tab === 'runs' ? 'visible' : 'hidden'}>
				<MapRuns />
			</Activity>
			{(tab === 'loot' || tab === 'passives') &&
				(!build ? (
					<section className="panel">
						<h2>{tab === 'loot' ? 'Try loot on your character' : 'Plan your next passive points'}</h2>
						<p className="muted">
							Use a PoB2 build with your current equipment and main skill. You can also{' '}
							<Link to="/build">open a saved build</Link>.
						</p>
						<BuildImport compact onImport={setBuild} />
					</section>
				) : tab === 'loot' ? (
					<TryDrop build={build} apply={apply} />
				) : (
					<NextPassives build={build} apply={apply} />
				))}
		</main>
	)
}
