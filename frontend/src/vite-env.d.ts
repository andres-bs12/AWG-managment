/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DATA_SOURCE: 'mock' | 'http' | (string & {})
  readonly VITE_API_BASE_URL: string
}

/** Short commit of this build ("dev" when unknown) and its commit date (YYYY-MM-DD, or empty). */
declare const __APP_VERSION__: string
declare const __APP_DATE__: string

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module 'data-source' {
  export const selectedApi: import('./api/contracts').Api
}

declare module 'demo-source' {
 export function useMockStoreVersion(): number
 export function resetStore(): void
 export const DEMO_NOW_HOUR: number
 export const demoEmail: string
 export const demoAccounts: string
}
