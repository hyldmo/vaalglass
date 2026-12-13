import { useMutation } from '@tanstack/react-query'
import { ArrowDown, ArrowLeftRight, ArrowUp, Check, Copy, Download, Pin, Upload, X } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Link } from 'react-router'
import type { BuildEdit, ConfigValue, NormalizedBuild, SkillGroup } from '../../workers/src/build'
import { buildEdit, buildFilename, editBuild, exportText } from '../../workers/src/build/model'
import { exportNative } from '../../workers/src/build/native'
import { SLOTS } from '../../workers/src/build/slots'
import { describeBuild, summarizeBuildChanges } from '../combat/shared'
import { useBuild } from '../lib/build'
import { download } from '../lib/download'
import { FolderFiles } from '../lib/FolderFiles'
import { trpc, trpcClient } from '../lib/trpc'
import { Findings, Snapshot } from '../rules/shared'
import './build.css'
import { BuildImport, importBuild } from './Import'
import { Library } from './Library'

export function meta() {
	return [
		{ title: 'Vaalglass · Build editor' },
		{ name: 'description', content: 'Import, edit and export Path of Building 2 builds.' }
	]
}

type Kind = 'tree' | 'skills' | 'items' | 'config'
type GroupInput = Extract<BuildEdit, { op: 'group' }>['group'] & {}
const SET_LABELS: Record<Kind, string> = {
	tree: 'Tree set',
	skills: 'Skill set',
	items: 'Item set',
	config: 'Config set'
}

const splitIds = (text: string) => text.match(/\d+/g) ?? []

