import { Drawer, DrawerBackdrop, DrawerContent, DrawerTitle, DrawerTrigger } from '@ui-sdk/react/drawer'
import {
	Activity,
	ArrowLeftRight,
	BookOpen,
	ChartNoAxesCombined,
	CircleDot,
	Coins,
	Compass,
	FileClock,
	ListChecks,
	ListFilter,
	Map as MapIcon,
	Menu,
	Network,
	NotebookText,
	Plug,
	Shapes,
	Swords,
	UserRound
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { useBuild } from './lib/build'
import { buttonClass } from './ui/button'

const sections = [
	[
		'Studio',
		[
			['/', 'Loot filters', ListFilter],
			['/build', 'Build editor', NotebookText],
			['/mapping', 'Mapping', Compass],
			['/plan', 'Gear plan', ListChecks],
			['/compare', 'Compare', ArrowLeftRight],
			['/game', 'Game files', UserRound],
			['/helper', 'Integrations', Plug],
			['/price', 'Price check', Coins]
		]
	],
	[
		'Explore',
		[
			['/catalog', 'Catalog', Shapes],
			['/mechanics', 'Mechanics', BookOpen],
			['/interactions', 'Skills & supports', Network],
			['/tree', 'Passive tree', MapIcon]
		]
	],
	[
		'Analyze',
		[
			['/combat', 'Combat', Swords],
			['/jewels', 'Jewels', CircleDot],
			['/trade', 'Market', ChartNoAxesCombined]
		]
	],
	[
		'Service',
		[
			['/status', 'Status', Activity],
			['/changelog', 'Changelog', FileClock]
		]
	]
] as const

function Tools({ onNavigate }: { onNavigate?: () => void }) {
	return (
		<nav
			className="tools grid gap-[30px] [&_a:hover]:bg-[#1a120d] [&_a:hover]:text-ink [&_a[aria-current]]:text-ink [&_a[aria-current]]:[--icon:var(--color-gold-hi)] [&_a[aria-current]]:[background:linear-gradient(90deg,#200706,#651309_33%,#3f0906_67%,#230705)] [&_a[aria-current]]:[box-shadow:inset_0_1px_var(--color-outline),inset_0_-1px_var(--color-outline)] [&_a[aria-current]]:after:ml-auto [&_a[aria-current]]:after:h-[18px] [&_a[aria-current]]:after:w-[18px] [&_a[aria-current]]:after:bg-center [&_a[aria-current]]:after:bg-contain [&_a[aria-current]]:after:bg-seal [&_a[aria-current]]:after:bg-no-repeat [&_a[aria-current]]:after:content-[''] [&_a]:flex [&_a]:min-h-[45px] [&_a]:items-center [&_a]:gap-[18px] [&_a]:text-[#cec1af] [&_a]:[font:17px_var(--font-serif)] [&_a]:[padding:0_18px_0_29px] [&_h2]:flex [&_h2]:items-center [&_h2]:text-gold [&_h2]:uppercase [&_h2]:tracking-[1.9px] [&_h2]:[font:600_12px/14px_var(--font-display)] [&_h2]:[padding:0_31px_6px_29px] [&_h2]:after:mt-[-2px] [&_h2]:after:ml-auto [&_h2]:after:h-px [&_h2]:after:w-[107px] [&_h2]:after:bg-[#463223] [&_h2]:after:content-[''] [&_svg]:shrink-0 [&_svg]:[color:var(--icon,var(--color-dim))]"
			aria-label="All tools"
		>
			{sections.map(([name, links]) => (
				<section key={name}>
					<h2>{name}</h2>
					{links.map(([href, label, Icon]) => (
						<NavLink key={href} to={href} onClick={onNavigate}>
							<Icon size={19} aria-hidden="true" />
							{label}
						</NavLink>
					))}
				</section>
			))}
		</nav>
	)
}

export function Navigation({ children }: { children?: ReactNode }) {
	const [open, setOpen] = useState(false)
	const { pathname } = useLocation()
	const { build } = useBuild()
	const current = sections.flatMap(([, links]) => [...links]).find(([href]) => href === pathname)
	return (
		<>
			<header className="topbar sticky top-0 z-20 flex h-[78px] items-center gap-9 border-b border-solid bg-black pr-[41px] [border-image:linear-gradient(90deg,#57351f,#c99850,#ffdda1,#b27635,#674221)_1] max-[900px]:h-[64px] max-[900px]:gap-3 max-[900px]:pr-[14px] [&>.header-actions]:ml-auto [&>.header-actions]:flex-nowrap [&>.header-actions]:gap-7 [&_.outline-button]:min-h-[42px] [&_.outline-button]:border-gold-dim [&_.outline-button]:bg-[#19120c] [&_.outline-button]:px-[26px] [&_.outline-button]:py-0 [&_.outline-button]:text-[17px] [&_.quiet-button]:gap-[10px] [&_.quiet-button]:text-[15px] [&_.quiet-button]:text-muted">
				<Drawer side="left" modal open={open} onOpenChange={setOpen}>
					<DrawerTrigger
						className="menu-button ml-3 hidden h-10 w-10 place-items-center border border-gold-dim border-solid bg-field text-gold max-[900px]:grid"
						aria-label="Open navigation"
					>
						<Menu size={20} aria-hidden="true" />
					</DrawerTrigger>
					<DrawerBackdrop className="drawer-backdrop bg-[#000a]" />
					<DrawerContent className="drawer h-full w-[min(300px,86vw)] overflow-y-auto border-r border-r-gold-dim border-solid bg-[#0a0806] py-[22px]">
						<DrawerTitle className="sr-only">Vaalglass tools</DrawerTitle>
						<Tools onNavigate={() => setOpen(false)} />
					</DrawerContent>
				</Drawer>
				<Link
					className="brand relative flex h-full w-[264px] items-center gap-[7px] pt-1 pl-4 text-ink uppercase tracking-[2px] [font:600_1.25rem_var(--font-display)] after:absolute after:top-5 after:right-0 after:bottom-[19px] after:border-r after:border-r-outline after:border-solid max-[900px]:w-auto max-[900px]:pl-0 max-[900px]:text-[1.1rem] max-[900px]:after:hidden [&_img]:-mt-1 [&_img]:h-auto [&_img]:w-[74px] max-[900px]:[&_img]:mt-0 max-[900px]:[&_img]:w-14 max-[480px]:[&_span]:hidden"
					to="/"
					aria-label="Vaalglass home"
				>
					<img src="/logo.png" alt="" width={74} height={74} />
					<span>Vaalglass</span>
				</Link>
				{current && (
					<p className="page-title pt-1 text-gold-hi uppercase tracking-[1.9px] [font:500_1rem_var(--font-display)] max-[640px]:hidden">
						{current[1]}
					</p>
				)}
				<div className="header-actions flex flex-wrap items-center gap-3">
					{children ?? (
						<Link to="/build" className={buttonClass.outline}>
							<NotebookText size={16} aria-hidden="true" />
							{build ? `Level ${build.level} ${build.ascendancy || build.className}` : 'Import build'}
						</Link>
					)}
				</div>
			</header>
			<aside className="sidebar fixed top-[78px] bottom-0 left-0 w-[264px] overflow-y-auto border-r border-r-outline border-solid bg-[#0b0909] pt-8 pb-7 max-[900px]:hidden">
				<Tools />
			</aside>
		</>
	)
}
