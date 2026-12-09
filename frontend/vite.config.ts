import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { execSync } from 'node:child_process'
import { fileURLToPath, URL } from 'node:url'

/** The commit a build comes from: given by deploy/deploy.sh (Docker has no .git), else read from git, else "dev". */
function gitValue(given: string | undefined, command: string, fallback: string): string {
  if (given) return given
  try { return execSync(command, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || fallback } catch { return fallback }
}

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const http = env.VITE_DATA_SOURCE === 'http'
  if (command === 'build' && mode === 'production' && !http && env.VITE_ALLOW_MOCK_BUILD !== '1') {
    throw new Error('Production builds require VITE_DATA_SOURCE=http. For local preview/e2e only, explicitly set VITE_ALLOW_MOCK_BUILD=1 (npm run build:mock).')
  }
  return {
    resolve: { alias: {
      'data-source': fileURLToPath(new URL(http ? './src/api/http/entry.ts' : './src/api/mock/entry.ts', import.meta.url)),
      'demo-source': fileURLToPath(new URL(http ? './src/api/http/demo.ts' : './src/api/mock/demo.ts', import.meta.url)),
    } },
    // Shown small at the bottom of the staff More menu, to tell which version a device is running.
    define: {
      __APP_VERSION__: JSON.stringify(gitValue(process.env.APP_VERSION, 'git rev-parse --short HEAD', 'dev')),
      __APP_DATE__: JSON.stringify(gitValue(process.env.APP_DATE, 'git log -1 --format=%cs', '')),
    },
    plugins: [react()],
    server: {
      proxy: {
        '/api': { target: 'http://localhost:8080', changeOrigin: true },
      },
    },
  }
})
