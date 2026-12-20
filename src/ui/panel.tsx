import type { ComponentProps } from 'react'
import { cn } from './cn'

export const panelClass =
	"panel relative min-w-0 bg-[linear-gradient(180deg,#1c1612,#100e0c_50%,#14110f)] px-8 pt-8 pb-[31px] before:pointer-events-none before:absolute before:inset-0 before:border-[40px] before:border-transparent before:border-solid before:content-[''] max-[900px]:px-6 max-[900px]:pt-[30px] max-[900px]:pb-[26px] before:[border-image:var(--background-image-frame)_40_/_40px_stretch] [&_.panel]:border [&_.panel]:border-outline [&_.panel]:border-solid [&_.panel]:bg-[#0d0a08] [&_.panel]:p-4 [&_.panel]:before:hidden max-[390px]:[&_.price-inspector]:p-[10px] [&_h2]:flex [&_h2]:items-center [&_h2]:gap-[14px] [&_h2]:text-ink [&_h2]:uppercase [&_h2]:tracking-[1.9px] [&_h2]:[font:600_18px/22px_var(--font-display)] [&_h2_svg]:shrink-0 [&_h2_svg]:text-gold"

export function Panel({ className, ...props }: ComponentProps<'section'>) {
	return <section className={cn(panelClass, className)} {...props} />
}
