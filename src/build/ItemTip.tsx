import type { Item } from '../../workers/src/build'
import './item-tip.css'

const PROPS = /^(Armour|Evasion Rating|Energy Shield|Quality|Rune):/
const AFFIX = / \((implicit|rune|enchant)\)$/
const clean = (line: string) => line.replace(/\{[^}]*\}/g, '').replace(AFFIX, '')

/** Tooltip lines from Path of Building item text, or from text copied in the game. */
export function details(item: Item) {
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

export const rarity = (item: Pick<Item, 'rarity'>) => item.rarity.toLowerCase() || 'normal'

export function ItemTip({ item }: { item: Item }) {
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
