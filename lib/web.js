import { chromium, firefox, webkit } from 'playwright-core';

export const presets = [
  { id: 'phone', width: 390, height: 844 },
  { id: 'tablet', width: 768, height: 1024 },
  { id: 'laptop', width: 1366, height: 860 },
];

export async function launch(engine) {
  if (engine === 'webkit') return webkit.launch();
  if (engine === 'firefox') return firefox.launch();
  if (process.env.SCREENLAB_CHROME)
    return chromium.launch({ executablePath: process.env.SCREENLAB_CHROME });
  for (const channel of [undefined, 'chrome', 'msedge']) {
    try {
      return await chromium.launch({ channel });
    } catch {}
  }
  throw Error('Install Chrome or run npx playwright-core install chromium');
}

export function webUrl(input) {
  const u = new URL(input);
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password)
    throw Error('Use an HTTP(S) address without credentials.');
  return u.href;
}

// Evaluated in the target page. Return only serializable diagnostics.
function measure() {
  const width = document.documentElement.clientWidth;
  const excess = Math.max(0, document.documentElement.scrollWidth - width);
  const suspects = [];
  if (excess > 1) {
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (
        !r.height ||
        r.right <= width + 1 ||
        r.left >= width ||
        getComputedStyle(el).visibility === 'hidden'
      )
        continue;
      if (
        el.parentElement?.getBoundingClientRect().right >= r.right - 0.5 &&
        el.parentElement !== document.body
      )
        continue;
      const selector = el.id
        ? '#' + CSS.escape(el.id)
        : el.localName +
          [...el.classList]
            .slice(0, 2)
            .map((c) => '.' + CSS.escape(c))
            .join('');
      suspects.push({ selector, overflow: Math.round(r.right - width), top: Math.round(r.top) });
      if (suspects.length === 6) break;
    }
  }
  const controls = [];
  for (const el of document.querySelectorAll(
    'button,a[href],input:not([type="hidden"]),select,textarea,[role="button"]',
  )) {
    const r = el.getBoundingClientRect();
    if (
      r.width <= 0 ||
      r.height <= 0 ||
      r.bottom <= 0 ||
      r.top >= innerHeight ||
      r.right <= 0 ||
      r.left >= width
    )
      continue;
    const style = getComputedStyle(el);
    if (
      style.visibility !== 'visible' ||
      style.opacity === '0' ||
      style.pointerEvents === 'none' ||
      el.disabled
    )
      continue;
    const small = r.width < 24 || r.height < 24;
    const clipped =
      el.clientWidth > 0 &&
      el.scrollWidth > el.clientWidth + 1 &&
      ['hidden', 'clip'].includes(style.overflowX) &&
      !['INPUT', 'TEXTAREA'].includes(el.tagName);
    if (!small && !clipped) continue;
    controls.push({
      issue: clipped ? 'clipped label' : 'small target',
      element: el.id ? '#' + CSS.escape(el.id) : el.localName,
      label: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 72),
      x: Math.round(r.x),
      y: Math.round(r.y),
      width: Math.round(r.width),
      height: Math.round(r.height),
    });
    if (controls.length >= 6) break;
  }
  return { width, excess, suspects, controls };
}

async function settle(page) {
  await page.evaluate(async () => {
    await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1200))]);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
}

