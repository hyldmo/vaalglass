import type { ComponentProps, ReactNode } from 'react'
import { cn } from './cn'
import { box, frame, label, type Size, type } from './keystone'

export function Input({
	label: name,
	size = 'md',
	className,
	...props
}: Omit<ComponentProps<'input'>, 'size'> & { label?: ReactNode; size?: Size }) {
	const classes = cn(
		frame,
		box[size],
		type[size],
		'[&::-webkit-search-cancel-button]:ml-2 [&::-webkit-search-cancel-button]:size-3 [&::-webkit-search-cancel-button]:cursor-pointer [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-cancel-button]:bg-center [&::-webkit-search-cancel-button]:bg-clear [&::-webkit-search-cancel-button]:bg-contain [&::-webkit-search-cancel-button]:bg-no-repeat'
	)
	if (!name) return <input className={cn(classes, className)} {...props} />
	return (
		<label className={cn(label[size], className)}>
			{name}
			<input className={classes} {...props} />
		</label>
	)
}
