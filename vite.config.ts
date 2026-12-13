import { reactRouter } from '@react-router/dev/vite'
import tailwind from '@tailwindcss/vite'
import { defineConfig } from 'vite'

const isTest = process.env.VITEST === 'true'

const apiOrigin = `http://localhost:${process.env.API_PORT || 8788}`;

export default defineConfig({
  plugins: [reactRouter(), tailwind()],
  server: {
    port: Number(process.env.PORT || 1337),
    strictPort: Boolean(process.env.PORT),
    proxy: {
      "/api": apiOrigin,
      "/filter": apiOrigin,
      "/mcp": apiOrigin,
    },
  },
});
