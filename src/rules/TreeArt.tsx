import { useQuery } from '@tanstack/react-query'
import type { inferRouterOutputs } from '@trpc/server'
import { Fragment, memo, useEffect, useId, useMemo, useState } from 'react'
import type { NormalizedBuild } from '../../workers/src/build'
import type { AppRouter } from '../../workers/src/router'
import { keystoneLeap, keystoneRadius } from '../../workers/src/rules/graph'
import { trpc } from '../lib/trpc'

type Rect = { x: number; y: number; w: number; h: number }
/** One sprite cut out of its sheet, with its size in tree units. */
type Art = { url: string; w: number; h: number }
type GraphNode = inferRouterOutputs<AppRouter>['rules']['graph']['nodes'][number]
type Jewels = NormalizedBuild['treeSets'][number]['jewels']
export type SocketedJewels = { items: Jewels; revision?: string }
type Edge = readonly [GraphNode, GraphNode, string]

// Native tree radii in the order the line atlas numbers its orbits.
const orbitRadii = [82, 164, 334, 488, 657, 839, 250, 1076, 1320]

/**
 * Whether to spread the art over many short steps. Chromium paints only the new sprites of a step. Safari, and so every
 * browser on an iPhone, draws the whole map again each time, which takes long enough that all at once is far faster.
 * A hidden tab gets no input to keep waiting, no frames, and only one timer a second.
 */
const inSteps = () => 'userAgentData' in navigator && !document.hidden

/**
 * GGG publishes these sprite sheets with the tree export for tool developers. Each sprite is cut into its own
 * image once, because thousands of cropped views of a whole sheet stall the browser's SVG painting.
 */
export async function loadSprites(tree: string, names: string[]) {
	const base = `https://cdn.jsdelivr.net/gh/grindinggear/poe2-skilltree-export@${tree}/assets/`
	const canvas = document.createElement('canvas')
	// A CPU canvas skips a GPU readback on every toBlob, so cutting blocks the page for far less time.
	const context = canvas.getContext('2d', { willReadFrequently: true })
	if (!context) throw new Error('Canvas is not available.')
	const sheets = await Promise.all(
		names.map(async name => {
			const response = await fetch(`${base}${name}.json`)
			if (!response.ok) throw new Error(`${name}.json returned ${response.status}`)
			const sheet: {
				frames: Record<string, { frame: Rect }>
				meta: { image: string; scale: string }
			} = await response.json()
			const file = await fetch(base + sheet.meta.image)
			if (!file.ok) throw new Error(`${sheet.meta.image} returned ${file.status}`)
			// A bitmap decodes off the main thread. A decoded <img> would decode the whole sheet again on the first cut.
			const bitmap = await createImageBitmap(await file.blob())
			// Safari copies the whole bitmap for every sprite cut from it, so the cuts come from a canvas of the sheet.
			const image = document.createElement('canvas')
			image.width = bitmap.width
			image.height = bitmap.height
			image.getContext('2d', { willReadFrequently: true })?.drawImage(bitmap, 0, 0)
			bitmap.close()
			return { ...sheet, image }
		})
	)
	const cuts: Promise<[string, Art]>[] = []
	let rested = performance.now()
	for (const { frames, meta, image } of sheets) {
		const scale = Number(meta.scale)
		for (const [key, { frame }] of Object.entries(frames)) {
			// Give way to input and drawing between short runs, so a wheel during the load is not held up.
			if (performance.now() - rested > 8 && inSteps()) {
				await new Promise(resolve => setTimeout(resolve))
				rested = performance.now()
			}
			canvas.width = frame.w
			canvas.height = frame.h
			const orbit = key.match(/^line:Orbit(\d+)/)
			const radius = orbit && orbitRadii[Number(orbit[1]) - 1] * scale
			if (radius) {
				// Orbit frames overlap on the sheet. Keep only the arc belonging to this frame.
				context.beginPath()
				context.arc(frame.w, frame.h, radius + 8, 0, 2 * Math.PI)
				context.moveTo(frame.w + radius - 8, frame.h)
				context.arc(frame.w, frame.h, radius - 8, 0, 2 * Math.PI)
				context.clip('evenodd')
			}
			context.drawImage(image, frame.x, frame.y, frame.w, frame.h, 0, 0, frame.w, frame.h)
			// toBlob copies the canvas before it returns, so the next sprite can reuse it.
			cuts.push(
				new Promise((resolve, reject) =>
					canvas.toBlob(blob => {
						if (!blob) return reject(new Error(`Could not cut ${key}.`))
						resolve([key, { url: URL.createObjectURL(blob), w: frame.w / scale, h: frame.h / scale }])
					}, 'image/webp')
				)
			)
		}
	}
	return new Map(await Promise.all(cuts))
}