export default function Build() {
	const { revision, build, setBuild, baseline, setBaseline, dirty, markSaved } = useBuild()
	const [fileName, setFileName] = useState('')
	const [showImport, setShowImport] = useState(false)
	const [copiedCode, setCopiedCode] = useState(false)

	const edit = useMutation({
		networkMode: 'always',
		gcTime: 0,
		mutationFn: async ({ xml, edits }: { xml: string; edits: BuildEdit[] }) =>
			editBuild(
				xml,
				edits.map(entry => buildEdit.parse(entry))
			)
	})
	const exportBuild = useMutation({
		networkMode: 'always',
		gcTime: 0,
		mutationFn: async ({
			build,
			format,
			revision
		}: {
			build: NormalizedBuild
			format: 'xml' | 'code' | 'native'
			revision?: string
		}) =>
			format === 'native'
				? exportNative(build, {}, await trpcClient.build.ids.query({ revision }).catch(() => null))
				: exportText(build.xml, format)
	})

	const baselineDiff = build && baseline && build.xml !== baseline.xml ? summarizeBuildChanges(baseline, build) : []

	function onImportActive(imported: NormalizedBuild, filename = '') {
		setBuild(imported)
		setFileName(filename)
		openFile.reset()
		edit.reset()
		exportBuild.reset()
		setShowImport(false)
	}

	const openFile = useMutation({
		networkMode: 'always',
		gcTime: 0,
		mutationFn: async (file: File) => importBuild(await file.text(), revision)
	})

	function openLocal(file: File) {
		if (dirty && !window.confirm(`Replace your unexported edits with ${file.name}?`)) return
		openFile.mutate(file, {
			onSuccess: parsed => onImportActive(parsed, file.name.replace(/\.(xml|build)$/i, ''))
		})
	}

	async function plannerContent(current: NormalizedBuild) {
		const result = await exportBuild.mutateAsync({ build: current, format: 'native', revision })
		if (
			result.omissions.length &&
			!window.confirm(`Save .build with these omissions?\n\n${result.omissions.join('\n')}`)
		)
			throw new DOMException('Save cancelled.', 'AbortError')
		return result.content
	}

	function onImportBaseline(imported: NormalizedBuild) {
		setBaseline(imported)
		setShowImport(false)
	}

	const apply = (...edits: BuildEdit[]) =>
		build &&
		edit.mutate(
			{ xml: build.xml, edits },
			{
				onSuccess: next => {
					setBuild(next, true)
					exportBuild.reset()
				}
			}
		)

	function exportAs(format: 'code' | 'xml' | 'native') {
		if (!build) return
		setCopiedCode(false)
		exportBuild.mutate(
			{ build, format, revision },
			{
				onSuccess: result => {
					if (format !== 'native') markSaved(build.xml)
					if (format !== 'code') download(result.content, result.filename)
				}
			}
		)
	}

	const error = openFile.error ?? edit.error ?? exportBuild.error
	const stem = build && (fileName.trim().replace(/\.(xml|build)$/i, '') || buildFilename(build))

	return (
		<main className="page">
			<h1>Build editor</h1>
			<Library onOpen={onImportActive} onSaved={markSaved} />

			{typeof window !== 'undefined' && 'showDirectoryPicker' in window && (
				<fieldset className="panel" disabled={openFile.isPending || edit.isPending || exportBuild.isPending}>
					<div className="table-head">
						<h2>Local files</h2>
						{build && (
							<label className="actions">
								Save as
								<input
									value={fileName}
									placeholder={buildFilename(build)}
									onChange={event => setFileName(event.target.value)}
								/>
							</label>
						)}
					</div>
					<FolderFiles
						kind="native"
						onOpen={openLocal}
						save={build ? { filename: `${stem}.build`, content: () => plannerContent(build) } : undefined}
					/>
					<FolderFiles
						kind="xml"
						onOpen={openLocal}
						save={
							build
								? {
										filename: `${stem}.xml`,
										content: async () => build.xml,
										onSaved: () => markSaved(build.xml)
									}
								: undefined
						}
					/>
				</fieldset>
			)}

			{(!build || showImport) && (
				<fieldset className="panel" disabled={openFile.isPending} aria-labelledby="import-heading">
					<h2 id="import-heading">{build ? 'Import build' : 'Import'}</h2>
					<BuildImport
						primaryLabel={build ? 'Replace active' : 'Import build'}
						secondaryAction={{ label: 'Set as baseline', onImport: onImportBaseline }}
						onImport={onImportActive}
						onCancel={build ? () => setShowImport(false) : undefined}
					/>
				</fieldset>
			)}

			{error && (
				<p role="alert" className="error">
					{error.message}
				</p>
			)}

			{baseline && !build && (
				<section className="panel">
					<div className="table-head">
						<h2>Baseline</h2>
						<div className="actions">
							<Link to="/compare" className="outline-button">
								<ArrowLeftRight size={15} aria-hidden="true" /> Compare
							</Link>
							<button type="button" className="quiet-button" onClick={() => setBaseline(null)}>
								<X size={15} aria-hidden="true" /> Clear
							</button>
						</div>
					</div>
					<p>{describeBuild(baseline)}</p>
				</section>
			)}

			{build && (
				<fieldset disabled={edit.isPending || openFile.isPending} className="build-editor">
					<Overview
						build={build}
						baseline={baseline}
						baselineDiff={baselineDiff}
						dirty={dirty}
						apply={apply}
						onPinBaseline={() => setBaseline(build)}
						onClearBaseline={() => setBaseline(null)}
						onToggleImport={() => setShowImport(open => !open)}
					/>
					<BuildChecks xml={build.xml} revision={revision} />
					<TreeEditor build={build} apply={apply} />
					<SkillsEditor build={build} apply={apply} />
					<ItemsEditor build={build} apply={apply} />
					<ConfigEditor build={build} apply={apply} />
					<section className="panel">
						<h2>Export</h2>
						<div className="actions">
							<button type="button" className="primary-button" onClick={() => exportAs('code')}>
								Share code
							</button>
							<button type="button" className="outline-button" onClick={() => exportAs('xml')}>
								<Download size={15} aria-hidden="true" /> PoB XML
							</button>
							<button type="button" className="outline-button" onClick={() => exportAs('native')}>
								<Download size={15} aria-hidden="true" /> Build Planner (.build)
							</button>
						</div>
						{exportBuild.data?.format === 'code' && (
							<>
								<textarea readOnly rows={3} value={exportBuild.data.content} aria-label="Share code" />
								<div className="actions">
									<button
										type="button"
										className="outline-button"
										onClick={async () => {
											await navigator.clipboard.writeText(exportBuild.data?.content ?? '')
											setCopiedCode(true)
										}}
									>
										{copiedCode ? (
											<>
												<Check size={15} aria-hidden="true" /> Copied
											</>
										) : (
											<>
												<Copy size={15} aria-hidden="true" /> Copy share code
											</>
										)}
									</button>
								</div>
							</>
						)}
						{exportBuild.data?.format === 'native' && exportBuild.data.omissions.length > 0 && (
							<div>
								<h3>Omitted from .build</h3>
								<ul className="muted list-disc pl-5 text-sm">
									{exportBuild.data.omissions.map(omission => (
										<li key={omission}>{omission}</li>
									))}
								</ul>
							</div>
						)}
					</section>
				</fieldset>
			)}
		</main>
	)
}

