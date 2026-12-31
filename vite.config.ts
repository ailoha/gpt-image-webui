import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { localApi } from './server/local.mjs'

export default defineConfig(({ command, mode }) => ({
  plugins: [react(), command === 'serve' && localApi(loadEnv(mode, process.cwd(), ''))],
  server: { fs: { deny: ['.env', '.env.*', '**/.git/**', '**/*.{crt,pem}', '**/server/**', '**/api/**'] } },
}))
