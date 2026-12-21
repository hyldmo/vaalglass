// @vitest-environment happy-dom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import xml from '../../engine/fixtures/three-sets.xml?raw'
import type { Request } from '../../src/combat/pob.worker'
import Plan from '../../src/plan/Plan'
import type { NormalizedBuild } from '../src/build'
import { load, normalize } from '../src/build/model'
import type { Job } from '../src/engine'
import type { PlanDocument } from '../src/plan'

const api = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }))
const active = vi.hoisted(() => ({
	build: null as NormalizedBuild | null,
	setBuild: vi.fn<(build: NormalizedBuild) => void>()
}))
vi.mock('../../src/lib/build', () => ({ useBuild: () => active }))
vi.mock('../../src/lib/trpc', () => ({
	trpc: {
		useUtils: () => ({}),
		account: {
			session: { useQuery: () => ({ isPending: false, data: { user: { id: 'player', name: 'Player' } } }) }
		},
		companion: {
			prices: {
				useQuery: () => ({
					data: {
						source: 'poe.ninja',
						league: 'Standard',
						observed_at: '2026-12-21T10:00:00Z',
						prices: [{ name: 'Divine Orb', value: 300 }]
					}
				})
			}
		}
	},
	trpcClient: {
		plans: { get: { query: api.get }, save: { mutate: api.save } },
		savedBuilds: { list: { query: async () => [] } }
	}
}))

const plan: PlanDocument = {
	name: 'Crit budget',
	league: 'Standard',
	currency: 'exalted',
	budget: 100,
	slots: [
		{
			slot: 'Helmet',
			goal: 'Life and resistances',
			expected_price: 20,
			search: { max_price: 25, stats: { 'explicit.stat_3299347043': { min: 80, label: 'Maximum Life' } } },
			trade_url: 'https://www.pathofexile.com/trade2/search/poe2/Standard/abc',
			bought: false
		},
		{ slot: 'Ring 1', goal: 'Critical hit chance', expected_price: 30, search: {}, bought: true, spent: 25 }
	]
}

// The active build wears a ring in Ring 1 and uses weapon set III.
const build = normalize(load(xml), xml)
const version = { upstream: 'abc', game: '0.4', revision: 'test', fixes: [] }
let respond: (jobs: Job[]) => object[]
// A fake browser calculator: each test answers the jobs of the check it starts.
class Calculator {
	onmessage!: (message: object) => void
	terminate = () => undefined
	postMessage({ jobs }: Request) {
		this.onmessage({ data: { results: respond(jobs) } })
	}
}
const result = (job: Job, stats: Record<string, number>, extra = {}) => ({
	weaponSet: job.weaponSet,
	skill: 'Strike',
	stats,
	version,
	assumptions: [],
	unsupported: [],
	...extra
})

let root: Root
beforeEach(async () => {
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
	vi.stubGlobal('Worker', Calculator)
	active.build = build
})
async function open(document_ = plan) {
	api.get.mockResolvedValue({ id: 'plan-1', version: '1700', plan: document_ })
	root = createRoot(document.body.appendChild(document.createElement('div')))
	const router = createMemoryRouter([{ path: '/plan', element: <Plan /> }], {
		initialEntries: ['/plan?id=plan-1']
	})
	await act(async () =>
		root.render(
			<QueryClientProvider client={new QueryClient()}>
				<RouterProvider router={router} />
			</QueryClientProvider>
		)
	)
	await settle()
}
afterEach(async () => {
	await act(async () => root.unmount())
	document.body.replaceChildren()
	vi.unstubAllGlobals()
	vi.resetAllMocks()
})

const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 0)))
const text = () => document.body.textContent
const row = (slot: string) =>
	[...document.querySelectorAll('li')].find(item => item.querySelector('h3')?.textContent === slot) as HTMLElement

async function click(label: string) {
	const target = [...document.querySelectorAll<HTMLElement>('button')].find(el => el.textContent.trim() === label)
	if (!target || target.matches(':disabled')) throw new Error(`Cannot click ${label}`)
	await act(async () => target.click())
	await settle()
}

async function buy(slot: string, spent: string) {
	await act(async () => row(slot).querySelector<HTMLElement>('[role="checkbox"]')?.click())
	await setSpent(slot, spent)
}

async function setSpent(slot: string, spent: string) {
	const field = [...row(slot).querySelectorAll('label')].find(label => label.textContent.startsWith('Spent'))
	const input = field?.querySelector('input') as HTMLInputElement
	await act(async () => {
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, spent)
		input.dispatchEvent(new Event('input', { bubbles: true }))
	})
}

