import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Radio, RadioGroup } from '@ui-sdk/react/radio'
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control'
import {
	ArrowDownToLine,
	CircleAlert,
	CircleCheck,
	CodeXml,
	Download,
	FolderOpen,
	Save,
	SlidersHorizontal,
	Trash2,
	Upload
} from 'lucide-react'
import { type CSSProperties, type FormEvent, useState } from 'react'
import keywords from '../workers/src/data/poe2-keywords.json'
import starterThemes from '../workers/src/data/starter-themes.json'
import { useAccount } from './lib/account'
import { download } from './lib/download'
import { FolderFiles } from './lib/FolderFiles'
import { trpc } from './lib/trpc'
import { Navigation } from './navigation'
import { Button, buttonClass } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { cn } from './ui/cn'
import { Input } from './ui/input'
import { Panel, panelClass } from './ui/panel'
import { Select } from './ui/select'
import { Textarea } from './ui/textarea'

export function meta() {
	return [
		{ title: 'Vaalglass · PoE 2 filter studio' },
		{
			name: 'description',
			content: 'Build, theme, and validate a Path of Exile 2 loot filter in your browser.'
		}
	]
}

function titleCase(text: string) {
	return text
		.toLowerCase()
		.replaceAll('-', ' ')
		.replace(/\b\w/g, letter => letter.toUpperCase())
}

function filterFilename(name: string) {
	return `${
		name
			.trim()
			.replace(/\.filter$/i, '')
			.replace(/[^\w .-]/g, '_') || 'vaalglass'
	}.filter`
}

const rgba = ({ r, g, b, a }: { r: number; g: number; b: number; a: number }) => `rgb(${r} ${g} ${b} / ${a / 255})`

function Line({ text }: { text: string }) {
	const body = text.trimStart()
	const word = body.split(/\s/, 1)[0]
	if (word.startsWith('#'))
		return (
			<span className="line comment block min-h-[1lh] whitespace-pre pr-4 text-[#ab987c] text-[#efe1cc] before:mr-[13px] before:box-border before:inline-block before:w-[51px] before:pr-[18px] before:text-right before:text-[#947c5c] before:[content:counter(line)] before:[counter-increment:line]">
				{text}
			</span>
		)
	return (
		<span className="line block min-h-[1lh] whitespace-pre pr-4 text-[#efe1cc] before:mr-[13px] before:box-border before:inline-block before:w-[51px] before:pr-[18px] before:text-right before:text-[#947c5c] before:[content:counter(line)] before:[counter-increment:line]">
			{text.slice(0, text.length - body.length)}
			<span
				className={
					/^(Show|Hide|Minimal|Continue|Import)$/.test(word) ? 'keyword font-bold text-[#ff8561]' : undefined
				}
			>
				{word}
			</span>
			<span
				className={
					body.slice(word.length).trimStart().startsWith('#')
						? 'comment text-[#ab987c]'
						: 'value text-[#e2ad64]'
				}
			>
				{body.slice(word.length)}
			</span>
		</span>
	)
}

const codeClass =
	'code m-0 h-0 min-h-[420px] flex-auto overflow-auto border border-[#39291a] border-solid px-0 py-[14px] [background:linear-gradient(#31251c,#31251c)_50px_0/1px_100%_no-repeat_local,#080706] [counter-reset:line] [font:16px/1.71_var(--font-mono)] [scrollbar-color:#805936_transparent] [scrollbar-width:thin]'

