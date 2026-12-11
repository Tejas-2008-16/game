#!/usr/bin/env node
/**
 * Headless smoke test.
 *
 * Fails on any page error or console error, and asserts that the renderer is
 * actually producing frames. Run against the dev server:
 *
 *   npm run dev            # in one terminal
 *   npm run test:smoke     # in another
 *
 * Requires `npx playwright install chromium` once.
 */
import { chromium } from 'playwright';

const url = process.argv[2] ?? 'http://localhost:5173/';
const shot = process.argv[3] ?? 'smoke.png';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`);
});

await page.goto(url, { waitUntil: 'load' });

try {
  await page.waitForFunction(() => window.renderer?.info.render.calls > 0, null, {
    timeout: 25000,
  });
} catch {
  errors.push('timeout: renderer.info.render.calls never exceeded 0');
}

const state = await page.evaluate(() => ({
  drawCalls: window.renderer?.info.render.calls ?? 0,
  triangles: window.renderer?.info.render.triangles ?? 0,
  geometries: window.renderer?.info.memory.geometries ?? 0,
  canvas: [
    window.renderer?.domElement.width ?? 0,
    window.renderer?.domElement.height ?? 0,
  ],
  speed: Math.round(window.vehicle?.speedKmh ?? -1),
  bootHidden: document.getElementById('boot')?.style.display === 'none',
}));

await page.screenshot({ path: shot });

// WebGL context loss + restore must not leave a black screen.
await page.evaluate(async () => {
  const r = window.renderer;
  if (!r?.forceContextLoss) return;
  r.forceContextLoss();
  await new Promise((res) => setTimeout(res, 200));
  r.forceContextRestore();
  await new Promise((res) => setTimeout(res, 600));
});
await page.screenshot({ path: shot.replace(/\.png$/, '-restored.png') });

await browser.close();

console.log(JSON.stringify({ ...state, errors }, null, 2));

const ok =
  state.drawCalls > 0 &&
  state.canvas[0] > 0 &&
  state.canvas[1] > 0 &&
  state.bootHidden &&
  errors.length === 0;

process.exit(ok ? 0 : 1);