test('a saved plan shows its slots and totals, and Save sends the bought slot with the version', async () => {
	await open()
	expect(row('Helmet').textContent).toContain('pay at most 25 ex · Maximum Life at least 80')
	expect(row('Helmet').querySelector('a')?.href).toBe(plan.slots[0].trade_url)
	expect(text()).toContain('Spent25 ex')
	expect(text()).toContain('Open slots, expected20 ex')
	expect(text()).toContain('Budget left75 ex')
	expect(text()).toContain('1 Divine Orb = 300 ex')

	await buy('Helmet', '18')
	expect(text()).toContain('Unsaved changes')
	expect(text()).toContain('Budget left57 ex')

	api.save.mockResolvedValue({ id: 'plan-1', version: '1800' })
	await click('Save')
	expect(api.save).toHaveBeenCalledWith({
		id: 'plan-1',
		version: '1700',
		plan: { ...plan, slots: [{ ...plan.slots[0], bought: true, spent: 18 }, plan.slots[1]] }
	})
	expect(text()).not.toContain('Unsaved changes')
})

test('a save after an edit elsewhere offers the new version', async () => {
	await open()
	await buy('Helmet', '18')
	api.save.mockRejectedValue(Object.assign(new Error('Conflict'), { data: { code: 'CONFLICT' } }))
	await click('Save')
	expect(document.querySelector('[role="alert"]')?.textContent).toContain('This plan changed somewhere else')

	const edited = { ...plan, slots: [{ ...plan.slots[0], bought: true, spent: 22 }, plan.slots[1]] }
	api.get.mockResolvedValue({ id: 'plan-1', version: '1900', plan: edited })
	await click('Load the new version')
	expect(text()).toContain('Spent47 ex')
	expect(text()).not.toContain('Unsaved changes')

	api.save.mockResolvedValue({ id: 'plan-1', version: '2000' })
	await setSpent('Ring 1', '26')
	await click('Save')
	expect(api.save).toHaveBeenLastCalledWith(expect.objectContaining({ version: '1900' }))
})

async function clickIn(scope: HTMLElement, label: string) {
	const target = [...scope.querySelectorAll<HTMLElement>('button')].find(el => el.textContent.trim() === label)
	if (!target || target.matches(':disabled')) throw new Error(`Cannot click ${label}`)
	await act(async () => target.click())
	await settle()
}

const ring =
	'Item Class: Rings\nRarity: Rare\nGlyph Loop\nRuby Ring\n--------\nItem Level: 71\n--------\n+40 to maximum Life'
const shopping: PlanDocument = {
	...plan,
	slots: [
		{
			slot: 'Ring 1',
			goal: 'Life and Dexterity',
			search: { max_price: 30, stats: { 'explicit.stat_3299347043': { min: 80 } } },
			bought: false,
			bought_item: ring
		},
		{ slot: 'Amulet', goal: 'Astramentis', target: 'Astramentis', search: {}, bought: false }
	]
}

test('Refresh search builds a new search from the active build and keeps what it needs', async () => {
	respond = jobs =>
		jobs.map(job => {
			const worn = normalize(load(job.xml), job.xml).items.some(item => item.slot === 'Ring 1')
			// Without the ring, set II lacks Dexterity and set I loses capped fire resistance.
			const stats = {
				Str: 50,
				ReqStr: 40,
				Dex: !worn && job.weaponSet === 2 ? 75 : 100,
				ReqDex: 100,
				Int: 30,
				ReqInt: 0,
				FireResist: !worn && job.weaponSet === 1 ? 60 : 75,
				ColdResist: 75,
				LightningResist: 75
			}
			const trade = {
				category: 'accessory.ring',
				minimum: 10,
				weights: [{ id: 'explicit.stat_3325883026', weight: 2 }],
				stats: [{ id: 'explicit.stat_3299347043', label: '+# to maximum Life', type: 'explicit' }]
			}
			return result(job, stats, job.trade ? { trade } : {})
		})
	await open(shopping)
	expect(row('Amulet').textContent).not.toContain('Refresh search')

	await clickIn(row('Ring 1'), 'Refresh search')
	expect(row('Ring 1').textContent).toContain('Needs 25 Dexterity to keep the requirement on weapon set II')
	expect(row('Ring 1').textContent).toContain('Needs 15% Fire Resistance to keep it capped on weapon set I')
	expect(row('Ring 1').textContent).toContain('+# to maximum Life at least 80')
	const link = row('Ring 1').querySelector('a')?.href ?? ''
	expect(decodeURIComponent(link)).toContain('pseudo.pseudo_total_dexterity')
	expect(text()).toContain('Unsaved changes')

	api.save.mockResolvedValue({ id: 'plan-1', version: '1800' })
	await click('Save')
	const [saved] = api.save.mock.calls[0][0].plan.slots
	expect(saved.trade_url).toBe(link)
	expect(saved.search.stats['explicit.stat_3299347043']).toEqual({ min: 80, label: '+# to maximum Life' })
	expect(saved.search.derived).toContainEqual({
		constraint: 'minimum_bonuses.dexterity',
		value: 25,
		weapon_set: 2,
		reason: expect.any(String)
	})
})

