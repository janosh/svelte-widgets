import type { PlaywrightTestConfig } from '@playwright/test'
import process from 'node:process'

// CI previews a production build to avoid cold dev-server hydration flakes. Pagefind
// writes after the build, so copy it into preview's client root. Local dev retains HMR.
const on_ci = Boolean(process.env.CI)
// 3006, not the 3005 sibling repos use, so concurrent suites don't answer for each other
const port = Number(process.env.PLAYWRIGHT_PORT ?? 3006)

export default {
  webServer: {
    command: on_ci
      ? `vp build && cp -R build/pagefind .svelte-kit/output/client/ && vp preview --port ${port}`
      : `vp dev --port ${port}`,
    port,
    reuseExistingServer: true,
    timeout: on_ci ? 180_000 : 15_000,
  },
  // CI runners (4 vCPUs) share their CPU budget across test workers and Vite fixture servers.
  // Locally, a worker per core is no faster than half as many, but starves pages into timeouts
  workers: on_ci ? 4 : `50%`,
  forbidOnly: on_ci,
  // one retry absorbs a CI flake; the first failure's trace is kept to diagnose it
  retries: on_ci ? 1 : 0,
  use: { trace: on_ci ? `retain-on-first-failure` : `off` },
  projects: [
    {
      name: `chromium`,
      use: {
        // No name but localhost resolves, so tests don't depend on what CDNs answer or how
        // fast: icons arriving late used to rewrap chips between two measurements
        launchOptions: {
          args: [
            `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1`,
          ],
        },
      },
    },
    // Safari's engine. A proxy nobody answers on blocks other hosts here
    {
      name: `webkit`,
      use: {
        browserName: `webkit`,
        proxy: { server: `http://localhost:9`, bypass: `localhost,127.0.0.1` },
      },
    },
  ],
  testDir: `tests/playwright`,
  globalSetup: `./tests/playwright/global-setup.ts`,
} satisfies PlaywrightTestConfig
