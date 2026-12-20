import {
	SelectContent,
	SelectItem,
	SelectItemIndicator,
	SelectLabel,
	Select as SelectRoot,
	SelectTrigger,
	SelectValue
} from '@ui-sdk/react/select'
import { Check } from 'lucide-react'
import { type ReactNode, useMemo } from 'react'
import { cn } from './cn'
import { frame, item, label, list, type Option, type Size, toItems } from './keystone'

export function Select<T extends string = string>({
	label: name,
	options,
	value,
	defaultValue,
	onChange,
	size = 'md',
	compact,
	className,
	children,
	'aria-label': ariaLabel,
	...root
}: {
	label?: ReactNode
	options: readonly Option<T>[]
	value?: T
	defaultValue?: T
	onChange?: (value: T) => void
	size?: Size
	/** A short trigger beside its label, for toolbars. */
	compact?: boolean
	className?: string
	/** Extra content in the trigger, after the value. */
	children?: ReactNode
	'aria-label'?: string
	name?: string
	disabled?: boolean
	required?: boolean
}) {
	// The select reads `items` by identity, so a new array on every render would make it update forever.
	const items = useMemo(() => toItems(options), [options])
	const trigger = (
		<SelectTrigger
			aria-label={ariaLabel}
			className={cn(
				frame,
				'flex items-center gap-2.5 bg-socket bg-no-repeat text-left font-normal [background-position:right_10px_center] [background-size:auto_min(24px,calc(100%_-_8px))] data-open:bg-socket-lit',
				compact
					? 'py-[5px] pr-[42px] pl-2.5 text-[0.92rem]'
					: size === 'lg'
						? 'min-h-[46px] w-full py-0 pr-10 pl-[15px] text-[17px]'
						: 'max-w-full py-[9px] pr-[46px] pl-3 text-[0.92rem]',
				!name && className
			)}
		>
			{/* Every label takes part in the width, so the trigger is as wide as its longest option, as a native select is. */}
			<span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)]">
				{items.map(entry => (
					<span
						key={entry.value}
						aria-hidden="true"
						className="invisible col-start-1 row-start-1 h-0 overflow-hidden whitespace-nowrap"
					>
						{entry.label}
					</span>
				))}
				<SelectValue className="col-start-1 row-start-1 truncate" />
			</span>
			{children}
		</SelectTrigger>
	)
	return (
		<SelectRoot
			items={items}
			// A native select starts on its first option.
			{...(value === undefined ? { defaultValue: defaultValue ?? items[0]?.value } : { value })}
			onValueChange={next => next !== null && onChange?.(next)}
			{...root}
		>
			{name ? (
				<div className={cn(compact ? 'flex items-center gap-[9px] text-ink' : label[size], className)}>
					<SelectLabel>{name}</SelectLabel>
					{trigger}
				</div>
			) : (
				trigger
			)}
			<SelectContent className={list} sideOffset={6}>
				{items.map(entry => (
					<SelectItem key={entry.value} value={entry.value} disabled={entry.disabled} className={item[size]}>
						{entry.label}
						<SelectItemIndicator>
							<Check size={15} aria-hidden="true" />
						</SelectItemIndicator>
					</SelectItem>
				))}
			</SelectContent>
		</SelectRoot>
	)
}