type EditorProps = { build: NormalizedBuild; apply: (...edits: BuildEdit[]) => void }

function SetBar({ kind, build, apply }: EditorProps & { kind: Kind }) {
	const sets = { tree: build.treeSets, skills: build.skillSets, items: build.itemSets, config: build.configSets }[
		kind
	]
	const id = build.active[kind]
	const [title, setTitle] = useState('')
	if (!sets.length) return null
	return (
		<div className="actions">
			<label>
				{SET_LABELS[kind]}
				<select value={id} onChange={event => apply({ op: 'activate', kind, id: event.target.value })}>
					{sets.map(set => (
						<option key={set.id} value={set.id}>
							{set.title || `Set ${set.id}`}
						</option>
					))}
				</select>
			</label>
			<label>
				Set name
				<input
					value={title}
					placeholder="Rename or copy as…"
					onChange={event => setTitle(event.target.value)}
					maxLength={100}
				/>
			</label>
			<button
				type="button"
				className="outline-button"
				disabled={!title.trim()}
				onClick={() => {
					apply({ op: 'renameSet', kind, id, title })
					setTitle('')
				}}
			>
				Rename
			</button>
			<button
				type="button"
				className="outline-button"
				onClick={() => {
					apply({ op: 'copySet', kind, id, title: title.trim() || undefined })
					setTitle('')
				}}
			>
				Duplicate
			</button>
			{sets.length > 1 && (
				<button type="button" className="quiet-button" onClick={() => apply({ op: 'removeSet', kind, id })}>
					Remove
				</button>
			)}
		</div>
	)
}

