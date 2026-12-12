import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { existsSync } from 'node:fs';

const exec = promisify(execFile);
async function command(file, args) {
  const { stdout } = await exec(file, args, {
    timeout: 15000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
  return stdout;
}

export async function discover({
  platform = process.platform,
  env = process.env,
  run = command,
  exists = existsSync,
} = {}) {
  const ios = { devices: [], hint: '' },
    android = { devices: [], hint: '' };
  if (platform !== 'darwin') ios.hint = 'iOS Simulator needs a macOS host with Xcode.';
  else
    try {
      const raw = await run('xcrun', ['simctl', 'list', 'devices', 'available', '--json']);
      const runtimes = JSON.parse(raw).devices;
      for (const [runtime, list] of Object.entries(runtimes)) {
        if (!runtime.includes('.iOS-')) continue;
        for (const d of list) {
          if (d.isAvailable === false || !/^[a-zA-Z0-9-]+$/.test(d.udid)) continue;
          ios.devices.push({
            id: d.udid,
            name: d.name,
            runtime: runtime.split('.iOS-').pop().replaceAll('-', '.'),
            state: d.state,
            connected: d.state === 'Booted',
          });
        }
      }
      if (!ios.devices.some((d) => d.connected))
        ios.hint = ios.devices.length
          ? 'Boot a dedicated iOS Simulator in Xcode.'
          : 'Install an iOS Simulator runtime and create a test device in Xcode.';
    } catch {
      ios.hint = 'Could not list simulators. Check Xcode and xcrun simctl.';
    }
  const exe = platform === 'win32' ? 'adb.exe' : 'adb';
  const sdk = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT]
    .filter(Boolean)
    .map((root) => join(root, 'platform-tools', exe))
    .find((file) => exists(file));
  try {
    const output = await run(sdk || exe, ['devices']);
    for (const line of output.split(/\r?\n/)) {
      const row =
        /^([\w.][\w.:-]*)\s+(device|unauthorized|offline|recovery|bootloader|no permissions)\b/.exec(
          line,
        );
      if (row) android.devices.push({ id: row[1], state: row[2], connected: row[2] === 'device' });
    }
    if (!android.devices.some((d) => d.connected))
      android.hint = 'Start a test emulator and check its connection with adb devices.';
  } catch (e) {
    android.hint =
      e.code === 'ENOENT'
        ? 'Install Android SDK Platform-Tools and add adb to PATH.'
        : 'Could not list Android targets. Check adb devices.';
  }
  return { ios, android };
}
const clean = (s) => String(s).replace(/[\x00-\x1f\x7f-\x9f]/g, '');
export function describe(report) {
  const lines = ['Screenlab · native devices'];
  for (const [id, group] of Object.entries(report)) {
    lines.push('', id === 'ios' ? 'iOS Simulator' : 'Android · ADB');
    for (const d of group.devices) {
      lines.push('  ' + [d.name, d.runtime, d.id, d.state].filter(Boolean).map(clean).join(' · '));
      if (d.connected)
        lines.push(
          '    --native ' + id + ':' + d.id + ':' + (id === 'ios' ? 'BUNDLE_ID' : 'PACKAGE_NAME'),
        );
    }
    if (group.hint) lines.push('  ' + group.hint);
  }
  return lines.join('\n') + '\n\nConnection status only. App installation and control are unverified.';
}
