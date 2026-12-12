import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { spawn, execFile } from 'node:child_process';
import { executable } from './ios.js';

// One focused video feed per workspace. Dropping a frame is cheaper than queuing stale video.
export async function stream(device, res) {
  let closed = false,
    cdp,
    blocked = false,
    last = 0,
    latest,
    queued;
  const children = [];
  const stop = new AbortController();
  function end() {
    if (closed) return;
    closed = true;
    if (device.stopStream === end) delete device.stopStream;
    stop.abort();
    clearTimeout(queued);
    for (const child of children) {
      child.kill();
    }
    if (cdp) cdp.detach().catch(() => {});
    res.end();
  }
  device.stopStream = end;
  res.once('close', end);
  function frame(jpeg) {
    if (closed || blocked) return;
    clearTimeout(queued);
    const delay = 90 - (Date.now() - last);
    if (delay > 0) {
      latest = jpeg;
      queued = setTimeout(() => frame(latest), delay);
      return;
    }
    last = Date.now();
    if (!res.write(jpeg + '\n')) {
      blocked = true;
      res.once('drain', () => (blocked = false));
    }
  }
  function start(file, args) {
    const child = spawn(file, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    children.push(child);
    child.once('error', end);
    child.once('exit', end);
    child.stdin.on('error', end);
    return child;
  }
  const timeout = setTimeout(() => {
    if (!last) end();
  }, 20000);
  timeout.unref();
  res.writeHead(200, { 'content-type': 'application/octet-stream' });
  res.flushHeaders();
  try {
    if (device.page && device.runtime === 'chromium') {
      cdp = await device.context.newCDPSession(device.page);
      if (closed) {
        await cdp.detach();
        return end;
      }
      cdp.on('Page.screencastFrame', ({ sessionId, data }) => {
        frame(data);
        cdp.send('Page.screencastFrameAck', { sessionId }).catch(end);
      });
      cdp.on('Disconnected', end);
      await cdp.send('Page.startScreencast', {
        format: 'jpeg',
        quality: 72,
        maxWidth: 1440,
        maxHeight: 1200,
        everyNthFrame: 1,
      });
    } else if (device.id === 'android' && device.device) {
      // Some images provide no hardware encoder. Use actual PNG frames over ADB.
      const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
      const adb = sdk && join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
      const pump = async () => {
        while (!closed) {
          if (!blocked) {
            const { stdout } = await promisify(execFile)(
              adb && existsSync(adb) ? adb : 'adb',
              ['-s', device.device, 'exec-out', 'screencap', '-p'],
              {
                encoding: 'buffer',
                signal: stop.signal,
                timeout: 12000,
                maxBuffer: 24 * 1024 * 1024,
                windowsHide: true,
              },
            );
            if (stdout.toString('ascii', 1, 4) !== 'PNG') throw Error('Invalid Android frame');
            frame(stdout.toString('base64'));
          }
          await wait(220);
        }
      };
      pump().catch(async (e) => {
        if (closed) return;
        if (process.env.GITHUB_ACTIONS)
          console.error('ADB stream unavailable', e.code, e.message.slice(0, 180));
        try {
          while (!closed) {
            const c = await device.read(true, 'image');
            frame(c.image);
            await wait(500);
          }
        } catch {
          end();
        }
      });
    } else if (device.axe) {
      const source = start(executable, [
        'stream-video',
        '--format',
        'ffmpeg',
        '--quality',
        '70',
        '--scale',
        '0.5',
        '--fps',
        '8',
        '--udid',
        device.device,
      ]);
      let pending = Buffer.alloc(0);
      source.stdout.on('data', (chunk) => {
        pending = Buffer.concat([pending, chunk]);
        if (pending.length > 8 * 1024 * 1024) return end();
        let marker;
        while ((marker = pending.indexOf(Buffer.from([255, 217]))) >= 0) {
          const start = pending.indexOf(Buffer.from([255, 216]));
          if (start >= 0 && start < marker)
            frame(pending.subarray(start, marker + 2).toString('base64'));
          pending = pending.subarray(marker + 2);
        }
      });
    } else end();
  } catch {
    end();
  }
  return end;
}
