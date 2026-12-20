import type { ComponentProps } from 'react'
import { cn } from './cn'

export const buttonClass = {
	primary:
		'primary-button inline-flex min-h-[42px] items-center justify-center gap-2 whitespace-nowrap border border-gold border-solid px-4 py-2 text-[#fbeccc] uppercase tracking-[0.14em] [background:linear-gradient(180deg,#a3241b,#6c130e)] [box-shadow:inset_0_0_0_2px_#3a0c08] [font:600_0.86rem_var(--font-display)] hover:[background:linear-gradient(180deg,#b72b20,#7c1610)]',
	outline:
		'outline-button inline-flex min-h-10 items-center justify-center gap-2 whitespace-nowrap border border-gold-dim border-solid bg-[#120d0a] px-4 py-2 text-[1rem] text-ink leading-[1.2] [font-family:var(--font-serif)] hover:border-gold hover:bg-[#1d140e]',
	quiet: 'quiet-button inline-flex min-h-9 items-center justify-center gap-2 whitespace-nowrap px-[9px] py-[7px] text-[#c9bfae] text-[0.9rem] leading-[1.2] hover:bg-[#1d140e] hover:text-ink'
}

export function Button({
	variant,
	className,
	...props
}: ComponentProps<'button'> & { variant: keyof typeof buttonClass }) {
	return <button className={cn(buttonClass[variant], className)} {...props} />
}