export class Web {
  constructor(browser, spec, engine) {
    this.browser = browser;
    this.spec = spec;
    this.id = spec.id;
    this.runtime = engine;
    this.logs = [];
  }
  async open(url) {
    await this.close();
    this.logs = [];
    const { width, height } = this.spec;
    this.context = await this.browser.newContext({
      viewport: { width, height },
      reducedMotion: 'reduce',
      acceptDownloads: false,
      hasTouch: width < 800,
      colorScheme: 'light',
    });
    this.network = null;
    this.page = await this.context.newPage();
    this.page.setDefaultTimeout(5000);
    const log = (m) => {
      this.logs.push(String(m).slice(0, 300));
      this.logs = this.logs.slice(-6);
    };
    this.page.on('pageerror', (e) => log(e.message));
    this.page.on('console', (m) => {
      if (m.type() === 'error') log(m.text());
    });
    const response = await this.page.goto(webUrl(url), {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    if (response && !response.ok()) throw Error('HTTP ' + response.status());
  }
  async act(step) {
    const p = this.page;
    const target = () =>
      step.selector
        ? p.locator(step.selector)
        : step.role
          ? p.getByRole(step.role, { name: step.text, exact: true })
          : p.getByText(step.text, { exact: true });
    switch (step.action) {
      case 'simulate': {
        const v = step.value;
        if (v === 'rotate') {
          const { width, height } = p.viewportSize();
          return p.setViewportSize({ width: height, height: width });
        }
        if (v === 'light' || v === 'dark') return p.emulateMedia({ colorScheme: v });
        if (v === 'reduce-motion' || v === 'normal-motion')
          return p.emulateMedia({ reducedMotion: v === 'reduce-motion' ? 'reduce' : 'no-preference' });
        if (v === 'slow-3g') {
          if (this.runtime !== 'chromium') throw Error('Slow network simulation needs Chromium');
          await this.context.setOffline(false);
          this.network ??= await this.context.newCDPSession(p);
          await this.network.send('Network.enable');
          return this.network.send('Network.emulateNetworkConditions', {
            offline: false,
            latency: 400,
            downloadThroughput: 50000,
            uploadThroughput: 50000,
          });
        }
        if (v === 'online' || v === 'offline') {
          if (this.network)
            await this.network.send('Network.emulateNetworkConditions', {
              offline: false,
              latency: 0,
              downloadThroughput: -1,
              uploadThroughput: -1,
            });
          return this.context.setOffline(v === 'offline');
        }
        throw Error('Unsupported web condition');
      }
      case 'click':
        return target().click();
      case 'fill':
        return (step.selector || step.role ? target() : p.getByLabel(step.text, { exact: true })).fill(
          step.value,
        );
      case 'expect':
        if (step.value !== undefined) throw Error('Field value checks require iOS AXe');
        return target().waitFor({ state: 'visible' });
      case 'type':
        return p.keyboard.insertText(step.value);
      case 'wait':
        return step.ms ? p.waitForTimeout(step.ms) : settle(p);
      case 'back':
        return p.goBack();
      case 'key':
        return p.keyboard.press(step.value);
      case 'scroll':
        if (step.distance) await p.mouse.move(step.x, step.y);
        return p.mouse.wheel(0, (step.value === 'up' ? -1 : 1) * (step.distance ?? 500));
      case 'tap':
        return p.mouse.click(step.x, step.y);
      case 'inspect':
        return;
      default:
        throw Error('Unsupported web action');
    }
  }
  async read(live = false) {
    const p = this.page;
    if (!live) await settle(p);
    const metrics = await p.evaluate(measure);
    const tree = (await p.locator('body').ariaSnapshot({ timeout: 4000 })).slice(0, 16000);
    return {
      ...this.spec,
      ...p.viewportSize(),
      runtime: this.runtime,
      url: p.url(),
      title: await p.title(),
      metrics,
      logs: [...this.logs],
      tree,
      image: (await p.screenshot({ animations: live ? 'allow' : 'disabled', timeout: 12000 })).toString(
        'base64',
      ),
    };
  }
  async scan({ from = 320, to = 480, step = 16, recheck = [] }) {
    const p = this.page,
      original = p.viewportSize(),
      height = original.height,
      samples = new Map();
    async function check(width) {
      if (!samples.has(width)) {
        if (samples.size >= 100) throw Error('Too many transitions. Narrow the scan range.');
        await p.setViewportSize({ width, height });
        await settle(p);
        samples.set(width, await p.evaluate(measure));
      }
      return samples.get(width).excess > 1;
    }
    const edges = [];
    try {
      let low = from,
        prev = await check(low);
      while (low < to) {
        const high = Math.min(to, low + step);
        const state = await check(high);
        if (state !== prev) {
          let a = low,
            b = high;
          while (b - a > 1) {
            const mid = Math.floor((a + b) / 2);
            if ((await check(mid)) === prev) a = mid;
            else b = mid;
          }
          edges.push({ last: a, first: b, overflow: state });
        }
        low = high;
        prev = state;
      }
      // A fix can move a boundary off the original sampling grid.
      for (const width of recheck) await check(width);
      const measurements = [...samples.values()].sort((a, b) => a.width - b.width);
      return { id: this.id, from, to, step, edges, measurements };
    } finally {
      await p.setViewportSize(original);
    }
  }
  async close() {
    this.stopStream?.();
    await this.context?.close();
  }
}