export default function Studio() {
	const [source, setSource] = useState('neversink')
	const [strictness, setStrictness] = useState('4-VERY-STRICT')
	const [style, setStyle] = useState('NORMAL')
	const [theme, setTheme] = useState('gilded_classic')
	const [customTheme, setCustomTheme] = useState('')
	const [consoleSafe, setConsoleSafe] = useState(false)
	const [local, setLocal] = useState('')
	const [fileName, setFileName] = useState('')
	const [name, setName] = useState('')
	const [notice, setNotice] = useState('')
	const [error, setError] = useState('')
	const { user, button, form, error: authError } = useAccount()
	const preview = trpc.filter.preview.useMutation()
	const utils = trpc.useUtils()
	const library = trpc.saved.list.useQuery(undefined, {
		enabled: Boolean(user)
	})
	const save = trpc.saved.save.useMutation({
		onSuccess: () => utils.saved.list.invalidate()
	})
	const remove = trpc.saved.remove.useMutation({
		onSuccess: () => utils.saved.list.invalidate()
	})

	const filterSource = source === 'neversink' ? `neversink:${strictness}:${style}` : local
	const themeSource = theme === 'custom' ? customTheme : theme
	const result =
		preview.variables?.filter_source === filterSource &&
		preview.variables.theme === themeSource &&
		preview.variables.console_safe === consoleSafe
			? preview.data
			: undefined
	const currentTheme = starterThemes.themes.find(entry => entry.id === theme)

	async function openFilter(file: File) {
		setError('')
		try {
			setLocal(await file.text())
			setFileName(file.name)
			setSource('local')
			preview.reset()
		} catch {
			setError('Could not read the selected filter file.')
		}
	}

	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		setError('')
		setNotice('')
		const baseName = source === 'neversink' ? titleCase(strictness.slice(2)) : fileName
		preview.mutate(
			{
				filter_source: filterSource,
				theme: themeSource,
				console_safe: consoleSafe
			},
			{
				onSuccess: output => setName(`${baseName.replace(/\.filter$/i, '') || 'Custom'} - ${output.theme_name}`)
			}
		)
	}

	async function withSaved(id: string, use: (text: string, filename: string) => unknown) {
		setError('')
		try {
			const saved = await utils.saved.get.fetch({ id })
			await use(saved.text, filterFilename(saved.name))
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : 'Could not load the saved filter.')
		}
	}

	const activeError =
		error ||
		preview.error?.message ||
		save.error?.message ||
		remove.error?.message ||
		library.error?.message ||
		authError

	return (
		<>
			<Navigation>
				<div className="header-actions flex flex-wrap items-center gap-3">{button}</div>
			</Navigation>

			<main className="studio ml-[264px] grid gap-[26px] px-[30px] pt-9 pb-6 max-[900px]:ml-0 max-[900px]:px-[18px] max-[900px]:pt-7 max-[900px]:pb-6 [&>[aria-live]:empty]:absolute [&_footer]:grid [&_footer]:grid-cols-[1fr_auto_1fr] [&_footer]:items-center [&_footer]:gap-5 max-[640px]:[&_footer]:grid-cols-2 [&_footer_.ornament::after]:w-[121px] [&_footer_.ornament::before]:w-[121px] [&_footer_.ornament]:gap-0 max-[640px]:[&_footer_.ornament]:hidden [&_footer_a:hover]:text-ink">
				<h1 className="sr-only">Loot filter studio</h1>

				<div aria-live="polite">
					{notice && (
						<p className="message flex items-center gap-2 break-words border border-gold-dim border-solid bg-[#1d150e] px-[14px] py-[11px] text-[#f3e5c6] text-[0.92rem] [&.error]:border-[#7d3127] [&.error]:bg-[#2a110d] [&.error]:text-[#ffc3bb] [&_svg]:shrink-0">
							{notice}
						</p>
					)}
					{activeError && (
						<p className="message error flex items-center gap-2 break-words border border-gold-dim border-solid bg-[#1d150e] px-[14px] py-[11px] text-[#f3e5c6] text-[#ffb0a7] text-[0.92rem] [&.error]:border-[#7d3127] [&.error]:bg-[#2a110d] [&.error]:text-[#ffc3bb] [&_svg]:shrink-0">
							<CircleAlert size={17} aria-hidden="true" />
							{activeError}
						</p>
					)}
				</div>

				{form}
				<div className="studio-grid grid grid-cols-[minmax(300px,430px)_minmax(0,1fr)] gap-[26px] max-[1100px]:grid-cols-[minmax(0,1fr)]">
					<form
						className={cn(
							panelClass,
							'settings grid content-start gap-[27px] [&_.toggle]:mt-[17px] [&_h2]:mb-[-6px] [&_h2]:border-b [&_h2]:border-b-outline [&_h2]:border-solid [&_h2]:pb-[19px]'
						)}
						onSubmit={submit}
					>
						<h2>
							<SlidersHorizontal size={22} aria-hidden="true" /> Filter setup
						</h2>

						<Field className="grid min-w-0 gap-[9px] text-base text-muted">
							<FieldLabel>Base filter</FieldLabel>
							<SegmentedControl
								className="segmented relative isolate grid grid-cols-[46fr_54fr] border border-outline border-solid bg-[#080706] [&_[data-activation-direction=none]]:[transition:none] [&_[data-slot=segmented-control-indicator]:not([data-visible])]:invisible [&_[data-slot=segmented-control-indicator]:not([data-visible])]:[transition:none] [&_[data-slot=segmented-control-indicator]]:absolute [&_[data-slot=segmented-control-indicator]]:z-[-1] [&_[data-slot=segmented-control-indicator]]:border [&_[data-slot=segmented-control-indicator]]:border-[#c39959] [&_[data-slot=segmented-control-indicator]]:border-solid [&_[data-slot=segmented-control-indicator]]:bg-[#332013] [&_[data-slot=segmented-control-indicator]]:[height:var(--segmented-control-indicator-height)] [&_[data-slot=segmented-control-indicator]]:[left:var(--segmented-control-indicator-left)] [&_[data-slot=segmented-control-indicator]]:[top:var(--segmented-control-indicator-top)] [&_[data-slot=segmented-control-indicator]]:[transition:top_200ms,left_200ms,width_200ms,height_200ms] [&_[data-slot=segmented-control-indicator]]:[width:var(--segmented-control-indicator-width)] [&_[data-slot=segmented-control-item][data-checked]]:gap-3 [&_[data-slot=segmented-control-item][data-checked]]:text-ink [&_[data-slot=segmented-control-item][data-checked]]:[font:17px_var(--font-serif)] [&_[data-slot=segmented-control-item][data-checked]]:before:h-[18px] [&_[data-slot=segmented-control-item][data-checked]]:before:w-[18px] [&_[data-slot=segmented-control-item][data-checked]]:before:bg-center [&_[data-slot=segmented-control-item][data-checked]]:before:bg-contain [&_[data-slot=segmented-control-item][data-checked]]:before:bg-seal [&_[data-slot=segmented-control-item][data-checked]]:before:bg-no-repeat [&_[data-slot=segmented-control-item][data-checked]]:before:content-[''] [&_[data-slot=segmented-control-item]]:flex [&_[data-slot=segmented-control-item]]:min-h-[46px] [&_[data-slot=segmented-control-item]]:items-center [&_[data-slot=segmented-control-item]]:justify-center [&_[data-slot=segmented-control-item]]:gap-[10px] [&_[data-slot=segmented-control-item]]:p-2 [&_[data-slot=segmented-control-item]]:text-[15px] [&_[data-slot=segmented-control-item]]:text-muted"
								value={source}
								onValueChange={value => value && setSource(value)}
							>
								<SegmentedControlIndicator />
								<SegmentedControlItem value="neversink">NeverSink</SegmentedControlItem>
								<SegmentedControlItem value="local">File or text</SegmentedControlItem>
							</SegmentedControl>
						</Field>

						{source === 'neversink' ? (
							<>
								<Field className="grid min-w-0 gap-[9px] text-base text-muted">
									<div className="field-head flex items-baseline justify-between gap-[10px] [&_output]:text-gold-hi [&_output]:[font:17px_var(--font-serif)]">
										<FieldLabel>Strictness</FieldLabel>
										<output>
											{strictness[0]} · {titleCase(strictness.slice(2))}
										</output>
									</div>
									<RadioGroup
										className="diamonds mb-[13px] flex h-[50px] items-center justify-between px-2 [background:linear-gradient(#96672d,#96672d)_center/calc(100%_-_44px)_1px_no-repeat] max-[480px]:px-1 [&_[data-slot=radio]:hover]:border-gold [&_[data-slot=radio][data-checked]]:h-10 [&_[data-slot=radio][data-checked]]:w-10 [&_[data-slot=radio][data-checked]]:border-gold-hi [&_[data-slot=radio][data-checked]]:text-[#fff6da] [&_[data-slot=radio][data-checked]]:[background:linear-gradient(135deg,#b03621,#771009_50%,#480704)] [&_[data-slot=radio][data-checked]]:[margin:-6px] [&_[data-slot=radio][data-checked]]:[outline-offset:-4.5px] [&_[data-slot=radio][data-checked]]:[outline:1px_solid_#e7a155] max-[480px]:[&_[data-slot=radio][data-checked]]:h-[34px] max-[480px]:[&_[data-slot=radio][data-checked]]:w-[34px] max-[480px]:[&_[data-slot=radio][data-checked]]:[margin:-5px] [&_[data-slot=radio]]:grid [&_[data-slot=radio]]:h-7 [&_[data-slot=radio]]:w-7 [&_[data-slot=radio]]:rotate-45 [&_[data-slot=radio]]:place-items-center [&_[data-slot=radio]]:border [&_[data-slot=radio]]:border-[#956d3c] [&_[data-slot=radio]]:border-solid [&_[data-slot=radio]]:bg-[#17100b] [&_[data-slot=radio]]:text-ink [&_[data-slot=radio]]:[transition:width_150ms,height_150ms,margin_150ms] max-[480px]:[&_[data-slot=radio]]:h-6 max-[480px]:[&_[data-slot=radio]]:w-6 [&_span]:[font:17px_var(--font-serif)] [&_span]:[rotate:-45deg] max-[480px]:[&_span]:text-[15px]"
										value={strictness}
										onValueChange={value => value && setStrictness(value)}
									>
										{keywords.strictness_levels.map(value => (
											<Radio
												key={value}
												value={value}
												aria-label={`${value[0]} · ${titleCase(value.slice(2))}`}
											>
												<span aria-hidden="true">{value[0]}</span>
											</Radio>
										))}
									</RadioGroup>
								</Field>
								<Select
									size="lg"
									label="Base style"
									value={style}
									onChange={setStyle}
									options={keywords.neversink_styles.map(value => ({
										value,
										label: titleCase(value)
									}))}
								/>
							</>
						) : (
							<>
								<label
									className={cn(
										buttonClass.outline,
										'file-button w-fit max-w-full cursor-pointer whitespace-normal focus-within:outline-2 focus-within:outline-gold-hi focus-within:outline-solid focus-within:outline-offset-[3px]'
									)}
								>
									<Upload size={15} aria-hidden="true" /> {fileName || 'Choose .filter file'}
									<input
										className="sr-only"
										type="file"
										accept=".filter,.txt,text/plain"
										onChange={event => {
											const file = event.target.files?.[0]
											event.currentTarget.value = ''
											if (file) openFilter(file)
										}}
									/>
								</label>
								<Textarea
									label="Filter text"
									size="lg"
									required
									value={local}
									onChange={event => setLocal(event.target.value)}
									rows={4}
									placeholder="Show…"
								/>
							</>
						)}

						<FolderFiles
							kind="filter"
							onOpen={openFilter}
							save={
								result
									? {
											filename: filterFilename(name),
											content: async () => result.patched_text
										}
									: undefined
							}
						/>

						<Select
							size="lg"
							label="Theme"
							value={theme}
							onChange={setTheme}
							options={[
								...starterThemes.themes.map(({ id, name }) => ({ value: id, label: name })),
								{ value: 'custom', label: 'Custom theme' }
							]}
						>
							{currentTheme && (
								<span
									className="swatches mr-[22px] flex gap-[9px] [&_i]:h-3 [&_i]:w-3 [&_i]:rotate-45 [&_i]:border [&_i]:border-[#8c734d] [&_i]:border-solid"
									aria-hidden="true"
								>
									{currentTheme.rules.slice(0, 3).map(rule => (
										<i
											key={rule.id}
											style={{
												background: rgba(rule.background),
												borderColor: rgba(rule.border)
											}}
										/>
									))}
								</span>
							)}
						</Select>
						{theme === 'custom' && (
							<Textarea
								label="Theme JSON or HTTPS URL"
								size="lg"
								required
								value={customTheme}
								onChange={event => setCustomTheme(event.target.value)}
								rows={4}
							/>
						)}

						<label className="toggle flex cursor-pointer items-start gap-[13px] [&_small]:mt-2 [&_small]:block [&_small]:text-[15px] [&_small]:text-muted [&_small]:leading-5 [&_strong]:block [&_strong]:font-normal [&_strong]:text-ink [&_strong]:leading-5">
							<Checkbox size="lg" checked={consoleSafe} onChange={setConsoleSafe} />
							<span>
								<strong>Console-compatible sounds</strong>
								<small>Use built-in game sounds only.</small>
							</span>
						</label>

						<button
							className="forge-button relative flex min-h-[54px] w-full items-center justify-center border-2 border-transparent border-solid text-[#ffedc8] uppercase tracking-[2.5px] [background:var(--background-image-seal)_left_10px_center/18px_no-repeat_padding-box,var(--background-image-seal)_right_10px_center/18px_no-repeat_padding-box,linear-gradient(#b03621,#771009_50%,#480704)_padding-box,linear-gradient(#936030,#e6be79_25%,#f9df9f_50%,#b37c43_75%,#724320)_border-box] [box-shadow:inset_0_0_0_1px_#371403] [font:600_17px_var(--font-display)] before:pointer-events-none before:absolute before:inset-1 before:border before:border-[#c25c30] before:border-solid before:content-[''] enabled:hover:brightness-110"
							type="submit"
							disabled={preview.isPending}
						>
							{preview.isPending ? 'Building…' : 'Build filter'}
						</button>
					</form>

					<Panel
						className="output flex flex-col [&_.ornament]:mt-[37px]"
						aria-busy={preview.isPending}
						aria-labelledby="preview-title"
					>
						<div className="output-header mb-[22px] flex items-center justify-between gap-[13px] border-b border-b-outline border-solid pb-[19px] [&_.outline-button]:min-h-[43px] [&_.outline-button]:border-[#a77e46] [&_.outline-button]:bg-[#231b11] [&_.outline-button]:px-6 [&_.outline-button]:py-0 [&_.outline-button]:text-[17px] [&_.outline-button]:[margin-block:-14px_-8px] [&_.outline-button_svg]:text-gold [&_h2]:border-0 [&_h2]:p-0">
							<h2 id="preview-title">
								<CodeXml size={22} aria-hidden="true" /> Filter preview
							</h2>
							{result && (
								<Button
									variant="outline"
									type="button"
									onClick={() => download(result.patched_text, filterFilename(name))}
								>
									<Download size={18} aria-hidden="true" /> Download
								</Button>
							)}
						</div>
						{result ? (
							<>
								<div className="stats mb-[14px] flex flex-wrap items-center gap-x-5 gap-y-[10px] text-muted [&_.invalid]:text-[#ffaaa2] [&_.valid]:text-[#b5cf9a] [&_span+span::before]:mr-5 [&_span+span::before]:h-1 [&_span+span::before]:w-1 [&_span+span::before]:rotate-45 [&_span+span::before]:bg-dim [&_span+span::before]:content-[''] [&_span]:inline-flex [&_span]:items-center [&_span]:gap-2">
									<span className={result.validation.valid ? 'valid' : 'invalid'}>
										{result.validation.valid ? (
											<CircleCheck size={18} aria-hidden="true" />
										) : (
											<CircleAlert size={16} aria-hidden="true" />
										)}
										{result.validation.valid
											? 'Syntax valid'
											: `${result.validation.error_count} errors`}
									</span>
									<span>{result.validation.block_count.toLocaleString()} blocks</span>
									<span>{result.total_patched.toLocaleString()} themed</span>
								</div>
								{/* biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need to scroll the preview. */}
								<pre className={codeClass} tabIndex={0} role="region" aria-label="Filter code">
									<code>
										{result.preview_snippet
											.split(/\r?\n/)
											.map((text, index) => ({ text, number: index + 1 }))
											.map(line => (
												<Line key={line.number} text={line.text} />
											))}
									</code>
								</pre>
								{(result.validation.issues.length > 0 || result.warnings.length > 0) && (
									<details
										className="diagnostics mt-4 text-[#d8ccb8] text-[0.88rem] [&_summary]:cursor-pointer [&_ul]:mt-2 [&_ul]:ml-[18px] [&_ul]:list-disc [&_ul]:text-muted"
										open={!result.validation.valid || undefined}
									>
										<summary>
											Filter diagnostics (
											{result.validation.issues.length + result.warnings.length})
										</summary>
										<ul>
											{result.validation.issues.map(issue => (
												<li key={`${issue.line}:${issue.message}`}>
													Line {issue.line} · {issue.message}
												</li>
											))}
											{result.warnings.map(warning => (
												<li key={warning}>{warning}</li>
											))}
										</ul>
									</details>
								)}
								<div className="save-form mt-4 flex items-end gap-3 max-[640px]:flex-wrap [&_button]:min-h-[46px] [&_label]:flex-1">
									<Input
										label="Filter name"
										size="lg"
										required
										value={name}
										onChange={event => setName(event.target.value)}
									/>
									{user && (
										<Button
											variant="outline"
											type="button"
											disabled={save.isPending || !name.trim()}
											onClick={() =>
												save.mutate(
													{ name, text: result.patched_text },
													{ onSuccess: () => setNotice('Filter saved.') }
												)
											}
										>
											<Save size={16} aria-hidden="true" /> Save to library
										</Button>
									)}
								</div>
							</>
						) : (
							<>
								<div className="drops-head mb-[18px] flex items-baseline justify-between gap-3 [&_h3]:text-gold-hi [&_h3]:[font:22px_var(--font-serif)] [&_span]:text-muted">
									<h3>{currentTheme?.name ?? 'Custom theme'}</h3>
									<span>Sample drops</span>
								</div>
								<div className="ground relative grid h-[423px] place-items-center overflow-hidden border border-[#583d24] border-solid [background:var(--background-image-specimen)_center_no-repeat,radial-gradient(farthest-side,#452017,#21100f_50%,#0d0b0b)] max-[640px]:min-h-[300px] max-[640px]:px-[14px] max-[640px]:py-7 [&_p]:max-w-[32ch] [&_p]:text-center [&_p]:text-muted">
									{currentTheme ? (
										currentTheme.rules.slice(0, 3).map(rule => (
											<span
												key={rule.id}
												className="drop absolute grid h-[38px] place-items-center whitespace-nowrap rounded-[2px] border-2 border-solid px-[0.75em] [background:var(--fill)] [border-color:var(--edge)] [color:var(--text)] [font:18px/1_var(--font-serif)] [left:calc(50%_+_var(--x))] [top:calc(50%_+_var(--y))] [translate:-50%_-50%] [&:nth-child(1)]:h-[42px] [&:nth-child(1)]:text-[23.5px] [&:nth-child(1)]:[--x:0px] [&:nth-child(1)]:[--y:-39px] [&:nth-child(2)]:[--x:-79px] [&:nth-child(2)]:[--y:25px] [&:nth-child(3)]:h-[37px] [&:nth-child(3)]:text-[17.5px] [&:nth-child(3)]:[--x:79px] [&:nth-child(3)]:[--y:25px]"
												style={
													{
														'--text': rgba(rule.text),
														'--edge': rgba(rule.border),
														'--fill': rgba(rule.background)
													} as CSSProperties
												}
											>
												{titleCase(rule.sample_item)}
											</span>
										))
									) : (
										<p>Build the filter to see your custom theme in its rules.</p>
									)}
								</div>
								<div
									className="ornament flex items-center justify-center gap-[15px] before:h-px before:w-40 before:bg-outline before:content-[''] after:h-px after:w-40 after:bg-outline after:content-[''] [&_i]:h-[18px] [&_i]:w-[18px] [&_i]:bg-center [&_i]:bg-contain [&_i]:bg-seal [&_i]:bg-no-repeat"
									aria-hidden="true"
								>
									<i />
								</div>
								<p className="hint mt-6 text-center text-[#d8c9b1] [font:18px_var(--font-serif)]">
									{preview.isPending
										? 'Building your filter…'
										: 'Build the filter to check its rules and download it.'}
								</p>
							</>
						)}
					</Panel>
				</div>

				{user && (
					<Panel className="saved grid gap-3 [&_li]:flex [&_li]:items-center [&_li]:justify-between [&_li]:gap-[10px] [&_li]:border-t [&_li]:border-t-outline [&_li]:border-solid [&_li]:px-0 [&_li]:py-2 [&_li]:[font-family:var(--font-serif)] [&_li_strong]:break-words [&_li_strong]:font-medium [&_p]:text-[0.9rem] [&_p]:text-muted">
						<h2>
							<Save size={18} aria-hidden="true" /> Saved filters
						</h2>
						{library.isPending ? (
							<p>Loading…</p>
						) : !library.data?.length ? (
							<p>Save a built filter to find it here.</p>
						) : (
							<ul>
								{library.data.map(item => (
									<li key={item.id}>
										<strong>{item.name}</strong>
										<div className="header-actions flex flex-wrap items-center gap-3">
											<Button
												variant="quiet"
												type="button"
												aria-label={`Open ${item.name}`}
												onClick={() =>
													withSaved(item.id, (text, filename) =>
														openFilter(new File([text], filename))
													)
												}
											>
												<FolderOpen size={17} aria-hidden="true" />
											</Button>
											<Button
												variant="quiet"
												type="button"
												aria-label={`Download ${item.name}`}
												onClick={() => withSaved(item.id, download)}
											>
												<ArrowDownToLine size={17} aria-hidden="true" />
											</Button>
											<Button
												variant="quiet"
												type="button"
												aria-label={`Delete ${item.name}`}
												disabled={remove.isPending}
												onClick={() => remove.mutate({ id: item.id, version: item.version })}
											>
												<Trash2 size={17} aria-hidden="true" />
											</Button>
										</div>
									</li>
								))}
							</ul>
						)}
					</Panel>
				)}

				<footer>
					<a href="https://github.com/hyldmo/vaalglass">Source code</a>
					<div
						className="ornament flex items-center justify-center gap-[15px] before:h-px before:w-40 before:bg-outline before:content-[''] after:h-px after:w-40 after:bg-outline after:content-[''] [&_i]:h-[18px] [&_i]:w-[18px] [&_i]:bg-center [&_i]:bg-contain [&_i]:bg-seal [&_i]:bg-no-repeat"
						aria-hidden="true"
					>
						<i />
					</div>
					<a className="text-right" href="https://github.com/NeverSinkDev/NeverSink-Filter-for-PoE2">
						NeverSink filters
					</a>
				</footer>
			</main>
		</>
	)
}
