import { useMemo } from 'react'
import type { Item } from '../../workers/src/build'
import type { ArtCells } from '../../workers/src/catalog/ops'
import { trpc } from './trpc'

/** Game art for an item, rune or gem. `width` and `height` are inventory cells. */
export type Art = { url: string; width: number; height: number }

const image = (cells: ArtCells | undefined): Art | undefined =>
	cells && {
		url: `https://repoe-fork.github.io/poe2/${encodeURI(cells[0])}.webp`,
		width: cells[1],
		height: cells[2]
	}

/** Art from the active catalog. Both lookups return undefined while it loads or when a name is unknown. */
export function useArt(): { item: (item: Item) => Art | undefined; named: (name: string) => Art | undefined } {
	const { data } = trpc.catalog.art.useQuery(undefined, { staleTime: Number.POSITIVE_INFINITY })
	return useMemo(() => {
		const { unique = {}, base = {}, gem = {} } = data ?? {}
		const longestFirst = Object.keys(base).sort((a, b) => b.length - a.length)
		return {
			// Magic and normal items carry their full name as the base, such as "Glowing Iron Ring of the Fox".
			item: ({ name, base: type }) =>
				image(unique[name] ?? base[type] ?? base[longestFirst.find(known => type.includes(known)) ?? '']),
			named: name => image(gem[name] ?? base[name])
		}
	}, [data])
}
