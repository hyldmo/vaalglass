import type { ComponentProps } from 'react'
import { cn } from './cn'

export const badgeClass =
	'badge inline-flex items-center gap-1.5 whitespace-nowrap border border-outline border-solid bg-[#19130f] px-[9px] py-[3px] text-[0.78rem] text-muted leading-[1.3] [&.badge-gold]:border-gold-dim [&.badge-gold]:bg-[#21160d] [&.badge-gold]:text-gold-hi [&.badge-neg]:border-[#7d3127] [&.badge-neg]:bg-[#24100d] [&.badge-neg]:text-[#ffb0a7] [&.badge-pos]:border-[#3f5e39] [&.badge-pos]:bg-[#121c11] [&.badge-pos]:text-[#b7dfa3]'

export function Badge({ className, ...props }: ComponentProps<'span'>) {
	return <span className={cn(badgeClass, className)} {...props} />
}
