import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The portal is served under /admin (see vercel.json). Build output goes to dist/admin
// so the static host serves /admin/* directly and rewrites deep links to the SPA.
export default defineConfig({
  base: '/admin/',
  plugins: [react(), tailwindcss()],
  server: { port: 5173, strictPort: true },
  preview: { port: 4173 },
  build: { outDir: 'dist/admin', emptyOutDir: true, sourcemap: false },
})
