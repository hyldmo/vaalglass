import { QueryClientProvider } from '@tanstack/react-query'
import { Links, Meta, Outlet, Scripts, ScrollRestoration, useLocation } from 'react-router'
import { BuildProvider } from './lib/build'
import { queryClient, trpc, trpcClient } from './lib/trpc'
import { Navigation } from './navigation'
import '@fontsource-variable/cinzel'
import './styles.css'
import { Page } from './ui/page'

export function Layout({ children }: { children: React.ReactNode }) {
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
				<meta name="viewport" content="width=device-width, initial-scale=1" />
				<meta name="theme-color" content="#050403" />
				<link rel="icon" href="/logo.png" />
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
	return <Page className="loading">Loading Vaalglass…</Page>
}

export default function App() {
	const { pathname } = useLocation()
	return (
		<trpc.Provider client={trpcClient} queryClient={queryClient}>
			<QueryClientProvider client={queryClient}>
				<BuildProvider>
					{pathname !== '/' && <Navigation />}
					<Outlet />
					<p className="legal px-4 pb-6 text-center text-[13px] text-dim">
						This product isn't affiliated with or endorsed by Grinding Gear Games in any way.
					</p>
				</BuildProvider>
			</QueryClientProvider>
		</trpc.Provider>
	)
}
