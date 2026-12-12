import { axe, rows, interact } from './ios.js';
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

export class Native {
  constructor(config, execute = driver) {
    const match = /^(ios|ios-axe|ios-preview|android):([\w.:-]+):([\w.-]+)$/.exec(config);
    if (!match) throw Error('Expected ios:UDID:bundle.id or android:serial:package.name');
    const [, platform, device, app] = match;
    if (device.startsWith('-')) throw Error('Invalid device');
    this.preview = platform === 'ios-preview';
    this.axe = platform === 'ios-axe' ? (...args) => axe(...args, '--udid', device) : null;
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
    this.call = (...args) => execute([...args, ...this.flags]);
  }
  async open(_url, replay = false) {
    if (this.axe) {
      await this.sim(
        'launch',
        ...(replay ? ['--terminate-running-process'] : []),
        this.device,
        this.app,
      );
      await wait(1800);
      return;
    }
    if (this.preview) {
      await this.sim('launch', this.device, this.app);
      return wait(1000);
    }
    await this.call('open', this.app, '--relaunch', '--no-snapshot');
    this.opened = true;
  }
  async act(s) {
    if (this.preview && s.action !== 'inspect') throw Error('iOS preview is view only');
    if (this.axe) return interact(this.axe, s);
    if (s.action === 'simulate' && this.id === 'android' && /^emulator-\d+$/.test(this.device)) {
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
    switch (s.action) {
      case 'click':
        return this.call('press', target, '--settle');
      case 'fill':
        return this.call('fill', target, s.value, '--settle');
      case 'expect':
        return this.call('wait', target, '5000');
      case 'scroll':
        return this.call('scroll', s.value, '--settle');
      case 'tap':
        return this.call('press', String(s.x), String(s.y), '--settle');
      case 'inspect':
        return;
      default:
        throw Error('Unsupported native action');
    }
  }
  async read() {
    const tmp = await mkdtemp(join(tmpdir(), 'screenlab-'));
    try {
      const file = join(tmp, 'screen.png');
      let logical;
      if (this.axe) {
        const size = await this.axe('displays');
        const match = /(\d+)\s*[×x]\s*(\d+)\s*pt/.exec(size);
        if (!match) throw Error('Unable to determine simulator point size');
        logical = { width: Number(match[1]), height: Number(match[2]) };
      }
      const tree = this.axe
        ? rows(await this.axe('describe-ui', '--minimal-keys'))
            .map((row) => JSON.stringify(row))
            .join('\n')
        : this.preview
          ? ''
          : await this.call('snapshot', '-i', '--force-full');
      // Simulator press coordinates are logical points, ADB uses display pixels.
      if (this.axe) await this.axe('screenshot', '--output', file);
      else if (this.preview) await this.sim('io', this.device, 'screenshot', '--type=png', file);
      else await this.call('screenshot', file, ...(this.id === 'ios' ? ['--pixel-density', '1'] : []));
      const png = await readFile(file);
      if (png.toString('ascii', 1, 4) !== 'PNG') throw Error('Expected PNG capture');
      return {
        id: this.id,
        ...(this.preview ? { preview: true } : {}),
        runtime: this.preview ? 'iOS Simulator · view only' : this.id + ' · ' + this.device,
        title: this.app,
        tree: tree.slice(0, 16000),
        width: png.readUInt32BE(16),
        height: png.readUInt32BE(20),
        ...(this.id === 'android' && /^emulator-\d+$/.test(this.device) ? { emulator: true } : {}),
        ...logical,
        ...(this.axe ? { axe: true } : {}),
        image: png.toString('base64'),
      };
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  async close() {
    this.stopStream?.();
    if (this.opened) await this.call('close');
  }
}
