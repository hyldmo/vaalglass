import { Footprints, Network, Scale, ShieldCheck } from 'lucide-react'
import { Activity } from 'react'
import { Link, useSearchParams } from 'react-router'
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

export default function Mapping() {
	const { build, setBuild } = useBuild()
	const [params] = useSearchParams()
	const tab = tabs.find(([key]) => key === params.get('tab'))?.[0] ?? 'check'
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
					<TryDrop build={build} />
				) : (
					<NextPassives build={build} />
				))}
		</main>
	)
}
