import { Checkbox as CheckboxRoot } from '@ui-sdk/react/checkbox'
import type { ComponentProps } from 'react'
import { cn } from './cn'
import type { Size } from './keystone'

export function Checkbox({
	size = 'md',
	className,
	onChange,
	...props
}: Omit<ComponentProps<typeof CheckboxRoot>, 'className' | 'onChange' | 'onCheckedChange'> & {
	size?: Size
	className?: string
	onChange?: (checked: boolean) => void
}) {
	return (
		<CheckboxRoot
			className={cn(
				'mx-1 my-[3px] flex-none rotate-45 cursor-pointer border border-[#956d3c] bg-[#17100b] bg-none p-0 hover:border-gold data-disabled:cursor-not-allowed data-disabled:opacity-45',
				'data-checked:border-gold-hi data-checked:[background:linear-gradient(135deg,#b03621,#771009_50%,#480704)] data-checked:[box-shadow:inset_0_0_0_2px_#5a0e09,inset_0_0_0_3px_#e7a155]',
				size === 'lg' ? 'size-[15px]' : 'size-[13px]',
				className
			)}
			onCheckedChange={checked => onChange?.(checked === true)}
			{...props}
		/>
	)
}
