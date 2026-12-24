import { release } from 'node:os';
import { pressure, iphones } from './ownership.js';
const unknown = 'unknown';
async function value(get) {
  try {
    const raw = (await get()).stdout.trim();
    return raw && raw !== 'null' ? raw : unknown;
  } catch {
    return unknown;
  }
}

export function renderer(raw) {
  const line = raw.split(/\r?\n/).find((s) => /^\s*GLES:/i.test(s)) ?? '';
  if (/swiftshader|llvmpipe|lavapipe|software|softpipe/i.test(line)) return 'software';
  if (/NVIDIA|Apple (M|A)\d|AMD |Intel\(R\)|Radeon/i.test(line)) return 'host';
  return unknown;
}
export function environmentWarning(env, settled) {
  return (
    [
      env.graphics === 'software'
        ? 'Software graphics can clip content. Verify on host graphics before reporting an app bug.'
        : null,
      env.appFocused === false
        ? env.foregroundPackage +
          ' has focus. Check for a system prompt or an app switch before continuing.'
        : null,
      env.load?.overloaded
        ? 'Host overloaded. Pause unused targets and repeat this capture after load falls.'
        : null,
      settled === false
        ? 'Stability unconfirmed. The screen may still be changing. Retry when stable.'
        : null,
    ]
      .filter(Boolean)
      .join(' ') || undefined
  );
}
export async function nativeEnvironment(d, live) {
  const load = pressure();
  if (live && d.lastEnvironment && performance.now() - d.environmentTime < 1500)
    return { ...d.lastEnvironment, load };
  const device = d.device;
  const env = {
    device,
    model: unknown,
    os: unknown,
    theme: unknown,
    textSize: unknown,
    motion: unknown,
    graphics: unknown,
    load,
  };
  if (d.id === 'ios') {
    if (!d.identity) {
      try {
        const list = JSON.parse((await d.sim('list', '--json')).stdout);
        const info = iphones(list).find((p) => p.id === device);
        if (info) d.identity = { model: info.model, os: info.os };
      } catch {}
    }
    Object.assign(env, d.identity);
    const query = (...args) => value(() => d.sim(...args));
    env.theme = await query('ui', device, 'appearance');
    env.textSize = await query('ui', device, 'content_size');
    const motion = await query(
      'spawn',
      device,
      'defaults',
      'read',
      'com.apple.Accessibility',
      'ReduceMotionEnabled',
    );
    env.motion = motion === '1' ? 'reduced' : motion === '0' ? 'normal' : unknown;
    env.graphics = 'simulator';
  } else {
    const query = (...args) => value(() => d.adb(...args));
    if (!d.identity) {
      const model = await query('getprop', 'ro.product.model');
      const version = await query('getprop', 'ro.build.version.release');
      const graphics = renderer(await query('dumpsys', 'SurfaceFlinger'));
      d.identity = { model, os: 'Android ' + version, graphics };
    }
    Object.assign(env, d.identity);
    env.textSize = await query('settings', 'get', 'system', 'font_scale');
    const theme = await query('cmd', 'uimode', 'night');
    env.theme = /\byes\b/i.test(theme) ? 'dark' : /\bno\b/i.test(theme) ? 'light' : unknown;
    // Defaults can be missing from the settings database. Inspect the active runtime.
    if (env.textSize === unknown) {
      const activity = await query('dumpsys', 'activity', 'settings');
      env.textSize = activity.match(/m(?:Global)?Configuration=\{(\d+(?:\.\d+)?)\s/)?.[1] ?? unknown;
    }
    let scale = await query('settings', 'get', 'global', 'animator_duration_scale');
    const needsDefaults = scale === unknown || env.textSize === unknown;
    const window = await query('dumpsys', 'window', needsDefaults ? '-a' : 'windows');
    // A picker or launcher may be visible even though the session still targets the original app.
    const focused = window.match(/^\s*mCurrentFocus=Window\{[^\n}]*?\bu\d+\s+([\w.]+)\//m)?.[1];
    if (focused) {
      env.foregroundPackage = focused;
      env.appFocused = focused === d.app;
    }
    if (needsDefaults) {
      if (env.textSize === unknown)
        env.textSize = window.match(/mGlobalConfiguration[=:]\s*\{(\d+(?:\.\d+)?)\s/)?.[1] ?? unknown;
      if (scale === unknown)
        scale = window.match(/mAnimatorDurationScale=(\d+(?:\.\d+)?)/)?.[1] ?? unknown;
    }
    env.motion = Number(scale) === 0 ? 'reduced' : Number(scale) > 0 ? 'normal' : unknown;
  }
  d.lastEnvironment = env;
  d.environmentTime = performance.now();
  return env;
}

const renderers = new WeakMap();
async function browserRenderer(d) {
  if (d.runtime !== 'chromium' || !d.browser?.newBrowserCDPSession) return unknown;
  if (renderers.has(d.browser)) return renderers.get(d.browser);
  let session;
  try {
    session = await d.browser.newBrowserCDPSession();
    const { gpu } = await session.send('SystemInfo.getInfo');
    const mode = renderer('GLES: ' + (gpu?.auxAttributes?.glRenderer ?? ''));
    renderers.set(d.browser, mode);
    return mode;
  } catch {
    return unknown;
  } finally {
    await session?.detach().catch(() => {});
  }
}
export async function webEnvironment(d) {
  const media = await d.page.evaluate(() => ({
    theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
    motion: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'normal',
    textSize: getComputedStyle(document.documentElement).fontSize,
  }));
  const { width, height } = d.page.viewportSize();
  return {
    device: d.id,
    model: d.runtime + ' ' + width + 'x' + height,
    os: process.platform + ' ' + release(),
    graphics: await browserRenderer(d),
    ...media,
    load: pressure(),
  };
}
