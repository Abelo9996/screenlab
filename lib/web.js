import { webPermission, unavailable } from './permissions.js';
import { webEnvironment, environmentWarning } from './environment.js';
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
function measure(minTarget) {
  const width = document.documentElement.clientWidth;
  const excess = Math.max(0, document.documentElement.scrollWidth - width);
  const suspects = [];
  let offscreen = 0;
  const blocked = (el) => !!el.closest('[inert],[aria-hidden="true"]');
  if (excess > 1) {
    for (const el of document.querySelectorAll('body *')) {
      if (blocked(el)) continue;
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
  const minimum = minTarget ?? (width < 800 ? 44 : 24);
  const controls = [],
    frames = [],
    truncated = [];
  for (const el of document.querySelectorAll(
    'button,a[href],input:not([type="hidden"]),select,textarea,[role="button"],[role="radio"],[role="tab"],[role="checkbox"],[role="switch"],[role="link"],[role="menuitem"]',
  )) {
    if (blocked(el)) continue;
    const r = el.getBoundingClientRect();
    if (
      r.height > 0 &&
      r.width > 0 &&
      (r.top >= innerHeight || r.bottom <= 0 || r.left >= width || r.right <= 0)
    )
      offscreen++;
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
    const small = r.width < minimum || r.height < minimum;
    if (frames.length < 80)
      frames.push({
        element: el.id ? '#' + CSS.escape(el.id) : el.localName,
        label: (
          el.getAttribute('aria-label') ||
          el.labels?.[0]?.textContent ||
          el.textContent ||
          el.placeholder ||
          ''
        )
          .trim()
          .slice(0, 72),
        x: Math.round(r.x),
        y: Math.round(r.y),
        width: Math.round(r.width),
        height: Math.round(r.height),
      });
    const clipped =
      el.clientWidth > 0 &&
      el.scrollWidth > el.clientWidth + 1 &&
      ['hidden', 'clip'].includes(style.overflowX) &&
      !['INPUT', 'TEXTAREA'].includes(el.tagName);
    if (controls.length >= 24 || (!small && !clipped)) continue;
    controls.push({
      issue: clipped ? 'clipped label' : 'small target',
      element: el.id ? '#' + CSS.escape(el.id) : el.localName,
      label: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 72),
      x: Math.round(r.x),
      y: Math.round(r.y),
      width: Math.round(r.width),
      height: Math.round(r.height),
    });
  }
  for (const el of document.querySelectorAll('body *')) {
    if (truncated.length >= 20) break;
    if (blocked(el)) continue;
    if (!el.clientWidth || !el.clientHeight || /^(INPUT|TEXTAREA|SELECT|SCRIPT|STYLE)$/.test(el.tagName))
      continue;
    const horizontal = el.scrollWidth > el.clientWidth + 1,
      vertical = el.scrollHeight > el.clientHeight + 1;
    if (!horizontal && !vertical) continue;
    const style = getComputedStyle(el);
    if (style.visibility !== 'visible' || style.opacity === '0') continue;
    const ellipsis =
      horizontal && style.textOverflow === 'ellipsis' && ['hidden', 'clip'].includes(style.overflowX);
    const clamp = vertical && parseInt(style.webkitLineClamp) > 0;
    if (!ellipsis && !clamp) continue;
    const { x, y, width: w, height: h } = el.getBoundingClientRect();
    if (y + h <= 0 || x + w <= 0 || y >= innerHeight || x >= width) continue;
    truncated.push({
      reason: clamp ? 'line clamp' : 'ellipsis',
      element: el.id ? '#' + CSS.escape(el.id) : el.localName,
      text: el.textContent.trim().slice(0, 72),
      x,
      y,
      width: w,
      height: h,
    });
  }
  return {
    width,
    excess,
    suspects,
    controls,
    minimum,
    frames,
    truncated,
    frameScope: 'viewport',
    offscreen,
    ...(!frames.length
      ? {
          framesNote: offscreen
            ? 'No eligible controls in the viewport. Scroll to inspect offscreen controls.'
            : 'No eligible controls visible in this viewport.',
        }
      : {}),
  };
}

async function settle(page, stable = false) {
  await page.evaluate(async () => {
    await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1200))]);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  if (stable)
    return page.evaluate(
      () =>
        new Promise((resolve) => {
          const begin = performance.now();
          let changed = begin;
          const observer = new MutationObserver(() => (changed = performance.now()));
          observer.observe(document, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
          });
          const timer = setInterval(() => {
            const now = performance.now();
            if (
              now - begin < 1800 &&
              (now - changed < 220 ||
                document.querySelector('[aria-busy="true"]') ||
                document
                  .getAnimations()
                  .some(
                    (a) =>
                      a.playState === 'running' && Number.isFinite(a.effect?.getTiming().iterations),
                  ))
            )
              return;
            clearInterval(timer);
            observer.disconnect();
            resolve(now - begin < 1800);
          }, 40);
        }),
    );
}

