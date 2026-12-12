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
      timeout: 90000,
      maxBuffer: 2 ** 22,
    });
    return r.stdout.trim();
  } catch (e) {
    throw Error((e.stderr || e.stdout || 'Device command timed out').slice(0, 600));
  }
}

export class Native {
  constructor(config, execute = driver) {
    const match = /^(ios|android):([\w.:-]+):([\w.]+)$/.exec(config);
    if (!match) throw Error('Expected ios:UDID:bundle.id or android:serial:package.name');
    const [, platform, device, app] = match;
    if (device.startsWith('-')) throw Error('Invalid device');
    this.id = platform;
    this.device = device;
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
  async open() {
    await this.call('open', this.app, '--relaunch', '--no-snapshot');
    this.opened = true;
  }
  async act(s) {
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
      const tree = await this.call('snapshot', '-i');
      // Simulator press coordinates are logical points, ADB uses display pixels.
      await this.call('screenshot', file, ...(this.id === 'ios' ? ['--pixel-density', '1'] : []));
      const png = await readFile(file);
      if (png.toString('ascii', 1, 4) !== 'PNG') throw Error('Expected PNG capture');
      return {
        id: this.id,
        runtime: this.id + ' · ' + this.device,
        title: this.app,
        tree: tree.slice(0, 16000),
        width: png.readUInt32BE(16),
        height: png.readUInt32BE(20),
        image: png.toString('base64'),
      };
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  async close() {
    if (this.opened) await this.call('close');
  }
}
