import { defineConfig, searchForWorkspaceRoot } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { chosenFrame, frameSwap } from './frameChoice'

const dashboardApiOrigin = process.env.DASHBOARD_API_ORIGIN || 'http://localhost:4310'

// Read once when the config loads, so a bad value stops dev, build and test alike.
const frame = chosenFrame(process.env.DASHBOARD_FRAME)
const srcDir = path.resolve(__dirname, 'src')

// DASHBOARD_FRAME=a swaps frame b's Frame entry for frame-a's without touching App.tsx.
const dashboardFrame = {
  name: 'dashboard-frame',
  enforce: 'pre' as const,
  async resolveId(this: any, source: string, importer: string | undefined, options: object) {
    if (frame === 'b' || !importer) return null
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
    return resolved ? frameSwap(resolved.id, srcDir, frame) : null
  }
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [dashboardFrame, react()],
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, '../shared')
    }
  },
  server: {
    port: 3000,
    // shared/ holds runtime code too (runCounts), not just types.
    fs: {
      allow: [searchForWorkspaceRoot(process.cwd()), path.resolve(__dirname, '../shared')]
    },
    proxy: {
      // The object form, unlike the old string form, does not rewrite the Host header (no changeOrigin). That is deliberate:
      // the server must see which host the page was opened on, and xfwd tells the server who the request was for (X-Forwarded-For), so it can refuse a remote viewer.
      '/api': { target: dashboardApiOrigin, xfwd: true }
    }
  },
})