async function resolveTarget(page, s) {
  const active = page.locator('*:not([inert], [inert] *, [aria-hidden="true"], [aria-hidden="true"] *)');
  if (s.selector) return page.locator(s.selector).and(active);
  const opts = { name: s.text, exact: true };
  if (s.role) return page.getByRole(s.role, opts).and(active);
  const fill = ['fill', 'pick', 'file', 'date'].includes(s.action);
  const roles = fill
    ? ['textbox', 'searchbox', 'combobox', 'spinbutton']
    : [
        'button',
        'link',
        'radio',
        'tab',
        'checkbox',
        'switch',
        'menuitem',
        'option',
        'heading',
        'textbox',
      ];
  let named = page.getByRole(roles[0], opts);
  for (const role of roles.slice(1)) named = named.or(page.getByRole(role, opts));
  named = named.and(active).filter({ visible: true });
  const fallback = (
    fill ? page.getByLabel(s.text, { exact: true }) : page.getByText(s.text, { exact: true })
  )
    .and(active)
    .filter({ visible: true });
  await named.or(fallback).first().waitFor({ state: 'visible' });
  return (await named.count()) ? named : fallback;
}

// Read the largest independent active subtrees. Never toggle accessibility
// attributes on the app or expose inert controls from a background layer.
async function activeTree(page) {
  if (!(await page.locator('[inert]').count()))
    return page.locator('body').ariaSnapshot({ timeout: 4000 });
  const roots = page
    .locator('body:has([inert]) > *, body *:has([inert]) > *')
    .and(
      page.locator('*:not([inert],[inert] *,:has([inert]),[aria-hidden="true"],[aria-hidden="true"] *)'),
    )
    .filter({ visible: true });
  const list = await roots.all();
  const parts = await Promise.all(list.slice(0, 48).map((node) => node.ariaSnapshot({ timeout: 1500 })));
  return parts.join('\n');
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
    this.pendingSettle = !['inspect', 'wait', 'expect'].includes(step.action);
    switch (step.action) {
      case 'permission':
        return webPermission(this, step);
      case 'pick': {
        const field = await resolveTarget(p, step);
        if (step.value === undefined) return field.click();
        await field.selectOption({ label: step.value });
        return { inputMethod: 'select' };
      }
      case 'file': {
        if (!step.value) unavailable('web uploads require a generated .txt fixture name');
        const field = await resolveTarget(p, step);
        await field.setInputFiles({
          name: step.value,
          mimeType: 'text/plain',
          buffer: Buffer.from('Screenlab upload test'),
        });
        return { inputMethod: 'generated fixture' };
      }
      case 'date': {
        const field = await resolveTarget(p, step);
        await field.fill(step.value);
        if ((await field.inputValue()) !== step.value) throw Error('Date did not persist');
        return { inputMethod: 'editable date' };
      }
      case 'dialog':
        return (await resolveTarget(p, step)).click();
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
        return (await this.point(await resolveTarget(p, step))).click();
      case 'fill':
        return (await this.point(await resolveTarget(p, step))).fill(step.value);
      case 'expect':
        if (step.value !== undefined) throw Error('Field value checks require iOS AXe');
        return (await resolveTarget(p, step))
          .filter({ visible: true })
          .first()
          .waitFor({ state: 'visible' });
      case 'type':
        return p.keyboard.insertText(step.value);
      case 'wait':
        if (step.ms) return p.waitForTimeout(step.ms);
        if (!(await settle(p, true))) throw Error('Screen did not stabilize before the browser deadline.');
        return;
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
  // Tells the live view which control is about to be used.
  async point(target) {
    if (!this.aim) return target;
    const box = await target.boundingBox({ timeout: 400 }).catch(() => null);
    const { width, height } = this.page.viewportSize();
    this.aim(box ? { x: (box.x + box.width / 2) / width, y: (box.y + box.height / 2) / height } : undefined);
    return target;
  }
  async read(live = false) {
    const p = this.page;
    const settled = live ? undefined : await settle(p, this.pendingSettle);
    const environment = await webEnvironment(this);
    this.pendingSettle = false;
    const metrics = await p.evaluate(measure, this.minTarget);
    const tree = (
      (await activeTree(p)) +
      '\n' +
      metrics.frames.map((f) => JSON.stringify(f)).join('\n')
    ).slice(0, 16000);
    return {
      ...this.spec,
      environment,
      settled,
      warning: environmentWarning(environment, settled),
      ...p.viewportSize(),
      runtime: this.runtime,
      url: p.url(),
      title: await p.title(),
      metrics,
      logs: [...this.logs],
      tree,
      image: (
        await p.screenshot({
          animations: live || environment.motion === 'normal' ? 'allow' : 'disabled',
          timeout: 12000,
        })
      ).toString('base64'),
    };
  }
  async scan({ from = 320, to = 480, step = 16, recheck = [] }) {
    const p = this.page,
      original = p.viewportSize(),
      height = original.height,
      samples = new Map();
    const check = async (width) => {
      if (!samples.has(width)) {
        if (samples.size >= 100) throw Error('Too many transitions. Narrow the scan range.');
        await p.setViewportSize({ width, height });
        await settle(p);
        samples.set(width, await p.evaluate(measure, this.minTarget));
      }
      return samples.get(width).excess > 1;
    };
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
