import { index, type RouteConfig, route } from '@react-router/dev/routes'
export default [
	index('./studio.tsx'),
	route('build', './build/Build.tsx'),
	route('mapping', './mapping/Mapping.tsx'),
	route('plan', './plan/Plan.tsx'),
	route('compare', './combat/Compare.tsx'),
	route('catalog', './catalog/Catalog.tsx'),
	route('mechanics', './catalog/Mechanics.tsx'),
	route('interactions', './rules/Interactions.tsx'),
	route('tree', './rules/Tree.tsx'),
	route('combat', './combat/Combat.tsx'),
	route('jewels', './rules/Jewels.tsx'),
	route('trade', './companion/Trade.tsx'),
	route('game', './companion/Game.tsx'),
	route('helper', './helper.tsx'),
	route('connect/sign-in', './connect.tsx', { id: 'connect-sign-in' }),
	route('connect/consent', './connect.tsx', { id: 'connect-consent' }),
	route('price', './companion/Price.tsx'),
	route('status', './status.tsx'),
	route('changelog', './changelog.tsx')
] satisfies RouteConfig
