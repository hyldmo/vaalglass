import { Fragment, useId } from 'react'
import './stats.css'
import { Panel } from '../ui/panel'

type Stats = Record<string, number>
type Format = (value: number) => string
type Line = [label: string, value: string]
type Part = { key: string; name?: string; tone?: string; format?: Format; low?: (stats: Stats) => boolean }
type Row = { label: string; parts: Part[]; detail?: (stats: Stats) => Line[]; shown?: (value: number) => boolean }

const count = new Intl.NumberFormat('en-US')
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
// PoB truncates like "%d"; rounding first drops float noise such as 1.17 - 1 = 0.16999…
const trunc = (value: number) => Math.trunc(Math.round(value * 1e6) / 1e6)
const whole: Format = value => count.format(trunc(value))
const percent: Format = value => `${whole(value)}%`
const short: Format = value => compact.format(value).replace('K', 'k')
const rate: Format = value => `${value < 10 ? count.format(trunc(value * 10) / 10) : whole(value)}/s`
const has = (stats: Stats, key: string) => Number.isFinite(stats[key])
const visible = (row: Row, stats: Stats) =>
	row.parts.filter(part => has(stats, part.key) && (row.shown?.(stats[part.key]) ?? true))
const line = (stats: Stats, label: string, key: string, format: Format = whole): Line[] =>
	has(stats, key) ? [[label, format(stats[key])]] : []

const ATTRIBUTES = [
	['Str', 'Strength', 'tone-str'],
	['Dex', 'Dexterity', 'tone-dex'],
	['Int', 'Intelligence', 'tone-int']
] as const
const CHARGES = [
	['Endurance', 'tone-str'],
	['Frenzy', 'tone-dex'],
	['Power', 'tone-int']
] as const
const DAMAGE = [
	['Physical', 'tone-phys'],
	['Fire', 'tone-fire'],
	['Cold', 'tone-cold'],
	['Lightning', 'tone-lightning'],
	['Chaos', 'tone-chaos']
] as const
const RESISTS = DAMAGE.slice(1)
const ELEMENTAL = new Set<string>(['Fire', 'Cold', 'Lightning'])

// Fresh calculations carry PoB's Missing<Type>Resist; saved stats only have the resist, so assume the 75% base cap.
const missing = (stats: Stats, type: string) => stats[`Missing${type}Resist`] ?? 75 - stats[`${type}Resist`]

