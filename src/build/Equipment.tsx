import {
	createDrawerController,
	Drawer,
	DrawerBackdrop,
	DrawerClose,
	DrawerContent,
	DrawerTitle,
	DrawerTrigger
} from '@ui-sdk/react/drawer'
import { createTooltipController, Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import { Plus, X } from 'lucide-react'
import { type ReactNode, type RefObject, useRef, useState } from 'react'
import type { BuildEdit, Item, NormalizedBuild } from '../../workers/src/build'
import { SLOTS } from '../../workers/src/build/slots'
import { type Art, useArt } from '../lib/art'
import './equipment.css'

type Place = [column: string, row: string]
/** The slot the drawer shows. Without a slot, the drawer adds an item to a slot the player picks. */
type Target = { slot?: string; label: string }

const ROMAN = ['I', 'II', 'III']
const WEAPONS: Record<number, [main: string, off: string]> = {
	1: ['Weapon 1', 'Weapon 2'],
	2: ['Weapon 1 Swap', 'Weapon 2 Swap'],
	3: ['Weapon 1 Set 3', 'Weapon 2 Set 3']
}
// Half-cell grid of the in-game inventory: 20 columns, a tab row and 16 rows.
const PLACES: Record<string, Place> = {
	Helmet: ['9 / 13', '2 / 6'],
	'Body Armour': ['9 / 13', '6 / 12'],
	Amulet: ['13 / 15', '6 / 8'],
	'Ring 1': ['7 / 9', '8 / 10'],
	'Ring 2': ['13 / 15', '8 / 10'],
	Gloves: ['5 / 9', '10 / 14'],
	Belt: ['9 / 13', '12 / 14'],
	Boots: ['13 / 17', '10 / 14'],
	'Flask 1': ['6 / 8', '14 / 18'],
	'Flask 2': ['14 / 16', '14 / 18'],
	'Charm 1': ['8 / 10', '15 / 17'],
	'Charm 2': ['10 / 12', '15 / 17'],
	'Charm 3': ['12 / 14', '15 / 17']
}
const SIDE_ROWS = ['2 / 6', '6 / 10']
// shortcut: reads two-handedness from the art path, so an item without art never ghosts into the off hand.
const TWO_HANDED = /TwoHand|Bow|Staff|Crossbow|Talisman/i

const PROPS = /^(Armour|Evasion Rating|Energy Shield|Quality|Rune):/
const AFFIX = / \((implicit|rune|enchant)\)$/
const clean = (line: string) => line.replace(/\{[^}]*\}/g, '').replace(AFFIX, '')

/** Tooltip lines from Path of Building item text, or from text copied in the game. */
function details(item: Item) {
	const lines = item.text
		.split('\n')
		.map(line => line.trim())
		.filter(Boolean)
	const find = (pattern: RegExp) => lines.map(line => pattern.exec(line)?.[1]).find(Boolean)
	const at = lines.findIndex(line => line.startsWith('Implicits:'))
	const count = at < 0 ? 0 : Number(lines[at].slice(10))
	// Game text lists its affixes in the blocks after the item level, and marks implicits, runes and enchants.
	const blocks = item.text.split(/\n-{4,}\n/).map(block => block.split('\n').filter(Boolean))
	const level = blocks.findIndex(block => block.some(line => line.startsWith('Item Level:')))
	const affixes = blocks.slice(level < 0 ? 1 : level + 1).flat()
	return {
		props: lines.filter(line => PROPS.test(line) && line !== 'Quality: 0'),
		implicits: (at < 0 ? affixes.filter(line => AFFIX.test(line)) : lines.slice(at + 1, at + 1 + count)).map(clean),
		mods: (at < 0 ? affixes.filter(line => !AFFIX.test(line)) : lines.slice(at + 1 + count)).map(clean),
		itemLevel: find(/^Item Level: (\d+)/),
		requires: find(/^(?:LevelReq|Level): (\d+)/)
	}
}

/** Rune names by socket, and null for an empty socket. Jewel sockets show the jewel instead. */
function sockets(item: Item) {
	const lines = item.text.split('\n')
	const count =
		lines
			.find(line => line.startsWith('Sockets:'))
			?.slice(8)
			.match(/S/g)?.length ?? 0
	const runes = lines.filter(line => line.startsWith('Rune:')).map(line => line.slice(5).trim())
	return Array.from({ length: count }, (_, index) => runes[index] ?? null)
}

const rarity = (item: Item) => item.rarity.toLowerCase() || 'normal'

function Picture({ art, className = 'item-art' }: { art?: Art; className?: string }) {
	return art ? (
		<img
			className={className}
			src={art.url}
			alt=""
			width={art.width * 47}
			height={art.height * 47}
			loading="lazy"
		/>
	) : null
}

