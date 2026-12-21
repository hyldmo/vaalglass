// @vitest-environment happy-dom

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import xml from '../../engine/fixtures/three-sets.xml?raw'
import type { Request } from '../../src/combat/pob.worker'
import { BuildProvider, useBuild } from '../../src/lib/build'
import Mapping from '../../src/mapping/Mapping'
import { editBuild, load, normalize } from '../src/build/model'

const original = normalize(load(xml), xml)
// Chaos Inoculation is exclusive to set II. The build uses set III.
const draft = editBuild(xml, [
	{ op: 'nodes', id: original.active.tree, nodes: original.nodes, weaponSets: { 2: ['56349'] } }
])
const spear =
	'Item Class: Spears\nRarity: Rare\nNew Spear\nHardwood Spear\n--------\nItem Level: 71\n--------\n+40 to maximum Life'
vi.mock('../../src/lib/storage', () => ({ idb: async () => ({ build: draft.xml, baseline: xml }) }))
vi.mock('../../src/lib/trpc', () => ({
	trpc: {
		account: { session: { useQuery: () => ({}) } },
		helper: { game: { useQuery: () => ({}) } },
		companion: { leagues: { useQuery: () => ({}) } },
		rules: {
			graph: { useQuery: () => ({ data: { snapshot: { revision: 'test' }, nodes: [] } }) },
			tree: {
				useMutation() {
					const [variables, mutate] = React.useState<{ nodes: string[] }>()
					const path = { id: '999', name: 'Test path', cost: 1, path: ['999'] }
					const nearby = variables?.nodes.includes(path.id) ? [] : [path]
					return { variables, mutate, data: { nearby, findings: [], skipped: [] } }
				}
			}
		}
	}
}))

function stats(xml: string, weaponSet = 1) {
	const build = normalize(load(xml), xml)
	const life = build.items.some(item => item.name === 'New Spear') ? 1040 : 1000
	const chest = build.items.some(item => item.slot === 'Body Armour')
	const fire = (weaponSet === 2 ? 30 : 60) + (chest ? 10 : 0)
	return { Life: life, FireResist: fire, ChaosResist: 0 }
}
// Leave the new passive calculation in flight so it can be interrupted by applying the path.
class Calculator {
	onmessage!: (message: object) => void
	terminate = () => undefined
	postMessage({ jobs }: Request) {
		const results = []
		for (const { xml, weaponSet, trials } of jobs) {
			const build = normalize(load(xml), xml)
			if (build.nodes.includes('999')) return
			const run = (source: string) =>
				trials?.sets.map(set => ({
					weaponSet: set.weaponSet,
					skill: 'Strike',
					stats: stats(source, set.weaponSet)
				}))
			const place = (text: string | null, clear: string[]) =>
				editBuild(xml, [
					{ op: 'item', set: build.active.items, slot: trials?.slot ?? '', text },
					...clear.map(slot => ({ op: 'item' as const, set: build.active.items, slot, text: null }))
				]).xml
			results.push({
				weaponSet,
				skill: 'Strike',
				stats: stats(xml, weaponSet),
				version: {},
				assumptions: [],
				unsupported: [],
				trials: trials && {
					baseline: run(xml),
					items: trials.items.map(({ text, clear }) => {
						const sets = run(place(text, clear)) ?? []
						const empty = stats(place(null, clear), trials.sets[0].weaponSet)
						return { sets, verified: sets[0].stats.Life !== empty.Life, unsupported: [] }
					})
				}
			})
		}
		this.onmessage({ data: { results } })
	}
}

function Character() {
	const { build, baseline, setCharacters } = useBuild()
	const set = build?.itemSets.find(item => item.id === build.active.items)
	return (
		<>
			<button
				type="button"
				onClick={() =>
					setCharacters(build?.level === 86 ? [] : [{ name: 'Test', class: 'Duelist', level: 86 }])
				}
			>
				{build?.level === 86 ? 'Stop sync' : 'Level up'}
			</button>
			<output>
				Active {set?.weaponSet} · {set?.items.find(item => item.slot === 'Weapon 1 Swap')?.name} · Baseline{' '}
				{baseline?.level}
			</output>
		</>
	)
}