/** Draw one sprite centred on a tree point. */
export function Sprite({ art, x, y }: { art?: Art; x: number; y: number }) {
	return art ? (
		<image
			href={art.url}
			x={x - art.w / 2}
			y={y - art.h / 2}
			width={art.w}
			height={art.h}
			pointerEvents="none"
			aria-hidden
		/>
	) : null
}

/**
 * Count from 0 up to total, one step per frame, so thousands of new sprites mount and paint over several frames
 * and no single frame holds up a wheel or drag. A total of 0 starts the count again.
 */
export function useStaged(total: number, step: number) {
	const [shown, setShown] = useState(0)
	useEffect(() => {
		if (!total) setShown(0)
		if (shown >= total) return
		const next = () => setShown(inSteps() ? shown + step : total)
		if (!inSteps()) return next()
		const frame = requestAnimationFrame(next)
		document.addEventListener('visibilitychange', next)
		return () => {
			cancelAnimationFrame(frame)
			document.removeEventListener('visibilitychange', next)
		}
	}, [shown, total, step])
	return shown
}

function useSheet(tree: string, name: string, enabled: boolean) {
	return useQuery({
		queryKey: ['tree-sheet', tree, name],
		queryFn: () => loadSprites(tree, [name]),
		enabled: enabled && Boolean(tree),
		staleTime: Number.POSITIVE_INFINITY
	}).data
}

export function TreeBackground({ tree, full }: { tree: string; full: [number, number, number] }) {
	const pattern = useId()
	const art = useSheet(tree, 'background', true)?.get('background:Background2')
	if (!art) return null
	const [x, y, side] = full
	return (
		<g pointerEvents="none" aria-hidden>
			<defs>
				<pattern id={pattern} patternUnits="userSpaceOnUse" width={art.w} height={art.h}>
					<image href={art.url} width={art.w} height={art.h} />
				</pattern>
			</defs>
			{/* shortcut: the tile covers the tree and its margins, extend it with the camera if distant panning needs art. */}
			<rect x={x - 4 * side} y={y - 4 * side} width={9 * side} height={9 * side} fill={`url(#${pattern})`} />
		</g>
	)
}

export const MasteryArt = memo(function MasteryArt({
	tree,
	byId,
	allocated
}: {
	tree: string
	byId: Map<string, GraphNode>
	allocated: Set<string>
}) {
	const masteries = useMemo(
		() => [...byId.values()].filter(node => node.type === 'mastery' && node.effectImage),
		[byId]
	)
	const groups = new Set([...allocated].map(id => byId.get(id)?.group).filter(Boolean))
	const hasActive = (node: GraphNode) => groups.has(node.group)
	const active = useSheet(tree, 'mastery-effect-active', masteries.some(hasActive))
	const inactive = useSheet(tree, 'mastery-effect-disabled', Boolean(masteries.length))
	return masteries.map(node => (
		<Sprite
			key={node.id}
			art={
				(hasActive(node) && active?.get(`masteryEffectActive:${node.effectImage}`)) ||
				inactive?.get(`masteryEffectInactive:${node.effectImage}`)
			}
			x={node.x}
			y={node.y}
		/>
	))
})

type LineState = 'Normal' | 'Intermediate' | 'Active'

