import { reactRouter } from '@react-router/dev/vite'
import tailwind from '@tailwindcss/vite'
import { defineConfig } from 'vite'

const isTest = process.env.VITEST === 'true'

export default defineConfig({
	plugins: [!isTest && reactRouter(), tailwind()],
	server: {
		port: 1337,
		proxy: {
			'/api': 'http://localhost:8788',
			'/filter': 'http://localhost:8788',
			'/mcp': 'http://localhost:8788'
		}
	}
})