let root: Root
async function openTab(tab: string, text = spear) {
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
	vi.stubGlobal('Worker', Calculator)
	root = createRoot(document.body.appendChild(document.createElement('div')))
	const state = tab === 'loot' ? { text, slot: 'Weapon 1 Swap' } : undefined
	await act(async () =>
		root.render(
			<MemoryRouter initialEntries={[{ pathname: '/mapping', search: `?tab=${tab}`, state }]}>
				<BuildProvider>
					<Character />
					<Mapping />
				</BuildProvider>
			</MemoryRouter>
		)
	)
}
afterEach(async () => {
	await act(async () => root.unmount())
	document.body.replaceChildren()
	vi.unstubAllGlobals()
})

// happy-dom has no Popover API, which the dropdown list opens with.
HTMLElement.prototype.showPopover = () => undefined
HTMLElement.prototype.hidePopover = () => undefined

async function choose(label: string, option: string) {
	const trigger = [...document.querySelectorAll<HTMLElement>('[role="combobox"]')].find(
		el => document.getElementById(el.getAttribute('aria-labelledby') ?? '')?.textContent === label
	)
	if (!trigger) throw new Error(`Cannot find ${label}`)
	await act(async () => trigger.click())
	const item = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(el =>
		el.textContent.startsWith(option)
	)
	if (!item) throw new Error(`Cannot choose ${option}`)
	await act(async () => item.click())
}

async function click(label: string) {
	const target = [...document.querySelectorAll<HTMLElement>('button, a')].find(el => el.textContent.trim() === label)
	if (!target || target.matches(':disabled')) throw new Error(`Cannot click ${label}`)
	await act(async () => target.click())
}

test('Check defences and replacement rolls follow the trial set, then Undo keeps the synced level', async () => {
	await openTab('loot')
	await click('Equip in draft')
	await click('Check defences')
	expect(document.querySelector('output')?.textContent).toContain('Active 3 · New Spear')
	expect(document.body.textContent).toContain('Strike · Set 2')
	expect(document.body.textContent).toContain('Chaos Inoculation allocated')
	await choose('Plan a replacement', 'Body Armour')
	const fire = [...document.querySelectorAll('label')].find(label => label.textContent.trim() === 'Fire %')
	expect(fire?.querySelector('input')?.value).toBe('45')
	await click('Level up')
	expect(document.body.textContent).toContain('Lv 86')
	await click('Stop sync')
	expect(document.body.textContent).toContain('Strike · Set 2')
	await click('Undo')
	expect(document.body.textContent).toContain('Lv 86')
	expect(document.body.textContent).toContain('Strike · Set 3')
	expect(document.querySelector('output')?.textContent).toContain('Active 3 · Hardwood Spear · Baseline 85')
})

test('several pasted items are ranked for one slot, and a row opens to Equip', async () => {
	const odd = spear.replace('New Spear', 'Odd Spear').replace('+40 to maximum Life', 'Strange power')
	const ring = 'Item Class: Rings\nRarity: Rare\nNew Loop\nIron Ring\n--------\n+10 to maximum Life'
	await openTab('loot', [odd, ring, spear].join('\n'))
	const rows = [...document.querySelectorAll('ol > li')].map(row => row.textContent)
	expect(rows).toEqual([
		expect.stringMatching(/^1\.New Spear.*Upgrade.*Life \+40/),
		expect.stringMatching(/^2\.Odd Spear.*No verdict/),
		expect.stringMatching(/^3\.New Loop.*does not fit/)
	])
	await click('New Spear')
	await click('Equip in draft')
	expect(document.querySelector('output')?.textContent).toContain('New Spear')
})

test('a path applied during ranking can be ranked again immediately after Undo', async () => {
	await openTab('passives')
	await click('Rank with PoB')
	await click('Add to draft')
	await click('Undo')
	expect(document.body.textContent).toContain('Rank again')
	await click('Rank again')
})

test('a level-up between Mapping tabs preserves Undo for the applied path', async () => {
	await openTab('passives')
	await click('Add to draft')
	await click('Map runs')
	await click('Level up')
	await click('Undo')
	await click('Next passives')
	expect(document.body.textContent).toContain('Add to draft')
})
