import { nativePermission, unavailable } from './permissions.js';
import { environmentWarning, nativeEnvironment } from './environment.js';
import { IOSReader } from './ios-session.js';
import { axe, observe, interact, executable } from './ios.js';
import { setTimeout as wait } from 'node:timers/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../../bin/agent-device.mjs', import.meta.resolve('agent-device')));
export async function driver(args) {
  try {
    const r = await promisify(execFile)(process.execPath, [cli, ...args], {
      timeout: 180000,
      maxBuffer: 2 ** 22,
    });
    return r.stdout.trim();
  } catch (e) {
    throw Error((e.stderr || e.stdout || 'Device command timed out').slice(0, 600));
  }
}

export function androidNodes(raw) {
  const data = JSON.parse(raw);
  const nodes = data.data?.nodes ?? data.nodes;
  if (!Array.isArray(nodes)) throw Error('No Android snapshot nodes');
  return nodes.map(
    ({
      ref,
      kind,
      role,
      label,
      text,
      contentDescription,
      placeholder,
      identifier,
      rect,
      enabled,
      focused,
      selected,
      checked,
    }) => ({
      ref,
      role: kind ?? role,
      label: label || text || contentDescription,
      placeholder,
      id: identifier,
      frame: rect,
      enabled,
      focused,
      selected,
      checked,
    }),
  );
}
function screenNodes(raw) {
  const nodes = androidNodes(raw);
  // Full snapshots can include a clock and notification icons above the app.
  const bar = nodes.find((n) => n.id === 'com.android.systemui:id/clock')?.frame;
  if (!bar?.height || bar.y > 2) return nodes;
  return nodes.filter(
    (n) =>
      !n.frame || !['image', 'text'].includes(n.role) || n.frame.y + n.frame.height > bar.y + bar.height,
  );
}