function orbitLine(
	a: GraphNode,
	b: GraphNode,
	[cx, cy]: [number, number],
	state: LineState,
	sprites: Map<string, Art>
) {
	const radius = Math.hypot(a.x - cx, a.y - cy)
	const orbit = orbitRadii.findIndex(value => Math.abs(value - radius) < 3)
	if (orbit < 0) return null
	const art = sprites.get(`line:Orbit${orbit + 1}${state}`)
	if (!art) return null

	let start = Math.atan2(a.y - cy, a.x - cx)
	let sweep = Math.atan2(b.y - cy, b.x - cx) - start
	if (sweep > Math.PI) sweep -= 2 * Math.PI
	if (sweep < -Math.PI) sweep += 2 * Math.PI
	if (sweep < 0) {
		start += sweep
		sweep = -sweep
	}
	if (!sweep) return null

	const side = (art.w * radius) / orbitRadii[orbit]
	return Array.from({ length: Math.ceil(sweep / (Math.PI / 2)) }, (_, index) => {
		const offset = (index * Math.PI) / 2
		const angle = (start + offset) * (180 / Math.PI) + 180
		const segment = sweep - offset
		// Clip the quarter circle at the ray through the second node.
		const clipPath =
			segment >= Math.PI / 2
				? undefined
				: segment <= Math.PI / 4
					? `polygon(100% 100%, 0 100%, 0 ${100 * (1 - Math.tan(segment))}%) fill-box`
					: `polygon(100% 100%, 0 100%, 0 0, ${100 * (1 - 1 / Math.tan(segment))}% 0) fill-box`
		return (
			<image
				key={index === 0 ? 'start' : 'end'}
				href={art.url}
				x={cx - side}
				y={cy - side}
				width={side}
				height={side}
				transform={`rotate(${angle} ${cx} ${cy})`}
				style={{ clipPath }}
			/>
		)
	})
}

export const TreeLinks = memo(function TreeLinks({
	tree,
	edges,
	allocated,
	connected,
	path,
	colors
}: {
	tree: string
	edges: Edge[]
	allocated: Set<string>
	connected: Set<string>
	path: Set<string>
	colors: { path: string; allocated: string; edge: string; line: string }
}) {
	const sheet = useSheet(tree, 'line', Boolean(edges.length))
	const shown = useStaged(sheet ? edges.length : 0, 400)
	return (
		<g pointerEvents="none" aria-hidden>
			{edges.map(([a, b, d], index) => {
				// Links past the staged count keep their plain line for a few more frames.
				const sprites = index < shown ? sheet : undefined
				const onPath =
					(path.has(a.id) || path.has(b.id)) && [a.id, b.id].every(id => path.has(id) || allocated.has(id))
				const active = connected.has(a.id) && connected.has(b.id)
				const state = active
					? 'Active'
					: onPath || allocated.has(a.id) || allocated.has(b.id)
						? 'Intermediate'
						: 'Normal'
				const centre = a.arcs[b.id] ?? b.arcs[a.id]
				const connector = sprites?.get(`line:LineConnector${state}`)
				const dx = b.x - a.x
				const dy = b.y - a.y
				const art =
					centre && sprites
						? orbitLine(a, b, centre, state, sprites)
						: connector && (
								<image
									href={connector.url}
									x={a.x}
									y={a.y - connector.h / 2}
									width={Math.hypot(dx, dy)}
									height={connector.h}
									preserveAspectRatio="none"
									transform={`rotate(${Math.atan2(dy, dx) * (180 / Math.PI)} ${a.x} ${a.y})`}
								/>
							)
				return (
					<Fragment key={`${a.id}-${b.id}`}>
						{art}
						{(!art || onPath || active) && (
							<path
								d={d}
								fill="none"
								stroke={
									onPath
										? colors.path
										: active
											? colors.allocated
											: sprites
												? colors.line
												: colors.edge
								}
								strokeOpacity={art ? 0.65 : undefined}
								strokeWidth={sprites ? undefined : onPath ? 2 : 1}
								vectorEffect={sprites ? undefined : 'non-scaling-stroke'}
								style={
									sprites && {
										strokeWidth: `max(${onPath || active ? 14 : 9}px, calc(var(--zoom) * ${onPath || active ? 2 : 1}px))`
									}
								}
							/>
						)}
					</Fragment>
				)
			})}
		</g>
	)
})

