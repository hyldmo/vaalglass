import {
	AutocompleteContent,
	AutocompleteInput,
	AutocompleteItem,
	AutocompleteLabel,
	AutocompleteList,
	Autocomplete as AutocompleteRoot
} from '@ui-sdk/react/autocomplete'
import { type ComponentProps, type ReactNode, useState } from 'react'
import { cn } from './cn'
import { box, frame, item, label, list, type Option, type Size, toItems, type } from './keystone'

export function Autocomplete({
	label: name,
	options,
	value,
	defaultValue,
	onChange,
	size = 'md',
	className,
	name: field,
	disabled,
	required,
	...input
}: Omit<ComponentProps<'input'>, 'value' | 'defaultValue' | 'onChange' | 'size'> & {
	label?: ReactNode
	options: readonly Option[]
	value?: string
	defaultValue?: string
	onChange?: (value: string) => void
	size?: Size
}) {
	const [typed, setTyped] = useState(defaultValue ?? '')
	const query = (value ?? typed).toLowerCase()
	// shortcut: shows the first 50 matches, virtualize the list when players must scroll past them.
	const items = toItems(options)
		.filter(entry => `${entry.value}\n${entry.label}`.toLowerCase().includes(query))
		.slice(0, 50)
	const control = <AutocompleteInput className={cn(frame, box[size], type[size], !name && className)} {...input} />
	return (
		<AutocompleteRoot
			filter={false}
			openOnFocus
			value={value}
			defaultValue={defaultValue}
			onValueChange={next => {
				setTyped(next)
				onChange?.(next)
			}}
			name={field}
			disabled={disabled}
			required={required}
		>
			{name ? (
				<div className={cn(label[size], className)}>
					<AutocompleteLabel>{name}</AutocompleteLabel>
					{control}
				</div>
			) : (
				control
			)}
			{items.length > 0 && (
				<AutocompleteContent className={list} sideOffset={6}>
					<AutocompleteList>
						{items.map(entry => (
							<AutocompleteItem key={entry.value} value={entry.value} className={item[size]}>
								{entry.value}
								{entry.label !== entry.value && <span className="text-muted">{entry.label}</span>}
							</AutocompleteItem>
						))}
					</AutocompleteList>
				</AutocompleteContent>
			)}
		</AutocompleteRoot>
	)
}
