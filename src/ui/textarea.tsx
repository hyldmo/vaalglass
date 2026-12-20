import type { ComponentProps, ReactNode } from 'react'
import { cn } from './cn'
import { box, frame, label, type Size } from './keystone'

export function Textarea({
	label: name,
	size = 'md',
	className,
	...props
}: ComponentProps<'textarea'> & { label?: ReactNode; size?: Size }) {
	const classes = cn(frame, box[size], 'font-mono text-[0.85rem]', size === 'lg' && 'resize-y')
	if (!name) return <textarea className={cn(classes, className)} {...props} />
	return (
		<label className={cn(label[size], className)}>
			{name}
			<textarea className={classes} {...props} />
		</label>
	)
}
