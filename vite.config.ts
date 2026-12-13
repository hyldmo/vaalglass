import { createReadStream, existsSync, readFileSync } from 'node:fs'
import { reactRouter } from '@react-router/dev/vite'
import tailwind from '@tailwindcss/vite'
import { defineConfig, type ProxyOptions } from 'vite'

const isTest = process.env.VITEST === 'true'

const apiOrigin = `http://localhost:${process.env.API_PORT || 8788}`
const proxy: ProxyOptions = {
	target: apiOrigin,
	changeOrigin: true,
	configure(server) {
		// Wrangler reconstructs the local URL with its own port. Forward only same-origin loopback requests.
		server.on('proxyReq', (outgoing, request) => {
			const origin = request.headers.origin
			if (
				origin === `http://${request.headers.host}` &&
				/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)
			) {
				outgoing.setHeader('Origin', apiOrigin)
			}
		})
	}
}

export default defineConfig({
	plugins: isTest
		? []
		: [
				{
					name: 'local-pob',
					apply: 'serve',
					configureServer(server) {
						server.middlewares.use('/api/pob', (req, res, next) => {
							const dir = '.context/wasm/'
							if (!existsSync(`${dir}active.json`)) return next()
							if (
								!(
									['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '') &&
									/^((localhost|127\.0\.0\.1|\[::1\])(:\d+)?)$/.test(req.headers.host ?? '')
								) ||
								req.headers['sec-fetch-site'] !== 'same-origin'
							) {
								res.writeHead(403).end()
								return
							}
							const manifest = JSON.parse(readFileSync(`${dir}active.json`, 'utf8'))
							const key = req.url?.slice(1)
							const name =
								key === 'active.json'
									? key
									: key === manifest.wasm.runtime
										? 'runtime.wasm'
										: key === manifest.wasm.bundle
											? 'bundle.bin'
											: null
							if (!(name && existsSync(dir + name))) {
								res.writeHead(404).end()
								return
							}
							res.setHeader('Cache-Control', 'no-store')
							res.setHeader(
								'Content-Type',
								name === 'active.json'
									? 'application/json'
									: name === 'runtime.wasm'
										? 'application/wasm'
										: 'application/octet-stream'
							)
							createReadStream(dir + name)
								.on('error', () => res.destroy())
								.pipe(res)
						})
					}
				},
				reactRouter(),
				tailwind()
			],
	server: {
		fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.context/**'] },
		port: Number(process.env.PORT || 1337),
		strictPort: Boolean(process.env.PORT),
		proxy: {
			'/api': proxy,
			'/filter': proxy,
			'/mcp': proxy
		}
	}
})