test('a bought item is compared with the active build and can be equipped', async () => {
	respond = jobs =>
		jobs.map(job => {
			const before = { Life: 1000, Dex: 120, ReqDex: 100 }
			const after = { Life: 1040, Dex: 90, ReqDex: 110 }
			const sets = job.trials?.sets ?? []
			return result(job, before, {
				trials: {
					baseline: sets.map(set => ({ ...set, skill: 'Strike', stats: before })),
					items: [
						{
							sets: sets.map(set => ({ ...set, skill: 'Strike', stats: after })),
							verified: true,
							unsupported: []
						}
					]
				}
			})
		})
	await open(shopping)
	await clickIn(row('Ring 1'), 'Edit')
	await clickIn(row('Ring 1'), 'Compare with active build')
	expect(row('Ring 1').textContent).toContain('Cannot equip as is')
	expect(row('Ring 1').textContent).toMatch(/Needs 20 more Dex/)

	await clickIn(row('Ring 1'), 'Equip in build')
	const [[equipped]] = active.setBuild.mock.calls
	expect(equipped.items.find(item => item.slot === 'Ring 1')?.name).toBe('Glyph Loop')
	expect(row('Ring 1').querySelector('[role="checkbox"]')?.getAttribute('aria-checked')).toBe('true')
	expect(text()).toContain('Equipped Glyph Loop and ticked Ring 1 as bought.')
})

test('Requirements explains each weapon set and applies the suggested node changes', async () => {
	const node = build.nodes[0]
	respond = jobs =>
		jobs.map(job =>
			result(
				job,
				{},
				{
					sources: {
						sets: [
							{
								weaponSet: 3,
								skill: 'Strike',
								attributes: [
									{
										attribute: 'Dex',
										have: 98,
										required: 110,
										multiplier: 1,
										sources: [
											{ source: 'Base', kind: 'base', value: 15 },
											{
												source: `Tree:${node}`,
												kind: 'travel',
												node,
												name: 'Ranger travel',
												value: 10
											}
										],
										requirements: [
											{
												kind: 'Item',
												base: 92,
												multiplier: 1.2,
												value: 110,
												binding: true,
												name: 'Glyph Bow',
												slot: 'Weapon 1 Set 3'
											}
										]
									}
								],
								resistances: [
									{ resistance: 'Cold', value: 60, missing: 15, sources: [] },
									{ resistance: 'Fire', value: 75, missing: 0, sources: [] }
								]
							}
						],
						suggestion: {
							changes: [{ node, from: 'Strength', to: 'Dexterity' }],
							sets: [{ weaponSet: 3, before: { Dex: 98, Life: 900 }, after: { Dex: 108, Life: 890 } }]
						}
					}
				}
			)
		)
	await open(shopping)
	await click('Check requirements')
	expect(text()).toContain('98 of 110 required, lacks 12')
	expect(text()).toMatch(/Set by Glyph Bow in Main hand · set III: 92 × 1[.,]2 = 110/)
	expect(text()).toContain('60%, lacks 15%')
	expect(text()).toContain('Ranger travel: Strength to Dexterity')
	expect(text()).toContain('Dexterity 98 → 108 · Life 900 → 890')

	await click('Apply to active build')
	const [[changed]] = active.setBuild.mock.calls
	expect(changed.treeSets.find(tree => tree.id === changed.active.tree)?.overrides.dexterity).toContain(node)
})

test('a calculator release without these checks shows a notice, not an error', async () => {
	respond = jobs => jobs.map(job => result(job, {}))
	await open(shopping)
	await click('Check requirements')
	expect(text()).toContain('Requirements needs the next calculator release')
	expect(document.querySelector('[role="alert"]')).toBeNull()
})

test('a move to another page with unsaved changes asks first, and No keeps the edits', async () => {
	await open()
	await buy('Helmet', '18')
	const confirm = vi.fn(() => false)
	vi.stubGlobal('confirm', confirm)
	const link = [...document.querySelectorAll<HTMLElement>('a')].find(a => a.textContent.trim() === 'All plans')
	await act(async () => link?.click())
	await settle()
	expect(confirm).toHaveBeenCalledOnce()
	expect(text()).toContain('Unsaved changes')
	expect(text()).toContain('Budget left57 ex')
})
