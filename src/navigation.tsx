import { Drawer, DrawerBackdrop, DrawerContent, DrawerTitle, DrawerTrigger } from '@ui-sdk/react/drawer'
import {
	Activity,
	ArrowLeftRight,
	BookOpen,
	ChartNoAxesCombined,
	CircleDot,
	FileClock,
	Filter,
	Map as MapIcon,
	Menu,
	Network,
	NotebookText,
	Shapes,
	Swords,
	UserRound
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import logo from './assets/logo.png'
import { useBuild } from './lib/build'

const sections = [
	[
		'Studio',
		[
			['/', 'Loot filters', Filter],
			['/build', 'Build editor', NotebookText],
			['/compare', 'Compare', ArrowLeftRight],
			['/game', 'Game files', UserRound]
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
		<nav className="tools" aria-label="All tools">
			{sections.map(([name, links]) => (
				<section key={name}>
					<h2>{name}</h2>
					{links.map(([href, label, Icon]) => (
						<NavLink key={href} to={href} onClick={onNavigate}>
							<Icon size={18} aria-hidden="true" />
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
			<header className="topbar">
				<Drawer side="left" modal open={open} onOpenChange={setOpen}>
					<DrawerTrigger className="menu-button" aria-label="Open navigation">
						<Menu size={20} aria-hidden="true" />
					</DrawerTrigger>
					<DrawerBackdrop className="drawer-backdrop" />
					<DrawerContent className="drawer">
						<DrawerTitle className="sr-only">Vaalglass tools</DrawerTitle>
						<Tools onNavigate={() => setOpen(false)} />
					</DrawerContent>
				</Drawer>
				<Link className="brand" to="/" aria-label="Vaalglass home">
					<img src={logo} alt="" width={64} height={56} />
					<span>Vaalglass</span>
				</Link>
				{current && <p className="page-title">{current[1]}</p>}
				<div className="header-actions">
					{children ?? (
						<Link to="/build" className="outline-button">
							<NotebookText size={16} aria-hidden="true" />
							{build ? `Level ${build.level} ${build.className}` : 'Import build'}
						</Link>
					)}
				</div>
			</header>
			<aside className="sidebar">
				<Tools />
			</aside>
		</>
	)
}
