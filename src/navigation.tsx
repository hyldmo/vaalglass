import {
	Activity,
	ArrowLeftRight,
	BookOpen,
	ChartNoAxesCombined,
	ChevronDown,
	CircleDot,
	FileClock,
	Filter,
	Gem,
	Map as MapIcon,
	Network,
	NotebookText,
	Shapes,
	Swords,
	UserRound
} from 'lucide-react'
import { type ReactNode, useRef } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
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

export function Navigation({ children }: { children?: ReactNode }) {
	const menu = useRef<HTMLDetailsElement>(null)
	const { pathname } = useLocation()
	const { build } = useBuild()
	const current = sections.flatMap(([, links]) => [...links]).find(([href]) => href === pathname)
	function close() {
		if (menu.current) menu.current.open = false
	}
	return (
		<header className="topbar">
			<div className="shell topbar-inner">
				<div className="nav-start">
					<Link className="brand" to="/" aria-label="Vaalglass home" onClick={close}>
						<span className="brand-icon">
							<Gem size={19} aria-hidden="true" />
						</span>
						<span>Vaalglass</span>
					</Link>
					<details
						className="tool-menu"
						ref={menu}
						onBlur={event => {
							if (!event.currentTarget.contains(event.relatedTarget)) close()
						}}
						onKeyDown={event => {
							if (event.key === 'Escape') {
								close()
								menu.current?.querySelector('summary')?.focus()
							}
						}}
					>
						<summary>
							{current?.[1] ?? 'Tools'} <ChevronDown size={16} />
						</summary>
						<nav aria-label="All tools">
							{sections.map(([name, links]) => (
								<section key={name}>
									<h2>{name}</h2>
									{links.map(([href, label, Icon]) => (
										<NavLink key={href} to={href} onClick={close}>
											<Icon size={16} aria-hidden="true" />
											{label}
										</NavLink>
									))}
								</section>
							))}
						</nav>
					</details>
				</div>
				{children ?? (
					<Link to="/build" className="outline-button">
						<NotebookText size={16} />
						{build ? `Level ${build.level} ${build.className}` : 'Import build'}
					</Link>
				)}
			</div>
		</header>
	)
}
