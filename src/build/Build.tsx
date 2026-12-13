import { useMutation } from '@tanstack/react-query'
import { type FormEvent, useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { BuildEdit, ConfigValue, NormalizedBuild, SkillGroup } from '../../workers/src/build'
import { buildEdit, editBuild, exportText, parseBuild } from '../../workers/src/build/model'
import { exportNative } from '../../workers/src/build/native'
import { SLOTS } from '../../workers/src/build/slots'
import { useBuild } from '../lib/build'
import { download } from '../lib/download'
import { trpc, trpcClient } from '../lib/trpc'
import { Findings, Snapshot } from '../rules/shared'
import './build.css'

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
const summary = (build: NormalizedBuild) =>
	`${build.ascendancy || build.className || 'Unknown class'} · level ${build.level}${build.mainSkill ? ` · ${build.mainSkill.name}` : ''}`

export default function Build() {
	const { revision, build, setBuild, baseline, setBaseline } = useBuild()
	const [content, setContent] = useState('')
	const [savedXml, setSavedXml] = useState(build?.xml)
	const importBuild = useMutation({
		networkMode: 'always',
		gcTime: 0,
		mutationFn: ({ content }: { content: string }) => parseBuild(content)
	})
	const edit = useMutation({
		networkMode: 'always',
		gcTime: 0,
		mutationFn: async ({ xml, edits }: { xml: string; edits: BuildEdit[] }) =>
			editBuild(
				xml,
				edits.map(edit => buildEdit.parse(edit))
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
	const dirty = Boolean(build && build.xml !== savedXml)

	useEffect(() => {
		if (!dirty) return
		const warn = (event: BeforeUnloadEvent) => event.preventDefault()
		addEventListener('beforeunload', warn)
		return () => removeEventListener('beforeunload', warn)
	}, [dirty])

	function load(asBaseline: boolean) {
		importBuild.mutate(
			{ content },
			{
				onSuccess: imported => {
					if (asBaseline) return setBaseline(imported)
					setBuild(imported)
					setSavedXml(imported.xml)
					exportBuild.reset()
				}
			}
		)
	}

	async function pickFile(file: File | undefined) {
		if (file) setContent(await file.text())
	}

	const apply = (...edits: BuildEdit[]) =>
		build &&
		edit.mutate(
			{ xml: build.xml, edits },
			{
				onSuccess: next => {
					setBuild(next)
					exportBuild.reset()
				}
			}
		)

	function exportAs(format: 'code' | 'xml' | 'native') {
		if (!build) return
		exportBuild.mutate(
			{ build, format, revision },
			{
				onSuccess: result => {
					setSavedXml(build.xml)
					if (format !== 'code') download(result.content, result.filename)
				}
			}
		)
	}

	const error = importBuild.error ?? edit.error ?? exportBuild.error

	return (
		<main className="page">
			<h1>Build editor</h1>
			<section className="panel">
				<h2>Import</h2>
				<label>
					Path of Building 2 share code or XML
					<textarea
						rows={4}
						value={content}
						onChange={event => setContent(event.target.value)}
						spellCheck={false}
					/>
				</label>
				<div className="actions">
					<label>
						Or choose a file
						<input
							type="file"
							accept=".xml,.txt,text/plain,text/xml"
							onChange={event => pickFile(event.target.files?.[0])}
						/>
					</label>
				</div>
				<div className="actions">
					<button
						type="button"
						disabled={!content.trim() || importBuild.isPending}
						onClick={() => load(false)}
					>
						Import build
					</button>
					<button
						type="button"
						disabled={!content.trim() || importBuild.isPending}
						onClick={() => load(true)}
					>
						Import as baseline
					</button>
				</div>
				<p className="muted">The build stays in this tab. A reload clears it, so export before you leave.</p>
			</section>

			{error && (
				<p role="alert" className="error">
					{error.message}
				</p>
			)}

			<section className="panel">
				<h2>Baseline for comparison</h2>
				<p>{baseline ? summary(baseline) : 'No baseline selected.'}</p>
				<div className="actions">
					{build && (
						<button type="button" onClick={() => setBaseline(build)}>
							Use current build as baseline
						</button>
					)}
					{baseline && (
						<button type="button" onClick={() => setBaseline(null)}>
							Clear baseline
						</button>
					)}
					{build && baseline && <Link to="/compare">Compare with baseline →</Link>}
				</div>
			</section>

			{build && (
				<fieldset disabled={edit.isPending} className="build-editor">
					<Overview build={build} dirty={dirty} apply={apply} />
					<BuildChecks xml={build.xml} revision={revision} />
					<TreeEditor build={build} apply={apply} />
					<SkillsEditor build={build} apply={apply} />
					<ItemsEditor build={build} apply={apply} />
					<ConfigEditor build={build} apply={apply} />
					<section className="panel">
						<h2>Export</h2>
						<div className="actions">
							<button type="button" onClick={() => exportAs('code')}>
								Share code
							</button>
							<button type="button" onClick={() => exportAs('xml')}>
								Download XML
							</button>
							<button type="button" onClick={() => exportAs('native')}>
								Download Build Planner file
							</button>
						</div>
						{exportBuild.data?.format === 'code' && (
							<>
								<textarea readOnly rows={3} value={exportBuild.data.content} aria-label="Share code" />
								<div className="actions">
									<button
										type="button"
										onClick={() => navigator.clipboard.writeText(exportBuild.data?.content ?? '')}
									>
										Copy share code
									</button>
								</div>
							</>
						)}
						{exportBuild.data?.format === 'native' && (
							<div>
								<h3>Not included in the Build Planner file</h3>
								<ul>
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
				New title
				<input value={title} onChange={event => setTitle(event.target.value)} maxLength={100} />
			</label>
			<button type="button" disabled={!title.trim()} onClick={() => apply({ op: 'renameSet', kind, id, title })}>
				Rename
			</button>
			<button type="button" onClick={() => apply({ op: 'copySet', kind, id, title: title.trim() || undefined })}>
				Copy as new set
			</button>
			<button type="button" disabled={sets.length < 2} onClick={() => apply({ op: 'removeSet', kind, id })}>
				Remove set
			</button>
		</div>
	)
}

function Overview({ build, dirty, apply }: EditorProps & { dirty: boolean }) {
	const stats = Object.entries(build.stats)
	return (
		<section className="panel">
			<h2>{summary(build)}</h2>
			<p className="muted">
				Tree version {build.treeVersion || 'unknown'} · {build.nodes.length} passives
				{dirty ? ' · Unsaved edits' : ''}
			</p>
			<form
				className="actions"
				key={build.level}
				onSubmit={event => {
					event.preventDefault()
					apply({ op: 'level', level: Number(new FormData(event.currentTarget).get('level')) })
				}}
			>
				<label>
					Character level
					<input name="level" type="number" min={1} max={100} defaultValue={build.level} required />
				</label>
				<button type="submit">Set level</button>
			</form>
			{build.warnings.map(warning => (
				<p key={warning} className="error">
					{warning}
				</p>
			))}
			{stats.length > 0 && (
				<details>
					<summary>Saved stats ({stats.length})</summary>
					<p className="muted">
						Path of Building saved these values in the file. They are not a fresh calculation and do not
						change when you edit.
					</p>
					<table>
						<tbody>
							{stats.map(([stat, value]) => (
								<tr key={stat}>
									<th scope="row">{stat}</th>
									<td>{value.toLocaleString()}</td>
								</tr>
							))}
						</tbody>
					</table>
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
			<h2>Passive tree</h2>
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
								Weapon set {set} node IDs
								<input name={`set${set}`} defaultValue={(tree.weaponSets[set] ?? []).join(', ')} />
							</label>
						))}
					</div>
					{tree.jewels.length > 0 && (
						<p className="muted">
							Jewels:{' '}
							{tree.jewels.map(jewel => `${jewel.name || 'Unnamed'} (node ${jewel.nodeId})`).join(', ')}
						</p>
					)}
					<div className="actions">
						<button type="submit">Save tree</button>
						<Link to="/tree">Open the passive tree tools →</Link>
					</div>
				</form>
			) : (
				<p className="muted">This build has no passive tree.</p>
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
					<button type="button" onClick={() => setAdding(true)}>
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

	return (
		<details className="panel" open={!group.gems.length}>
			<summary>
				{title}
				{props.main ? ' · main skill' : ''}
				{group.enabled ? '' : ' · disabled'}
				{group.source ? ' · from an item' : ''}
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
						Socketed in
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
						Include in full DPS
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
							Weapon set {set}
						</label>
					))}
				</div>
				<p className="muted">List the active skill first and its supports after it, in socket order.</p>
				<table>
					<thead>
						<tr>
							<th>Gem</th>
							<th>Level</th>
							<th>Quality</th>
							<th>Enabled</th>
							<th>
								<span className="sr-only">Actions</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{draft.gems.map((gem, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: Gem rows have no ID and keep their position while edited.
							<tr key={index}>
								<td>
									<input
										aria-label="Gem name"
										value={gem.name}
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
										onChange={event => updateGem(index, { quality: Number(event.target.value) })}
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
									<button
										type="button"
										onClick={() =>
											update({ gems: draft.gems.filter((_, position) => position !== index) })
										}
									>
										Remove
									</button>
								</td>
							</tr>
						))}
					</tbody>
				</table>
				<div className="actions">
					<button
						type="button"
						disabled={draft.gems.length >= 20}
						onClick={() =>
							update({ gems: [...draft.gems, { name: '', level: 20, quality: 0, enabled: true }] })
						}
					>
						Add gem
					</button>
					<button type="submit">Save group</button>
					{props.onMain && !props.main && (
						<button type="button" onClick={props.onMain}>
							Make main skill
						</button>
					)}
					<button type="button" onClick={props.onRemove}>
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
				<summary>Add an item</summary>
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
				Item text, as copied from the game or Path of Building
				<textarea
					name="text"
					rows={8}
					defaultValue={props.text}
					required
					maxLength={20_000}
					spellCheck={false}
				/>
			</label>
			<div className="actions">
				<button type="submit">Save item</button>
				{props.onClear && (
					<button type="button" onClick={props.onClear}>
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
	const save = (name: string, value: ConfigValue | null) => apply({ op: 'config', set: setId, name, value })
	return (
		<section className="panel">
			<h2>Configuration</h2>
			<SetBar kind="config" build={build} apply={apply} />
			{set && Object.keys(set.inputs).length > 0 && (
				<table>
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
									<button type="button" onClick={() => save(name, null)}>
										Remove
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
					const type = form.get('type')
					save(
						String(form.get('name')).trim(),
						type === 'boolean' ? raw === 'true' : type === 'number' ? Number(raw) : raw
					)
				}}
			>
				<label>
					Option name
					<input name="name" required pattern="[A-Za-z][A-Za-z0-9_]{0,63}" placeholder="enemyLevel" />
				</label>
				<label>
					Type
					<select name="type">
						<option value="number">Number</option>
						<option value="boolean">Yes or no</option>
						<option value="string">Text</option>
					</select>
				</label>
				<label>
					Value
					<input name="value" required placeholder="83 or true" />
				</label>
				<button type="submit">Add option</button>
			</form>
		</section>
	)
}

function BuildChecks({ xml, revision }: { xml: string; revision?: string }) {
	const check = trpc.rules.build.useMutation()
	return (
		<section className="panel">
			<h2>Build checks</h2>
			<div className="actions">
				<p className="muted">This optional check sends the build to Vaalglass for validation.</p>
				<button type="button" onClick={() => check.mutate({ build: xml, revision })}>
					Check skills, stats and passives
				</button>
				<Link to="/combat">Recalculate →</Link>
			</div>
			{check.error && <p role="alert">{check.error.message}</p>}
			{check.data && check.variables?.build === xml && check.variables.revision === revision && (
				<>
					<Snapshot snapshot={check.data.snapshot} />
					<Findings {...check.data} />
				</>
			)}
		</section>
	)
}
