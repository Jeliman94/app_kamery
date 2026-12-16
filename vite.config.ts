import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
// On GitHub Pages the app lives under /app_kamery/, so the build needs that base path.
export default defineConfig(({ command }) => ({
  plugins: [react()],
  base: command === 'build' ? '/app_kamery/' : '/',
}))
