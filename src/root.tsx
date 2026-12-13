import { QueryClientProvider } from '@tanstack/react-query'
import { Links, Meta, Outlet, Scripts, ScrollRestoration, useLocation } from 'react-router'
import { BuildProvider } from './lib/build'
import { queryClient, trpc, trpcClient } from './lib/trpc'
import { Navigation } from './navigation'
import './styles.css'

export function Layout({ children }: { children: React.ReactNode }) {
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
				<meta name="viewport" content="width=device-width, initial-scale=1" />
				<meta name="theme-color" content="#121214" />
				<Meta />
				<Links />
			</head>
			<body>
				{children}
				<ScrollRestoration />
				<Scripts />
			</body>
		</html>
	)
}

export function HydrateFallback() {
	return <main className="shell loading">Loading Vaalglass…</main>
}

export default function App() {
	const { pathname } = useLocation()
	return (
		<trpc.Provider client={trpcClient} queryClient={queryClient}>
			<QueryClientProvider client={queryClient}>
				<BuildProvider>
					{pathname !== '/' && <Navigation key={pathname} />}
					<Outlet />
				</BuildProvider>
			</QueryClientProvider>
		</trpc.Provider>
	)
}