export function smallTargets(nodes, density, minimum, unit) {
  if (!density) return [];
  return nodes
    .filter(
      (n) =>
        n.frame?.width > 0 &&
        n.frame.height > 0 &&
        n.enabled !== false &&
        /button|tab$|radio|checkbox|link|switch|text.?field|edittext|menuitem/i.test(n.role) &&
        Math.min(n.frame.width, n.frame.height) < minimum * density,
    )
    .slice(0, 24)
    .map((n) => ({
      label: n.label || n.id || n.role,
      width: Math.round(n.frame.width / density),
      height: Math.round(n.frame.height / density),
      unit,
      minimum,
      frame: n.frame,
    }));
}
export class Native {
  constructor(config, execute = driver) {
    const match = /^(ios|ios-axe|ios-preview|android):([\w.:-]+):([\w.-]+)$/.exec(config);
    if (!match) throw Error('Expected ios:UDID:bundle.id or android:serial:package.name');
    const [, platform, device, app] = match;
    if (device.startsWith('-')) throw Error('Invalid device');
    this.preview = platform === 'ios-preview';
    if (platform === 'ios-axe') {
      const reader = new IOSReader(device);
      this.axe = async (...args) => {
        if (args[0] === 'describe-ui') {
          const result = await reader.tree(args.includes('--web'));
          if (result) return result;
        }
        return axe(...args, '--udid', device);
      };
      this.axe.reader = reader;
      this.copy = async (text) => {
        const result = promisify(execFile)(
          executable,
          ['clipboard', 'copy', '--stdin', '--udid', device],
          { timeout: 15000 },
        );
        result.child.stdin.on('error', () => {});
        result.child.stdin.end(text, 'utf8');
        await result;
      };
    }
    this.id = this.preview || this.axe ? 'ios' : platform;
    if (app.startsWith('-')) throw Error('Invalid app');
    this.sim = async (...args) => {
      try {
        return await promisify(execFile)('xcrun', ['simctl', ...args], {
          timeout: args[0] === 'launch' ? 120000 : 60000,
        });
      } catch (error) {
        if (error.killed)
          throw Error(
            'Simulator ' + args[0] + ' timed out. Check that the app is running and responsive.',
          );
        throw error;
      }
    };
    this.device = device;
    this.adb = (...args) =>
      promisify(execFile)('adb', ['-s', device, 'shell', ...args], { timeout: 10000 });
    this.app = app;
    this.flags = [
      '--platform',
      platform,
      platform === 'ios' ? '--udid' : '--serial',
      device,
      '--session',
      'screenlab-' + process.pid + '-' + platform,
    ];
    this.call = async (...args) => {
      if (execute !== driver) return execute([...args, ...this.flags]);
      this.stateDir ??= await mkdtemp(join(tmpdir(), 'screenlab-driver-'));
      return execute([...args, ...this.flags, '--state-dir', this.stateDir]);
    };
  }
  // Query only this simulator and the selected bundle's microphone record.
  async authorization() {
    if (this.id !== 'ios' || !/^[a-zA-Z0-9_.-]+$/.test(this.app)) return 'unknown';
    const list = JSON.parse((await this.sim('list', 'devices', '--json')).stdout);
    const data = Object.values(list.devices)
      .flat()
      .find((d) => d.udid === this.device)?.dataPath;
    if (!data) return 'unknown';
    const query =
      "SELECT auth_value FROM access WHERE service='kTCCServiceMicrophone' AND client_type=0 AND client='" +
      this.app +
      "'";
    const { stdout } = await promisify(execFile)(
      'sqlite3',
      ['-readonly', join(data, 'Library', 'TCC', 'TCC.db'), query],
      { timeout: 3000 },
    );
    return { 0: 'denied', 2: 'granted', '': 'prompt' }[stdout.trim()] ?? 'unknown';
  }
  async open(_url, replay = false) {
    this.firstFrame = true;
    if (this.axe) {
      await this.sim(
        'launch',
        ...(replay ? ['--terminate-running-process'] : []),
        this.device,
        this.app,
      );
      this.starting = true;
      return;
    }
    if (this.preview) {
      await this.sim(
        'launch',
        ...(replay ? ['--terminate-running-process'] : []),
        this.device,
        this.app,
      );
      return wait(1000);
    }
    await this.call('open', this.app, '--relaunch', '--no-snapshot');
    this.opened = true;
  }
  async act(s) {
    if (this.preview && s.action !== 'inspect') throw Error('iOS preview is view only');
    if (s.paste) {
      if (!this.axe) unavailable('paste requires AXe on an iOS simulator');
      await this.copy(s.value);
      if (s.clear) await this.axe('key-combo', '--modifiers', '227', '--key', '4');
      await this.axe('key-combo', '--modifiers', '227', '--key', '25');
      this.settle = true;
      return { inputMethod: 'simulator paste' };
    }
    if (s.action === 'permission') return nativePermission(this, s);
    if (['pick', 'dialog', 'file'].includes(s.action)) {
      if (s.value !== undefined)
        unavailable('open the system picker and select one visible item by its exact label');
      await this.act({ ...s, action: 'click' });
      return { inputMethod: 'visible control' };
    }
    if (s.action === 'date') {
      await this.act({ ...s, action: 'fill', clear: true });
      return { inputMethod: 'editable date' };
    }
    if (s.action === 'expect' && s.value !== undefined && !this.axe)
      throw Error('Field value checks require iOS AXe');
    if (s.action === 'wait' && s.ms) return wait(s.ms);
    if (this.axe) {
      if (s.action === 'wait') {
        this.stable = true;
        return;
      }
      let observation;
      try {
        observation = await interact(this.axe, s, this.hybrid);
      } catch (e) {
        if (
          s.action === 'simulate' &&
          ['normal-motion', 'reduce-motion'].includes(s.value) &&
          /devicectl|Xcode 27/i.test(e.message)
        )
          unavailable(
            'devicectl cannot change motion on this runtime. Change it in Accessibility settings and refresh.',
          );
        const fallback = new Map([
          ['light', ['appearance', 'light']],
          ['dark', ['appearance', 'dark']],
          ['large-text', ['content_size', 'accessibility-large']],
          ['default-text', ['content_size', 'large']],
        ]).get(s.value);
        if (
          s.action !== 'simulate' ||
          !fallback ||
          !/does not support.*appearance|Xcode 27 or later/i.test(e.message)
        )
          throw e;
        await this.sim('ui', this.device, ...fallback);
      }
      this.settle = !['inspect', 'expect'].includes(s.action);
      if (s.action === 'expect') return observation;
      return;
    }
    this.settle = !['inspect', 'expect', 'wait'].includes(s.action);
    if (this.id === 'android') {
      if (s.action === 'wait') return this.untilStable();
      if (s.action === 'type' && !s.value.startsWith('-')) return this.call('type', s.value);
      if (['home', 'back'].includes(s.action)) return this.call(s.action);
      if (s.action === 'key') {
        const key = { enter: '66', return: '66', delete: '67', backspace: '67' }[s.value.toLowerCase()];
        if (typeof key === 'string') return this.adb('input', 'keyevent', key);
      }
      if (['drag', 'swipe'].includes(s.action) || (s.action === 'scroll' && s.distance)) {
        const end = s.action === 'scroll' ? s.y + (s.value === 'down' ? -1 : 1) * s.distance : s.endY;
        if (end < 0) throw Error('Scroll ends outside screen');
        this.afterScroll = true;
        return this.adb(
          'input',
          s.action === 'drag' ? 'draganddrop' : 'swipe',
          ...[s.x, s.y, s.endX ?? s.x, end, s.ms ?? 350].map(String),
        );
      }
    }
    if (s.action === 'simulate' && this.id === 'android' && /^emulator-\d+$/.test(this.device)) {
      if (['reduce-motion', 'normal-motion'].includes(s.value)) {
        const scale = s.value === 'reduce-motion' ? '0' : '1';
        for (const key of [
          'window_animation_scale',
          'transition_animation_scale',
          'animator_duration_scale',
        ]) {
          await this.adb('settings', 'put', 'global', key, scale);
          const result = (await this.adb('settings', 'get', 'global', key)).stdout.trim();
          if (!result || Number(result) !== Number(scale))
            throw Error('Not testable here: Android did not confirm ' + key);
        }
        return;
      }
      const args = {
        light: ['cmd', 'uimode', 'night', 'no'],
        dark: ['cmd', 'uimode', 'night', 'yes'],
        'large-text': ['settings', 'put', 'system', 'font_scale', '1.5'],
        'default-text': ['settings', 'put', 'system', 'font_scale', '1'],
      }[s.value];
      if (!args) throw Error('Unsupported Android condition');
      await this.adb(...args);
      await wait(900);
      return;
    }
    const target = s.selector || 'label=' + JSON.stringify(s.text);
    if (target.startsWith('-') || s.value?.startsWith('-'))
      throw Error('Leading dash unsupported on native targets');
    // Android WebView inputs often expose only a placeholder, which is not a selector key.
    // When the label misses, act on the one element whose placeholder matches instead.
    const byLabel = async (...args) => {
      try {
        return await this.call(...args);
      } catch (e) {
        if (this.id !== 'android' || s.selector || !/did not match/i.test(e.message)) throw e;
        const ref = await this.placeholder(s.text);
        if (!ref) throw e;
        return this.call(args[0], '@' + ref, ...args.slice(2));
      }
    };
    if (
      this.id === 'android' &&
      !s.selector &&
      ['click', 'fill', 'expect'].includes(s.action) &&
      (s.role || s.index !== undefined || (s.action === 'click' && this.afterScroll))
    ) {
      const resolve = async () => {
        const nodes = androidNodes(await this.call('snapshot', '-i', '--json'));
        const hits = nodes.filter(
          (n) =>
            (n.label === s.text || (!n.label && n.placeholder === s.text)) &&
            n.ref &&
            n.enabled !== false &&
            (!s.role || s.role === n.role),
        );
        const hit = hits[s.index ?? 0];
        if (!hit || (s.index == null && hits.length !== 1) || !hit.frame)
          throw Error(
            'Android matched ' +
              hits.length +
              ' eligible controls. Check role or choose a zero-based index.',
          );
        return hit;
      };
      let before = await resolve();
      for (let i = 0; i < 3; i++) {
        await wait(140);
        const next = await resolve();
        if (
          before.role === next.role &&
          before.id === next.id &&
          JSON.stringify(before.frame) === JSON.stringify(next.frame)
        ) {
          if (s.action === 'expect') return;
          const result =
            s.action === 'fill'
              ? await this.call('fill', '@' + next.ref, s.value, '--settle')
              : await this.call('press', '@' + next.ref, '--settle');
          this.afterScroll = false;
          return result;
        }
        before = next;
      }
      throw Error('Android target still moving. Wait for a stable screen before retrying.');
    }
    switch (s.action) {
      case 'click':
        return byLabel('press', target, '--settle');
      case 'fill':
        return byLabel('fill', target, s.value, '--settle');
      case 'expect':
        return this.call('wait', target, '5000');
      case 'scroll':
        if (this.id === 'android') this.afterScroll = true;
        return this.call('scroll', s.value, '--settle');
      case 'tap':
        return this.call('press', String(s.x), String(s.y), '--settle');
      case 'inspect':
        return;
      default:
        throw Error('Unsupported native action');
    }
  }

