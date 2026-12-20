import { cn } from './cn'

export type Size = 'md' | 'lg'
export type Option<T extends string = string> = T | { value: T; label: string; disabled?: boolean }

export const toItems = <T extends string>(options: readonly Option<T>[]) =>
	options.map(option => (typeof option === 'string' ? { value: option, label: option } : option))

// The clip cuts the fill out of each corner step, so the panel shows through as it does around the large frame.
export const frame = cn(
	'border border-transparent bg-field text-ink caret-gold-hi placeholder:text-[#8d7a63]',
	'[border-image:var(--background-image-keystone)_9_/_9px]',
	'[clip-path:polygon(4px_0,calc(100%_-_4px)_0,calc(100%_-_4px)_4px,100%_4px,100%_calc(100%_-_4px),calc(100%_-_4px)_calc(100%_-_4px),calc(100%_-_4px)_100%,4px_100%,4px_calc(100%_-_4px),0_calc(100%_-_4px),0_4px,4px_4px)]',
	'hover:[border-image-source:var(--background-image-keystone-hover)]',
	'focus:bg-[#100c09] focus:outline-none focus:[border-image-source:var(--background-image-keystone-lit)]',
	'disabled:cursor-not-allowed disabled:opacity-45 disabled:[border-image-source:var(--background-image-keystone)]',
	'aria-invalid:[border-image-source:var(--background-image-keystone-bad)]',
	'data-open:bg-[#100c09] data-open:[border-image-source:var(--background-image-keystone-lit)]'
)

export const box = {
	md: 'max-w-full min-w-0 px-3 py-[9px]',
	lg: 'min-h-[46px] w-full py-2.5 pr-3.5 pl-[15px]'
}

export const type = {
	md: 'text-[0.92rem]',
	lg: 'text-[17px]'
}

// One column on purpose: the page shell gives every .grid without columns an auto-fit layout.
export const label = {
	md: 'grid min-w-0 grid-cols-1 gap-1.5 text-[#d3c8b6] text-[0.92rem]',
	lg: 'grid min-w-0 grid-cols-1 gap-[9px] text-base text-muted'
}

export const list =
	'm-0 max-h-[min(320px,var(--available-height))] min-w-(--anchor-width) max-w-[calc(100vw_-_16px)] overflow-y-auto border border-[#8c632c] bg-[#120d0a] p-[5px] text-ink [box-shadow:0_18px_40px_#000c,inset_0_0_0_3px_#120d0a,inset_0_0_0_4px_#46331f] data-[side=top]:[box-shadow:0_-18px_40px_#000c,inset_0_0_0_3px_#120d0a,inset_0_0_0_4px_#46331f]'

const option =
	'm-[3px] flex cursor-pointer items-center justify-between gap-2.5 px-3 font-normal data-disabled:cursor-not-allowed data-disabled:opacity-45 data-highlighted:bg-[#2a1a12] data-selected:text-gold-hi'

export const item = {
	md: cn(option, 'py-[7px] text-[0.92rem]'),
	lg: cn(option, 'py-[9px] text-base')
}
