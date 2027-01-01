import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Only the static entry and shared UI are needed here. Never load the server plugin or project .env.
export default defineConfig({
  appType: 'mpa',
  envDir: false,
  publicDir: '../public',
  plugins: [react()],
})