  // Screen stopped changing: two identical raw frames in a row, within 5 seconds.
  async untilStable(frame = () => this.frame(), limit = 5000, gap = 150) {
    const until = performance.now() + limit;
    let previous = await frame();
    while (performance.now() < until) {
      await wait(gap);
      const next = await frame();
      if (next.equals(previous)) return;
      previous = next;
    }
    throw Error('Screen did not stabilize within ' + limit / 1000 + ' seconds');
  }
  async frame() {
    const { stdout } = await promisify(execFile)('adb', ['-s', this.device, 'exec-out', 'screencap'], {
      encoding: 'buffer',
      timeout: 10000,
      maxBuffer: 64 * 1024 * 1024,
    });
    return stdout;
  }
  async placeholder(text) {
    const want = text.trim().toLowerCase();
    const matches = [];
    (function walk(n) {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!n || typeof n !== 'object') return;
      if (n.ref && typeof n.placeholder === 'string' && n.placeholder.trim().toLowerCase() === want)
        matches.push(n.ref);
      Object.values(n).forEach((v) => typeof v === 'object' && walk(v));
    })(JSON.parse(await this.call('snapshot', '-i', '--json')));
    return matches.length === 1 ? matches[0] : undefined;
  }
  async inspect(progress) {
    for (let attempt = 0; ; attempt++) {
      try {
        const result = await observe(this.axe, this.hybrid);
        // On replay, the native shell can become ready before WebKit loads its controls.
        if (this.starting && attempt < 5 && (!result.items.length || (this.hybrid && result.warning))) {
          progress(this.hybrid ? 'Waiting for web controls…' : 'Waiting for iOS accessibility…');
          await wait(250 * (attempt + 1));
          continue;
        }
        this.hybrid = result.web;
        this.starting = false;
        return result;
      } catch (e) {
        if (
          !this.starting ||
          !/translation object|invisible|not ready|observationFailed|no elements/i.test(e.message)
        )
          throw e;
        if (attempt === 9) throw Error('App may still be launching. Retry with refresh. ' + e.message);
        progress('App may still be launching, retrying iOS capture…');
        await wait(Math.min(800, 150 * (attempt + 1)));
      }
    }
  }
  async read(live = false, detail, progress = () => {}, observation) {
    const start = performance.now(),
      timings = {};
    async function measure(name, fn) {
      const t = performance.now();
      try {
        return await fn();
      } finally {
        timings[name] = Math.round(performance.now() - t);
      }
    }
    let captureSource;
    const tmp = await mkdtemp(join(tmpdir(), 'screenlab-'));
    try {
      const file = join(tmp, 'screen.png');
      if (this.axe && !this.logical) {
        const size = await measure('displayMs', () => this.axe('displays'));
        const match = /(\d+)\s*[×x]\s*(\d+)\s*pt/.exec(size);
        if (!match) throw Error('Unable to determine simulator point size');
        this.logical = { width: +match[1], height: +match[2] };
      }
      const capture = async () => {
        if (this.axe || this.preview) {
          if (await this.axe?.reader?.screenshot(file)) {
            const frame = await readFile(file).catch(() => null);
            if (frame?.length >= 24 && frame.toString('ascii', 1, 4) === 'PNG') {
              captureSource = 'axe';
              return frame;
            }
          }
          captureSource = 'simctl';
          await rm(file, { force: true });
          const screenshot = () => this.sim('io', this.device, 'screenshot', '--type=png', file);
          try {
            await screenshot();
          } catch (error) {
            if (
              !this.firstFrame ||
              timings.screenshotRetries ||
              !/Simulator io timed out/i.test(error.message)
            )
              throw error;
            timings.screenshotRetries = 1;
            progress('Simulator screenshot timed out. Retrying capture once…');
            await rm(file, { force: true });
            await screenshot();
          }
        } else
          await this.call('screenshot', file, ...(this.id === 'ios' ? ['--pixel-density', '1'] : []));
        const png = await readFile(file);
        if (png.toString('ascii', 1, 4) !== 'PNG') throw Error('Expected PNG capture');
        return png;
      };
      let png, tree, warning, targetHints;
      let settled;
      if (this.stable || this.settle) {
        settled = false;
        const strict = this.stable;
        this.stable = this.settle = false;
        await measure('settleMs', async () => {
          const until = performance.now() + (strict ? 5000 : 900);
          let previous = await capture();
          if (!strict && performance.now() >= until) {
            png = previous;
            return;
          }
          do {
            await wait(100);
            await rm(file, { force: true });
            png = await capture();
            if (previous.equals(png)) {
              settled = true;
              return;
            }
            previous = png;
          } while (performance.now() < until);
          if (strict) throw Error('Screen did not stabilize within 5 seconds');
        });
      }
      if (!this.preview && !['image', 'summary'].includes(detail)) {
        tree = await measure('treeMs', async () => {
          if (this.id === 'android') {
            // Interactive-only snapshots drop static results such as a permission refusal.
            const snapshot = () => this.call('snapshot', '--force-full', '--json');
            const raw = await snapshot();
            if (!raw.trim().startsWith('{')) return raw;
            let nodes = screenNodes(raw);
            if (nodes.length === 1 && nodes[0].role === 'webview') {
              timings.treeRetries = 1;
              await wait(250);
              nodes = screenNodes(await snapshot());
              if (!nodes.some((n) => n.role !== 'webview'))
                warning =
                  'Android WebView exposed no controls. Check the image and refresh before reporting missing content.';
              // The first frame can precede the recovered accessibility tree.
              png = undefined;
            }
            if (this.density === undefined) {
              const density = await this.adb('wm', 'density')
                .then((v) => v.stdout)
                .catch(() => null);
              this.density =
                Number(
                  density?.match(/Override density: (\d+)/)?.[1] ??
                    density?.match(/Physical density: (\d+)/)?.[1] ??
                    0,
                ) / 160;
            }
            targetHints = smallTargets(nodes, this.density, this.minTarget ?? 48, 'dp');
            return nodes.map((n) => JSON.stringify(n)).join('\n');
          }
          if (!this.axe) return this.call('snapshot', '-i', '--force-full');
          // Reuse only the observation that satisfied this exact assertion.
          const result = observation ?? (await this.inspect(progress));
          this.hybrid = result.web;
          warning = result.warning;
          targetHints = smallTargets(result.items, 1, this.minTarget ?? 44, 'pt');
          return result.items.map((row) => JSON.stringify(row)).join('\n');
        });
      }
      png ??= await measure('screenshotMs', capture);
      this.firstFrame = false;
      const width = png.readUInt32BE(16),
        height = png.readUInt32BE(20);
      if (this.logical && width > height !== this.logical.width > this.logical.height)
        this.logical = { width: this.logical.height, height: this.logical.width };
      const environment = await measure('environmentMs', () => nativeEnvironment(this, live));
      warning =
        [warning, environmentWarning(environment, settled)].filter(Boolean).join(' ') || undefined;
      timings.totalMs = Math.round(performance.now() - start);
      return {
        id: this.id,
        ...(this.preview ? { preview: true } : {}),
        runtime: this.preview ? 'iOS Simulator · view only' : this.id + ' · ' + this.device,
        title: this.app,
        warning,
        environment,
        settled,
        targetHints,
        timings,
        captureSource,
        imageWidth: width,
        imageHeight: height,
        scale: this.logical ? width / this.logical.width : 1,
        tree: tree?.slice(0, 16000),
        width,
        height,
        ...(this.id === 'android' && /^emulator-\d+$/.test(this.device) ? { emulator: true } : {}),
        ...this.logical,
        ...(this.axe ? { axe: true } : {}),
        image: png.toString('base64'),
      };
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  async close() {
    this.stopStream?.();
    this.axe?.reader?.close();
    try {
      if (this.opened) await this.call('close');
    } finally {
      this.opened = false;
      if (this.stateDir) {
        const dir = this.stateDir;
        await driver(['daemon', 'stop', '--state-dir', dir]);
        this.stateDir = null;
        await rm(dir, { recursive: true, force: true });
      }
    }
  }
}