function jewelSprite({ name, text }: Jewels[number], node: GraphNode) {
	const base = text.match(/^Rarity: (?:Rare|Unique|Relic)\n[^\n]+\n([^\n]+)/im)?.[1] ?? name
	const color = /\bruby\b/i.test(base)
		? 'Red'
		: /\bemerald\b/i.test(base)
			? 'Green'
			: /\bsapphire\b/i.test(base)
				? 'Blue'
				: /\b(?:timeless|historic)\b/i.test(base)
					? 'Legion'
					: /\b(?:eye jewel|abyssal jewel)\b/i.test(base)
						? 'Abyss'
						: 'Prismatic'
	const suffix = /\bsinister\b/i.test(node.name)
		? {
				Red: 'AltRed',
				Green: 'AltPurple',
				Blue: 'AltBlue',
				Prismatic: 'AltPurple',
				Legion: 'LegionAlt',
				Abyss: 'AbyssAlt'
			}[color]
		: color + (node.blighted ? 'Alt' : '')
	return `jewel:JewelSocketActive${suffix}`
}

/** Entwined Realities rings around each allocated keystone, layered from GGG's three Oracle sprites. */
export function KeystoneRings({ tree, nodes, allocated }: { tree: string; nodes: GraphNode[]; allocated?: string[] }) {
	const { keystones, size } = useMemo(() => {
		const taken = nodes.filter(node => allocated?.includes(node.id))
		const leap = taken.find(node => keystoneLeap.test(node.text))
		return leap
			? { keystones: taken.filter(node => node.kind === 'keystone'), size: 2 * keystoneRadius(leap) }
			: { keystones: [], size: 0 }
	}, [nodes, allocated])
	const art = useSheet(tree, 'jewel-radius', keystones.length > 0)
	if (!art) return null
	return keystones.map(node => (
		<Fragment key={node.id}>
			{[2, 1, 3].map(layer => {
				const sprite = art.get(`jewelRadius:DruidOracleAscendancy${layer}`)
				return sprite && <Sprite key={layer} art={{ ...sprite, w: size, h: size }} x={node.x} y={node.y} />
			})}
		</Fragment>
	))
}

export function useSocketArt(tree: string, nodes: GraphNode[], jewels?: SocketedJewels) {
	const items = jewels?.items
	const sockets = useMemo(() => {
		if (!items?.length) return []
		const byId = new Map(nodes.filter(node => node.type === 'socket').map(node => [node.id, node]))
		return items.flatMap(jewel => {
			const node = byId.get(jewel.nodeId)
			return node && jewel.name ? [{ node, jewel }] : []
		})
	}, [items, nodes])
	const sprites = useSheet(tree, 'jewel', Boolean(sockets.length))
	const { data: radii } = trpc.rules.jewel.useQuery(
		{ revision: jewels?.revision },
		{ enabled: Boolean(tree) && sockets.some(({ jewel }) => /^rarity: (?:unique|relic)$/im.test(jewel.text)) }
	)
	const rings = sockets.flatMap(({ node, jewel }) => {
		const entry = radii?.jewels.find(item => item.name.toLowerCase() === jewel.name.toLowerCase())
		if (!entry?.radius || entry.radius <= 0) return []
		const faction = /Conquered by (?:the )?(Vaal|Karui|Maraketh|Templar|Eternal Empire|Kalguur)\b/i.exec(jewel.text)
		return [{ node, radius: entry.radius, faction: faction?.[1].toLowerCase().replace(' ', '') }]
	})
	const radiusSprites = useSheet(tree, 'jewel-radius', Boolean(rings.length))
	return {
		socketed: new Map(sockets.map(({ node, jewel }) => [node.id, sprites?.get(jewelSprite(jewel, node))])),
		rings: rings.map(({ node, radius, faction }) => {
			const prefix = ['Vaal', 'Karui', 'Maraketh', 'Templar', 'EternalEmpire', 'Kalguur'].find(
				name => name.toLowerCase() === faction
			)
			const art = radiusSprites?.get(`jewelRadius:${prefix ?? ''}JewelCircle1`)
			return art && <Sprite key={node.id} art={{ ...art, w: 2 * radius, h: 2 * radius }} x={node.x} y={node.y} />
		})
	}
}