export function Equipment({
	build,
	apply,
	header
}: {
	build: NormalizedBuild
	apply: (...edits: BuildEdit[]) => void
	header?: ReactNode
}) {
	const art = useArt()
	const [tip] = useState(() => createTooltipController<Item>())
	const [drawer] = useState(() => createDrawerController<Target>())
	const close = useRef<HTMLButtonElement>(null)
	const itemSet = build.itemSets.find(set => set.id === build.active.items)
	const setId = itemSet?.id ?? '1'
	const items = itemSet?.items ?? []
	const bySlot = new Map(items.map(item => [item.slot, item]))

	// The tabs switch at once. The build catches up when the weapon set edit applies.
	const saved = itemSet?.weaponSet || 1
	const [shown, setShown] = useState(saved)
	const [seen, setSeen] = useState(saved)
	if (seen !== saved) {
		setSeen(saved)
		setShown(saved)
	}
	const others = [1, 2, 3].filter(set => set !== shown)
	const [main, off] = WEAPONS[shown].map(slot => bySlot.get(slot))
	const mainArt = main && art.item(main)

	const jewels = new Map(
		Object.values(WEAPONS)
			.flat()
			.map(slot => [slot, items.find(item => item.slot.startsWith(`${slot} Jewel Socket`))])
	)
	const placed = new Set([
		...jewels.keys(),
		...Object.keys(PLACES),
		...[...jewels.values()].flatMap(jewel => jewel?.slot ?? [])
	])
	// Slots off the in-game layout, such as Ring 3, arm and leg slots, and extra jewel sockets.
	const extras = items.filter(item => !placed.has(item.slot))
	const free = SLOTS.filter(slot => !bySlot.has(slot))

	const cell = (slot: string, label: string, place: Place, className = '', ghost?: Art) => {
		const item = bySlot.get(slot)
		const style = { gridColumn: place[0], gridRow: place[1] }
		const payload = { slot, label }
		if (!item)
			return (
				<DrawerTrigger
					key={slot}
					controller={drawer}
					payload={payload}
					className={`inv-slot inv-empty ${className}`}
					style={style}
					aria-label={`${label}: empty`}
				>
					<Picture art={ghost} className="item-art inv-ghost" />
				</DrawerTrigger>
			)
		const picture = art.item(item)
		const holes = sockets(item)
		return (
			<TooltipTrigger
				key={slot}
				controller={tip}
				payload={item}
				className={`inv-slot frame-${rarity(item)} ${className}`}
				style={style}
				aria-label={`${label}: ${item.name}`}
				render={<DrawerTrigger controller={drawer} payload={payload} />}
			>
				{picture ? (
					<Picture art={picture} />
				) : (
					<span className={`inv-name rarity-${rarity(item)}`}>{item.name}</span>
				)}
				{holes.length > 0 && (
					<span className="inv-sockets" aria-hidden="true">
						{holes.map((rune, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: sockets have no identity besides position.
							<i key={index}>
								<Picture art={rune ? art.named(rune) : undefined} className="" />
							</i>
						))}
					</span>
				)}
			</TooltipTrigger>
		)
	}

	/** A weapon, and its jewel in its socket. */
	const weapon = (slot: string, label: string, place: Place, className = '', ghost?: Art) => {
		const jewel = jewels.get(slot)
		return [
			cell(slot, label, place, className, ghost),
			jewel && cell(jewel.slot, `${label} jewel`, place, `inv-jewel ${className}`)
		]
	}

	const tabs = (hand: string, column: string) => (
		<div
			className="inv-tabs"
			style={{ gridColumn: column, gridRow: '1 / 2' }}
			role="group"
			aria-label={`${hand} weapon set`}
		>
			{ROMAN.map((numeral, index) => (
				<button
					key={numeral}
					type="button"
					className={shown === index + 1 ? 'is-active' : ''}
					aria-pressed={shown === index + 1}
					aria-label={`Weapon set ${numeral}`}
					onClick={() => {
						setShown(index + 1)
						if (index + 1 !== saved) apply({ op: 'weaponSet', set: setId, weaponSet: index + 1 })
					}}
				>
					{numeral}
				</button>
			))}
		</div>
	)

	const grid = (
		<div className="inventory">
			{tabs('Main hand', '3 / 7')}
			{tabs('Off hand', '15 / 19')}
			{others.map((set, index) =>
				weapon(WEAPONS[set][0], `Set ${ROMAN[set - 1]} main hand`, ['1 / 3', SIDE_ROWS[index]], 'inv-side')
			)}
			{others.map((set, index) =>
				weapon(WEAPONS[set][1], `Set ${ROMAN[set - 1]} off hand`, ['19 / 21', SIDE_ROWS[index]], 'inv-side')
			)}
			{weapon(WEAPONS[shown][0], 'Main hand', ['3 / 7', '2 / 10'])}
			{weapon(
				WEAPONS[shown][1],
				'Off hand',
				['15 / 19', '2 / 10'],
				'',
				!off && mainArt && TWO_HANDED.test(mainArt.url) ? mainArt : undefined
			)}
			{Object.entries(PLACES).map(([slot, place]) => cell(slot, slot, place))}
		</div>
	)

	return (
		<div className="equipment">
			<div className="table-head">
				<h2>Equipment</h2>
				{header}
			</div>
			{grid}
			<div className="inv-extras">
				{extras.map(item => cell(item.slot, item.slot, ['auto', 'auto']))}
				{free.length > 0 && (
					<DrawerTrigger
						controller={drawer}
						payload={{ label: 'Add item' }}
						className="quiet-button"
						aria-label="Add item"
					>
						<Plus size={16} aria-hidden="true" />
					</DrawerTrigger>
				)}
			</div>
			<Tooltip controller={tip} delay={0}>
				<TooltipContent<Item>
					side="right"
					align="start"
					sideOffset={12}
					collisionPadding={8}
					className={state => `item-tip tip-${state.payload ? rarity(state.payload) : 'normal'}`}
				>
					{state => state.payload && <ItemTip item={state.payload} />}
				</TooltipContent>
			</Tooltip>
			<Drawer controller={drawer} side="right">
				<DrawerBackdrop className="drawer-backdrop" />
				<DrawerContent<Target> className="equip-drawer" initialFocus={() => close.current}>
					{({ payload: open }) => {
						if (!open) return null
						const item = open.slot ? bySlot.get(open.slot) : undefined
						return (
							<ItemPanel
								key={open.slot ?? ''}
								target={open}
								item={item}
								art={item && art.item(item)}
								close={close}
								free={free}
								save={(slot, text) => {
									apply({ op: 'item', set: setId, slot, text })
									drawer.close()
								}}
							/>
						)
					}}
				</DrawerContent>
			</Drawer>
		</div>
	)
}

