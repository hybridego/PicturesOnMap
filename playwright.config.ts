import { defineConfig, devices } from "@playwright/test";

/**
 * Browser-mode interaction tests (Leaflet path forced via ?map=leaflet).
 * WebKit approximates macOS WKWebView; Chromium approximates WebView2.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  fullyParallel: false,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:43142",
    viewport: { width: 1280, height: 840 },
    trace: "retain-on-failure",
  },
  projects: [
    { name: "webkit", use: { ...devices["Desktop Safari"], viewport: { width: 1280, height: 840 } } },
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 840 } } },
  ],
  webServer: {
    command: "npm run dev",
    url: "http://127.0.0.1:43142",
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