const SECTIONS: { title: string; rows: Row[] }[] = [
	{
		title: 'Character',
		rows: [
			{
				label: 'Attributes',
				parts: ATTRIBUTES.map(([key, name, tone]) => ({
					key,
					name,
					tone,
					low: stats => stats[`Req${key}`] > stats[key]
				})),
				detail: stats =>
					ATTRIBUTES.flatMap(([key, name]) => [
						...line(stats, name, key),
						...line(stats, `${name} required`, `Req${key}`)
					])
			},
			{
				label: 'Movement speed',
				parts: [{ key: 'EffectiveMovementSpeedMod', format: value => percent(value * 100) }]
			},
			{
				label: 'Item rarity',
				parts: [{ key: 'EffectiveLootRarityMod', format: value => percent((value - 1) * 100) }]
			},
			{
				label: 'Charges',
				parts: CHARGES.map(([type, tone]) => ({ key: `${type}Charges`, name: type, tone })),
				detail: stats =>
					CHARGES.flatMap(([type]) =>
						line(stats, type, `${type}Charges`, value =>
							has(stats, `${type}ChargesMax`)
								? `${whole(value)} / ${whole(stats[`${type}ChargesMax`])}`
								: whole(value)
						)
					)
			}
		]
	},
	{
		title: 'Defensive',
		rows: [
			{ label: 'Life', parts: [{ key: 'Life' }] },
			{ label: 'Energy shield', parts: [{ key: 'EnergyShield' }] },
			{ label: 'Runic ward', parts: [{ key: 'Ward' }] },
			{ label: 'Mana', parts: [{ key: 'Mana' }] },
			{ label: 'Spirit', parts: [{ key: 'Spirit' }] },
			{ label: 'Armour', parts: [{ key: 'Armour' }] },
			{
				label: 'Damage reduction',
				parts: DAMAGE.slice(0, 4).map(([type, tone]) => ({
					key: `${type}DamageReduction`,
					name: type,
					tone,
					format: percent
				}))
			},
			{ label: 'Evasion rating', parts: [{ key: 'Evasion' }] },
			{ label: 'Evade chance', parts: [{ key: 'EvadeChance', format: percent }] },
			{
				label: 'Resistances',
				parts: RESISTS.map(([type, tone]) => ({
					key: `${type}Resist`,
					name: type,
					tone,
					format: percent,
					low: ELEMENTAL.has(type) ? stats => missing(stats, type) > 0 : undefined
				})),
				detail: stats =>
					RESISTS.flatMap(([type]) => {
						const over = stats[`${type}ResistOverCap`]
						const under = ELEMENTAL.has(type) ? missing(stats, type) : 0
						return [
							...line(stats, type, `${type}Resist`, percent),
							...(over > 0 ? [[`${type} over cap`, `+${percent(over)}`] as Line] : []),
							...(under > 0 ? [[`${type} under cap`, percent(-under)] as Line] : [])
						]
					})
			},
			{
				label: 'Effective health pool',
				parts: [{ key: 'TotalEHP', format: short }],
				detail: stats => [
					...line(stats, 'Effective health pool', 'TotalEHP'),
					...line(stats, 'Hits to die', 'TotalNumberOfHits', value => count.format(trunc(value * 10) / 10)),
					...line(stats, 'Enemy hit', 'totalEnemyDamageIn'),
					...line(
						stats,
						'Survival time',
						'EHPSurvivalTime',
						value => `${count.format(trunc(value * 10) / 10)}s`
					)
				]
			},
			{
				label: 'Max hit',
				parts: DAMAGE.map(([type, tone]) => ({
					key: `${type}MaximumHitTaken`,
					name: type,
					tone,
					format: short
				})),
				detail: stats => DAMAGE.flatMap(([type]) => line(stats, type, `${type}MaximumHitTaken`))
			}
		]
	},
	{
		title: 'Recovery',
		rows: [
			{ label: 'Life regen', parts: [{ key: 'LifeRegenRecovery', format: rate }], shown: value => value > 0 },
			{ label: 'Mana regen', parts: [{ key: 'ManaRegenRecovery', format: rate }] },
			{ label: 'Energy shield recharge', parts: [{ key: 'EnergyShieldRecharge', format: rate }] }
		]
	}
]

function StatRow({ row, stats }: { row: Row; stats: Stats }) {
	const id = useId()
	const parts = visible(row, stats)
	const lines =
		row.detail?.(stats) ??
		(parts.length > 1 ? parts.map(part => [part.name ?? '', (part.format ?? whole)(stats[part.key])] as Line) : [])
	if (!parts.length) return null
	const tip = lines.length > 0
	return (
		<div
			className={tip ? 'stat-row has-tip' : 'stat-row'}
			tabIndex={tip ? 0 : undefined}
			aria-describedby={tip ? id : undefined}
		>
			<dt>{row.label}</dt>
			<dd>
				{parts.map((part, at) => (
					<Fragment key={part.key}>
						{at > 0 && <span className="stat-sep"> / </span>}
						<span className={part.low?.(stats) ? `${part.tone ?? ''} stat-low` : part.tone}>
							{(part.format ?? whole)(stats[part.key])}
						</span>
					</Fragment>
				))}
				{tip && (
					<div role="tooltip" id={id} className="stat-tip">
						<dl>
							{lines.map(([label, value]) => (
								<Fragment key={label}>
									<dt>{label}</dt>
									<dd>{value}</dd>
								</Fragment>
							))}
						</dl>
					</div>
				)}
			</dd>
		</div>
	)
}

export function StatsPanel({ stats }: { stats: Stats }) {
	const sections = SECTIONS.filter(section => section.rows.some(row => visible(row, stats).length))
	return (
		<Panel className="stats-panel">
			<h2>Stats</h2>
			{sections.map(section => (
				<div key={section.title} className="stats-group">
					<h3>{section.title}</h3>
					<dl>
						{section.rows.map(row => (
							<StatRow key={row.label} row={row} stats={stats} />
						))}
					</dl>
				</div>
			))}
		</Panel>
	)
}