function ItemTip({ item }: { item: Item }) {
	const { props, implicits, mods, itemLevel, requires } = details(item)
	const meta = [itemLevel && `Item level ${itemLevel}`, requires && requires !== '0' && `Requires level ${requires}`]
	return (
		<>
			<header>
				<strong>{item.name}</strong>
				{item.base !== item.name && <span>{item.base}</span>}
			</header>
			{props.length > 0 && (
				<section className="tip-props">
					{props.map(line => (
						<p key={line}>{line}</p>
					))}
				</section>
			)}
			{meta.some(Boolean) && <section className="tip-props">{meta.filter(Boolean).join(' · ')}</section>}
			{implicits.length > 0 && (
				<section className="tip-implicit">
					{implicits.map(line => (
						<p key={line}>{line}</p>
					))}
				</section>
			)}
			{mods.length > 0 && (
				<section className="tip-mods">
					{mods.map(line => (
						<p key={line}>{line}</p>
					))}
				</section>
			)}
		</>
	)
}

function ItemPanel({
	target,
	item,
	art,
	close,
	free,
	save
}: {
	target: Target
	item?: Item
	art?: Art
	close: RefObject<HTMLButtonElement | null>
	/** Empty slots, for an item added without a slot. */
	free: readonly string[]
	save: (slot: string, text: string | null) => void
}) {
	const [pasting, setPasting] = useState(!item)
	const lines = item && details(item)
	return (
		<>
			<div className="equip-drawer-head">
				<Picture art={art} />
				<div className="equip-drawer-title">
					<p className="slot-label">{item ? target.label : 'Empty'}</p>
					<DrawerTitle className={item ? `rarity-${rarity(item)}` : undefined}>
						{item ? item.name : target.label}
					</DrawerTitle>
					{item && item.base !== item.name && <p className="muted">{item.base}</p>}
				</div>
				<DrawerClose ref={close} className="quiet-button" aria-label="Close">
					<X size={18} aria-hidden="true" />
				</DrawerClose>
			</div>
			{lines && (
				<div className="item-card">
					{lines.props.length > 0 && <p className="muted small">{lines.props.join(' · ')}</p>}
					{lines.implicits.length > 0 && (
						<ul className="mods implicit">
							{lines.implicits.map(line => (
								<li key={line}>{line}</li>
							))}
						</ul>
					)}
					{lines.mods.length > 0 && (
						<ul className="mods">
							{lines.mods.map(line => (
								<li key={line}>{line}</li>
							))}
						</ul>
					)}
				</div>
			)}
			{pasting ? (
				<form
					className="paste-form"
					onSubmit={event => {
						event.preventDefault()
						const form = new FormData(event.currentTarget)
						save(target.slot ?? String(form.get('slot')), String(form.get('text')))
					}}
				>
					{!target.slot && (
						<label>
							Slot
							<select name="slot">
								{free.map(slot => (
									<option key={slot}>{slot}</option>
								))}
							</select>
						</label>
					)}
					<textarea
						name="text"
						rows={8}
						aria-label="Item text"
						placeholder={'Item Class: ...\nRarity: Rare\n...'}
						required
						maxLength={20_000}
						spellCheck={false}
						data-drawer-no-drag
					/>
					<div className="actions">
						<button type="submit" className="primary-button">
							{item ? 'Swap in' : 'Equip'}
						</button>
						{item && (
							<button type="button" className="quiet-button" onClick={() => setPasting(false)}>
								Cancel
							</button>
						)}
					</div>
				</form>
			) : (
				<div className="actions">
					<button type="button" className="outline-button" onClick={() => setPasting(true)}>
						Try another item
					</button>
					{target.slot && (
						<button type="button" className="quiet-button" onClick={() => save(target.slot ?? '', null)}>
							Clear slot
						</button>
					)}
				</div>
			)}
		</>
	)
}
