// @vitest-environment happy-dom

import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import xml from '../../engine/fixtures/control.xml?raw'
import { Conditions } from '../../src/build/Conditions'
import { editBuild } from '../src/build/model'

test('shows the options PoB reports for the build, keeps saved values and saves a change', async () => {
	const build = editBuild(xml, [{ op: 'config', set: '1', name: 'conditionStunnedRecently', value: true }])
	const apply = vi.fn()
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
	const root = document.createElement('div')
	document.body.append(root)
	await act(async () =>
		createRoot(root).render(
			<Conditions
				build={build}
				apply={apply}
				options={{ multiplierLeviathanScale: 10, conditionStunnedRecently: false }}
			/>
		)
	)
	const row = (label: string) => [...root.querySelectorAll('label')].find(entry => entry.textContent === label)

	expect(row('Stunned recently')?.querySelector('[data-checked]')).not.toBeNull()
	const scales = row('Leviathan scale')?.querySelector('input')
	expect(scales?.value).toBe('10')

	await act(async () => {
		scales?.focus()
		if (scales) scales.value = '4'
		scales?.blur()
	})
	expect(apply).toHaveBeenCalledWith({ op: 'config', set: '1', name: 'multiplierLeviathanScale', value: 4 })
})