function Overview({
	build,
	baseline,
	baselineDiff,
	dirty,
	apply,
	onPinBaseline,
	onClearBaseline,
	onToggleImport
}: EditorProps & {
	baseline: NormalizedBuild | null
	baselineDiff: string[]
	dirty: boolean
	onPinBaseline: () => void
	onClearBaseline: () => void
	onToggleImport: () => void
}) {
	const stats = Object.entries(build.stats)
	return (
		<section className="panel">
			<div className="table-head">
				<div>
					<h2>{describeBuild(build)}</h2>
					<p className="meta-strip">
						Tree {build.treeVersion || '—'} · {build.nodes.length}{' '}
						{build.nodes.length === 1 ? 'passive' : 'passives'} · {build.items.length}{' '}
						{build.items.length === 1 ? 'item' : 'items'}
						{dirty && ' · Unexported edits'}
					</p>
				</div>
				<div className="actions">
					<button type="button" className="outline-button" onClick={onPinBaseline}>
						<Pin size={15} aria-hidden="true" /> {baseline ? 'Update baseline' : 'Pin baseline'}
					</button>
					<button type="button" className="quiet-button" onClick={onToggleImport}>
						<Upload size={15} aria-hidden="true" /> Import
					</button>
				</div>
			</div>

			{baseline && (
				<div className="baseline-bar">
					<span className="muted">
						Baseline: <strong className="text-[var(--ink)]">{describeBuild(baseline)}</strong>
					</span>
					<div className="chip-row">
						{baselineDiff.map(tag => (
							<span key={tag} className="badge badge-gold">
								{tag}
							</span>
						))}
						<Link to="/compare" className="outline-button">
							<ArrowLeftRight size={15} aria-hidden="true" /> Compare
						</Link>
						<button
							type="button"
							className="quiet-button"
							aria-label="Clear baseline"
							onClick={onClearBaseline}
						>
							<X size={15} aria-hidden="true" />
						</button>
					</div>
				</div>
			)}

			<form
				className="actions"
				key={build.level}
				onSubmit={event => {
					event.preventDefault()
					apply({ op: 'level', level: Number(new FormData(event.currentTarget).get('level')) })
				}}
			>
				<label>
					Level
					<input name="level" type="number" min={1} max={100} defaultValue={build.level} required />
				</label>
				<button type="submit" className="self-end outline-button">
					Update level
				</button>
			</form>

			{build.warnings.map(warning => (
				<p key={warning} className="error">
					{warning}
				</p>
			))}

			{stats.length > 0 && (
				<details>
					<summary>Imported PoB stats ({stats.length})</summary>
					<div className="mt-3 grid gap-3">
						<div className="actions">
							<Link to="/combat">Recalculate live in Combat →</Link>
						</div>
						<table className="data-table">
							<tbody>
								{stats.map(([stat, value]) => (
									<tr key={stat}>
										<th scope="row">{stat}</th>
										<td className="num">{value.toLocaleString()}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</details>
			)}
		</section>
	)
}

function TreeEditor({ build, apply }: EditorProps) {
	const tree = build.treeSets.find(set => set.id === build.active.tree)
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		if (!tree) return
		const form = new FormData(event.currentTarget)
		apply({
			op: 'nodes',
			id: tree.id,
			nodes: splitIds(String(form.get('nodes'))),
			weaponSets: {
				1: splitIds(String(form.get('set1'))),
				2: splitIds(String(form.get('set2'))),
				3: splitIds(String(form.get('set3')))
			}
		})
	}
	return (
		<section className="panel">
			<div className="table-head">
				<h2>Passive tree</h2>
				<Link to="/tree">Open map →</Link>
			</div>
			<SetBar kind="tree" build={build} apply={apply} />
			{tree ? (
				<form
					className="build-form"
					key={`${tree.id}-${tree.nodes.join()}-${JSON.stringify(tree.weaponSets)}`}
					onSubmit={submit}
				>
					<label>
						Allocated node IDs
						<textarea name="nodes" rows={3} defaultValue={tree.nodes.join(', ')} />
					</label>
					<div className="grid">
						{(['1', '2', '3'] as const).map(set => (
							<label key={set}>
								Weapon set {set} nodes
								<input name={`set${set}`} defaultValue={(tree.weaponSets[set] ?? []).join(', ')} />
							</label>
						))}
					</div>
					{tree.jewels.length > 0 && (
						<p className="muted">
							Jewels:{' '}
							{tree.jewels.map(jewel => `${jewel.name || 'Unnamed'} (${jewel.nodeId})`).join(', ')}
						</p>
					)}
					<div className="actions">
						<button type="submit" className="outline-button">
							Save tree
						</button>
					</div>
				</form>
			) : (
				<p className="muted">No passive tree in this build.</p>
			)}
		</section>
	)
}

function SkillsEditor({ build, apply }: EditorProps) {
	const set = build.skillSets.find(entry => entry.id === build.active.skills)
	const setId = set?.id ?? '1'
	const [adding, setAdding] = useState(false)
	return (
		<section className="panel">
			<h2>Skills</h2>
			<SetBar kind="skills" build={build} apply={apply} />
			{set?.groups.map((group, index) => (
				<GroupForm
					// biome-ignore lint/suspicious/noArrayIndexKey: A group's position is its identity in the build file.
					key={`${setId}-${index}-${JSON.stringify(group)}`}
					group={group}
					main={build.mainSkill?.index === index + 1}
					onMain={() => apply({ op: 'mainSkill', index: index + 1 })}
					onSave={input => apply({ op: 'group', set: setId, index: index + 1, group: input })}
					onRemove={() => apply({ op: 'group', set: setId, index: index + 1, group: null })}
				/>
			))}
			{adding ? (
				<GroupForm
					group={{
						label: '',
						slot: '',
						source: '',
						enabled: true,
						includeInFullDPS: false,
						weaponSets: [1, 2, 3],
						gems: []
					}}
					onSave={input => {
						apply({ op: 'group', set: setId, group: input })
						setAdding(false)
					}}
					onRemove={() => setAdding(false)}
					removeLabel="Cancel"
				/>
			) : (
				<div className="actions">
					<button type="button" className="outline-button" onClick={() => setAdding(true)}>
						Add skill group
					</button>
				</div>
			)}
		</section>
	)
}

function GroupForm(props: {
	group: SkillGroup
	main?: boolean
	onMain?: () => void
	onSave: (group: GroupInput) => void
	onRemove: () => void
	removeLabel?: string
}) {
	const { group } = props
	const [draft, setDraft] = useState<GroupInput>({
		label: group.label,
		slot: group.slot,
		enabled: group.enabled,
		includeInFullDPS: group.includeInFullDPS,
		weaponSets: group.weaponSets,
		gems: group.gems.map(({ name, level, quality, enabled }) => ({ name, level, quality, enabled }))
	})
	const title = group.gems.find(gem => !gem.support)?.name || group.label || 'New skill group'
	const update = (patch: Partial<GroupInput>) => setDraft(current => ({ ...current, ...patch }))
	const updateGem = (index: number, patch: Partial<GroupInput['gems'][number]>) =>
		update({ gems: draft.gems.map((gem, position) => (position === index ? { ...gem, ...patch } : gem)) })

	function moveGem(from: number, delta: -1 | 1) {
		const to = from + delta
		if (to < 0 || to >= draft.gems.length) return
		const next = [...draft.gems]
		const [moved] = next.splice(from, 1)
		next.splice(to, 0, moved)
		update({ gems: next })
	}

	return (
		<details className="panel" open={!group.gems.length}>
			<summary>
				{title}
				{props.main ? ' · main' : ''}
				{group.enabled ? '' : ' · disabled'}
				{group.source ? ' · item skill' : ''}
				{group.gems.some(gem => gem.support)
					? ` · ${group.gems
							.filter(gem => gem.support)
							.map(gem => gem.name)
							.join(', ')}`
					: ''}
			</summary>
			<form
				className="build-form"
				onSubmit={event => {
					event.preventDefault()
					props.onSave(draft)
				}}
			>
				<div className="grid">
					<label>
						Label
						<input
							value={draft.label}
							maxLength={100}
							onChange={event => update({ label: event.target.value })}
						/>
					</label>
					<label>
						Slot
						<input
							value={draft.slot}
							list="build-slots"
							maxLength={64}
							onChange={event => update({ slot: event.target.value })}
						/>
					</label>
				</div>
				<div className="actions">
					<label className="inline">
						<input
							type="checkbox"
							checked={draft.enabled}
							onChange={event => update({ enabled: event.target.checked })}
						/>
						Enabled
					</label>
					<label className="inline">
						<input
							type="checkbox"
							checked={draft.includeInFullDPS ?? false}
							onChange={event => update({ includeInFullDPS: event.target.checked })}
						/>
						Full DPS
					</label>
					{[1, 2, 3].map(set => (
						<label className="inline" key={set}>
							<input
								type="checkbox"
								checked={draft.weaponSets.includes(set)}
								onChange={event =>
									update({
										weaponSets: event.target.checked
											? [...draft.weaponSets, set].sort()
											: draft.weaponSets.filter(entry => entry !== set)
									})
								}
							/>
							Set {set}
						</label>
					))}
				</div>
				<div className="overflow-x-auto">
					<table>
						<thead>
							<tr>
								<th>Socket</th>
								<th>Gem</th>
								<th>Lv</th>
								<th>Qual</th>
								<th>On</th>
								<th>
									<span className="sr-only">Order and remove</span>
								</th>
							</tr>
						</thead>
						<tbody>
							{draft.gems.map((gem, index) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: Gem rows have no ID and keep their position while edited.
								<tr key={index}>
									<td>
										<span className={index === 0 ? 'badge badge-gold' : 'badge'}>
											{index === 0 ? 'Active' : `Support ${index}`}
										</span>
									</td>
									<td>
										<input
											aria-label="Gem name"
											value={gem.name}
											placeholder={index === 0 ? 'Active skill' : 'Support gem'}
											required
											maxLength={100}
											onChange={event => updateGem(index, { name: event.target.value })}
										/>
									</td>
									<td>
										<input
											aria-label="Gem level"
											type="number"
											min={1}
											max={40}
											value={gem.level}
											onChange={event => updateGem(index, { level: Number(event.target.value) })}
										/>
									</td>
									<td>
										<input
											aria-label="Gem quality"
											type="number"
											min={0}
											max={40}
											value={gem.quality}
											onChange={event =>
												updateGem(index, { quality: Number(event.target.value) })
											}
										/>
									</td>
									<td>
										<input
											aria-label="Gem enabled"
											type="checkbox"
											checked={gem.enabled}
											onChange={event => updateGem(index, { enabled: event.target.checked })}
										/>
									</td>
									<td>
										<div className="actions">
											<button
												type="button"
												className="quiet-button kv-remove"
												aria-label="Move up"
												disabled={index === 0}
												onClick={() => moveGem(index, -1)}
											>
												<ArrowUp size={14} aria-hidden="true" />
											</button>
											<button
												type="button"
												className="quiet-button kv-remove"
												aria-label="Move down"
												disabled={index === draft.gems.length - 1}
												onClick={() => moveGem(index, 1)}
											>
												<ArrowDown size={14} aria-hidden="true" />
											</button>
											<button
												type="button"
												className="quiet-button kv-remove"
												aria-label="Remove gem"
												onClick={() =>
													update({
														gems: draft.gems.filter((_, position) => position !== index)
													})
												}
											>
												<X size={14} aria-hidden="true" />
											</button>
										</div>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
				<div className="actions">
					<button
						type="button"
						className="outline-button"
						disabled={draft.gems.length >= 20}
						onClick={() =>
							update({ gems: [...draft.gems, { name: '', level: 20, quality: 0, enabled: true }] })
						}
					>
						{draft.gems.length === 0 ? 'Add active skill' : 'Add support'}
					</button>
					<button type="submit" className="primary-button">
						Save group
					</button>
					{props.onMain && !props.main && (
						<button type="button" className="outline-button" onClick={props.onMain}>
							Set main skill
						</button>
					)}
					<button type="button" className="quiet-button" onClick={props.onRemove}>
						{props.removeLabel ?? 'Remove group'}
					</button>
				</div>
			</form>
		</details>
	)
}

function ItemsEditor({ build, apply }: EditorProps) {
	const set = build.itemSets.find(entry => entry.id === build.active.items)
	const setId = set?.id ?? '1'
	const used = new Set(set?.items.map(item => item.slot))
	return (
		<section className="panel">
			<h2>Equipment</h2>
			<SetBar kind="items" build={build} apply={apply} />
			{set && (
				<label>
					Active weapon set
					<select
						value={set.weaponSet}
						onChange={event =>
							apply({ op: 'weaponSet', set: setId, weaponSet: Number(event.target.value) })
						}
					>
						{[1, 2, 3].map(weaponSet => (
							<option key={weaponSet} value={weaponSet}>
								Weapon set {weaponSet}
							</option>
						))}
					</select>
				</label>
			)}
			{set?.items.map(item => (
				<details key={`${item.slot}-${item.itemId}-${item.text}`} className="panel">
					<summary>
						{item.slot} · {item.name || 'Unnamed item'}
						{item.base && item.base !== item.name ? ` · ${item.base}` : ''}
					</summary>
					<ItemForm
						slot={item.slot}
						text={item.text}
						onSave={text => apply({ op: 'item', set: setId, slot: item.slot, text })}
						onClear={() => apply({ op: 'item', set: setId, slot: item.slot, text: null })}
					/>
				</details>
			))}
			<details className="panel">
				<summary>Add item</summary>
				<ItemForm
					key={`${setId}-${set?.items.length}`}
					slots={SLOTS.filter(slot => !used.has(slot))}
					text=""
					onSave={(text, slot) => apply({ op: 'item', set: setId, slot, text })}
				/>
			</details>
			<datalist id="build-slots">
				{SLOTS.map(slot => (
					<option key={slot} value={slot} />
				))}
			</datalist>
		</section>
	)
}

function ItemForm(props: {
	slot?: string
	slots?: readonly string[]
	text: string
	onSave: (text: string, slot: string) => void
	onClear?: () => void
}) {
	return (
		<form
			className="build-form"
			onSubmit={event => {
				event.preventDefault()
				const form = new FormData(event.currentTarget)
				props.onSave(String(form.get('text')), props.slot ?? String(form.get('slot')))
			}}
		>
			{props.slots && (
				<label>
					Slot
					<select name="slot">
						{props.slots.map(slot => (
							<option key={slot}>{slot}</option>
						))}
					</select>
				</label>
			)}
			<label>
				Item text
				<textarea
					name="text"
					rows={8}
					defaultValue={props.text}
					placeholder={'Item Class: ...\nRarity: Rare\n...'}
					required
					maxLength={20_000}
					spellCheck={false}
				/>
			</label>
			<div className="actions">
				<button type="submit" className="outline-button">
					Save item
				</button>
				{props.onClear && (
					<button type="button" className="quiet-button" onClick={props.onClear}>
						Clear slot
					</button>
				)}
			</div>
		</form>
	)
}

function ConfigEditor({ build, apply }: EditorProps) {
	const set = build.configSets.find(entry => entry.id === build.active.config)
	const setId = set?.id ?? '1'
	const [type, setType] = useState<'number' | 'boolean' | 'string'>('number')
	const save = (name: string, value: ConfigValue | null) => apply({ op: 'config', set: setId, name, value })
	return (
		<section className="panel">
			<h2>Configuration</h2>
			<SetBar kind="config" build={build} apply={apply} />
			{set && Object.keys(set.inputs).length > 0 && (
				<table className="data-table">
					<tbody>
						{Object.entries(set.inputs).map(([name, value]) => (
							<tr key={`${name}-${String(value)}`}>
								<th scope="row">{name}</th>
								<td>
									{typeof value === 'boolean' ? (
										<input
											type="checkbox"
											aria-label={name}
											checked={value}
											onChange={event => save(name, event.target.checked)}
										/>
									) : (
										<input
											aria-label={name}
											type={typeof value === 'number' ? 'number' : 'text'}
											defaultValue={value}
											onBlur={event => {
												const next =
													typeof value === 'number'
														? Number(event.target.value)
														: event.target.value
												if (next !== value) save(name, next)
											}}
										/>
									)}
								</td>
								<td>
									<button
										type="button"
										className="quiet-button kv-remove"
										aria-label={`Remove ${name}`}
										onClick={() => save(name, null)}
									>
										<X size={14} aria-hidden="true" />
									</button>
								</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
			<form
				className="actions"
				key={`${setId}-${Object.keys(set?.inputs ?? {}).length}`}
				onSubmit={event => {
					event.preventDefault()
					const form = new FormData(event.currentTarget)
					const raw = String(form.get('value'))
					save(
						String(form.get('name')).trim(),
						type === 'boolean' ? raw === 'true' : type === 'number' ? Number(raw) : raw
					)
				}}
			>
				<label>
					Option
					<input name="name" required pattern="[A-Za-z][A-Za-z0-9_]{0,63}" placeholder="enemyLevel" />
				</label>
				<label>
					Type
					<select
						name="type"
						value={type}
						onChange={event => setType(event.target.value as 'number' | 'boolean' | 'string')}
					>
						<option value="number">Number</option>
						<option value="boolean">Boolean</option>
						<option value="string">Text</option>
					</select>
				</label>
				{type === 'boolean' ? (
					<label>
						Value
						<select name="value" defaultValue="true">
							<option value="true">True</option>
							<option value="false">False</option>
						</select>
					</label>
				) : (
					<label>
						Value
						<input
							name="value"
							type={type === 'number' ? 'number' : 'text'}
							step={type === 'number' ? 'any' : undefined}
							required
							placeholder={type === 'number' ? '83' : 'Pinnacle'}
						/>
					</label>
				)}
				<button type="submit" className="self-end outline-button">
					Add
				</button>
			</form>
		</section>
	)
}

function BuildChecks({ xml, revision }: { xml: string; revision?: string }) {
	const check = trpc.rules.build.useMutation()
	return (
		<section className="panel">
			<div className="table-head">
				<h2>Validation</h2>
				<div className="actions">
					<button
						type="button"
						className="outline-button"
						disabled={check.isPending}
						onClick={() => check.mutate({ build: xml, revision })}
					>
						{check.isPending ? 'Checking…' : 'Run server checks'}
					</button>
					<Link to="/combat">Recalculate →</Link>
				</div>
			</div>
			{check.error && (
				<p role="alert" className="error">
					{check.error.message}
				</p>
			)}
			{check.data && check.variables?.build === xml && check.variables.revision === revision && (
				<>
					<Snapshot snapshot={check.data.snapshot} />
					<Findings {...check.data} />
				</>
			)}
		</section>
	)
}
