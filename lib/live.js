import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { spawn, execFile } from 'node:child_process';
import { executable } from './ios.js';

// Every screen, the agent's input and workspace changes share one response, because a browser
// allows only six connections per host. Each line is one JSON message.

const START = Buffer.from([0, 0, 1]);
// Groups an H.264 byte stream into frames. Parameter sets travel with the key frame they describe.
export class Frames {
  constructor(emit) {
    this.emit = emit;
    this.buffer = Buffer.alloc(0);
    this.head = [];
  }
  push(chunk) {
    clearTimeout(this.timer);
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    let from = this.buffer.indexOf(START);
    for (;;) {
      const next = from < 0 ? -1 : this.buffer.indexOf(START, from + 3);
      if (next < 0) break;
      this.unit(this.buffer.subarray(from, next));
      from = next;
    }
    if (from > 0) this.buffer = this.buffer.subarray(from);
    // A still screen sends nothing more, so do not hold its last frame waiting for the next one.
    this.timer = setTimeout(() => this.flush(), 24);
  }
  flush() {
    const from = this.buffer.indexOf(START);
    if (from >= 0 && this.buffer.length > from + 4) this.unit(this.buffer.subarray(from));
    this.buffer = Buffer.alloc(0);
  }
  unit(nal) {
    const type = nal[3] & 31;
    const body = Buffer.concat([Buffer.from([0]), nal]);
    if (type === 7) this.head = [body];
    else if (type === 8) this.head.push(body);
    else if (type === 5) this.emit(Buffer.concat([...this.head, body]), true);
    else if (type === 1) this.emit(body, false);
  }
  close() {
    clearTimeout(this.timer);
  }
}

// Splits concatenated JPEGs.
export function jpegs(emit) {
  let pending = Buffer.alloc(0);
  return (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    let end;
    while ((end = pending.indexOf(Buffer.from([255, 217]))) >= 0) {
      const start = pending.indexOf(Buffer.from([255, 216]));
      if (start >= 0 && start < end) emit(pending.subarray(start, end + 2));
      pending = pending.subarray(end + 2);
    }
    if (pending.length > 16 * 1024 * 1024) pending = Buffer.alloc(0);
  };
}

async function web(device, out) {
  const cdp = await device.context.newCDPSession(device.page);
  let last = 0;
  cdp.on('Page.screencastFrame', async ({ sessionId, data }) => {
    out.image('jpeg', data);
    // Chromium sends the next frame only after this reply, which caps the rate at about 30 per second.
    const pause = 33 - (Date.now() - last);
    if (pause > 0) await wait(pause);
    last = Date.now();
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 75,
    maxWidth: 1600,
    maxHeight: 1600,
    everyNthFrame: 1,
  });
  return () => cdp.detach().catch(() => {});
}

function child(file, args, out, onData) {
  const run = spawn(file, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  run.stdout.on('data', onData);
  run.once('error', () => out.end());
  run.once('exit', () => out.end());
  return () => run.kill();
}

function ios(device, out) {
  let previous;
  const read = jpegs((jpeg) => {
    if (previous?.equals(jpeg)) return;
    previous = Buffer.from(jpeg);
    out.image('jpeg', previous.toString('base64'));
  });
  return child(
    executable,
    ['stream-video', '--format', 'ffmpeg', '--quality', '70', '--scale', '0.5', '--fps', '20', '--udid', device.device],
    out,
    read,
  );
}

export function recordSize(width, height, long = 1200) {
  const ratio = Math.min(1, long / Math.max(width, height));
  // Encoders need even dimensions, and many need multiples of 4.
  return [width, height].map((n) => Math.max(4, Math.round((n * ratio) / 4) * 4)).join('x');
}
function android(device, out, card) {
  const frames = new Frames((data, key) => out.image('h264', data.toString('base64'), key));
  const stop = child(
    'adb',
    [
      '-s',
      device.device,
      'exec-out',
      'screenrecord',
      '--output-format=h264',
      '--size',
      recordSize(card.width, card.height),
      '--bit-rate',
      '4000000',
      '-',
    ],
    out,
    (d) => frames.push(d),
  );
  return () => {
    frames.close();
    stop();
  };
}

// Slow but universal: Firefox, WebKit, view-only simulators and Android images without an encoder.
function pictures(device, out) {
  let on = true;
  (async () => {
    while (on) {
      try {
        if (device.page)
          out.image('jpeg', (await device.page.screenshot({ type: 'jpeg', quality: 75 })).toString('base64'));
        else if (device.id === 'android') {
          const { stdout } = await promisify(execFile)('adb', ['-s', device.device, 'exec-out', 'screencap', '-p'], {
            encoding: 'buffer',
            timeout: 12000,
            maxBuffer: 32 * 1024 * 1024,
          });
          if (stdout.toString('ascii', 1, 4) === 'PNG') out.image('png', stdout.toString('base64'));
        } else out.image('png', (await device.read(true, 'image')).image);
      } catch {
        await wait(1500);
      }
      await wait(250);
    }
  })();
  return () => (on = false);
}

const defaults = { web, ios, android, pictures };
export function pick(device, sources = defaults) {
  if (device.page) return device.runtime === 'chromium' ? sources.web : sources.pictures;
  if (device.poll) return sources.pictures;
  if (device.id === 'android') return sources.android;
  if (device.axe) return sources.ios;
  return sources.pictures;
}

export class Live {
  constructor(lab, status = () => ({}), sources = defaults) {
    this.lab = lab;
    this.status = status;
    this.sources = sources;
    this.clients = new Set();
    this.feeds = new Map();
    this.listener = (event) => this.event(event);
    lab.listeners.add(this.listener);
  }
  add(res) {
    const client = { res, wants: new Set() };
    this.clients.add(client);
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    res.flushHeaders();
    res.once('close', () => {
      this.clients.delete(client);
      // Keep sources warm across a page reload, then release the devices.
      if (!this.clients.size) this.idle = setTimeout(() => this.reconcile(), 2500);
    });
    clearTimeout(this.idle);
    this.write(client, { e: 'state', ...this.status() });
    for (const [device, feed] of this.feeds) this.replay(client, device.id, feed);
    this.reconcile();
    this.timer ??= setInterval(() => this.reconcile(), 400);
  }
  write(client, message) {
    client.res.write(JSON.stringify(message) + '\n');
  }
  send(message) {
    for (const client of this.clients) this.write(client, message);
  }
  event(event) {
    if (event.type === 'change') {
      if (this.queued) return;
      this.queued = setTimeout(() => {
        this.queued = null;
        this.send({ e: 'state', ...this.status() });
      }, 40);
    } else this.send({ e: event.type, ...event });
  }
  // A picture that arrives while a client is behind is dropped. Video resumes at a full frame.
  image(id, feed, kind, data, key = true) {
    if (kind === 'h264') {
      if (key) feed.group = [];
      feed.group.push([data, key]);
    } else feed.last = data;
    feed.kind = kind;
    feed.failures = 0;
    const line = JSON.stringify({ e: 'frame', id, kind, key, data }) + '\n';
    for (const client of this.clients) {
      if (client.res.writableLength > 3 * 1024 * 1024) {
        client.wants.add(id);
        continue;
      }
      if (client.wants.delete(id) && kind === 'h264' && !key) this.replay(client, id, feed);
      else client.res.write(line);
    }
    // A long run without a full frame would make joining slow, so ask the recorder for a new one.
    if (feed.group?.length > 900) feed.stop();
  }
  replay(client, id, feed) {
    if (feed.kind === 'h264')
      for (const [data, key] of feed.group) this.write(client, { e: 'frame', id, kind: 'h264', key, data });
    else if (feed.last) this.write(client, { e: 'frame', id, kind: feed.kind, key: true, data: feed.last });
  }
  reconcile() {
    const wanted = new Map();
    if (this.clients.size)
      for (const [i, device] of this.lab.sessions.entries()) {
        const card = this.lab.cards[i];
        if (!card?.width || this.lab.paused.has(device.id)) continue;
        if (device.spec && (!device.page || device.page.isClosed())) continue;
        // A reopened page or a rotated device needs a new source.
        wanted.set(device, [device.page, device.spec ? 0 : card.width > card.height, pick(device, this.sources)]);
      }
    for (const [device, feed] of this.feeds) {
      const next = wanted.get(device);
      if (next && next.every((v, i) => v === feed.key[i])) continue;
      this.feeds.delete(device);
      feed.stop();
    }
    for (const [device, key] of wanted) if (!this.feeds.has(device)) this.start(device, key);
    if (!this.clients.size) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
  start(device, key) {
    const card = this.lab.cards[this.lab.sessions.indexOf(device)];
    const feed = { key, failures: device.feedFailures ?? 0 };
    let ended = false,
      stop;
    const end = () => {
      if (ended) return;
      ended = true;
      stop?.();
      if (device.stopStream === end) delete device.stopStream;
      if (this.feeds.get(device) !== feed) return;
      // The recorder ends by itself every three minutes. Repeated ends without a picture mean
      // this device cannot stream, so take pictures instead.
      device.feedFailures = feed.kind ? 0 : feed.failures + 1;
      if (device.feedFailures >= 3) device.poll = true;
      setTimeout(() => {
        if (this.feeds.get(device) === feed) this.feeds.delete(device);
        this.reconcile();
      }, device.feedFailures * 600);
    };
    feed.stop = end;
    device.stopStream = end;
    this.feeds.set(device, feed);
    const out = {
      image: (kind, data, full) => !ended && this.image(device.id, feed, kind, data, full),
      end,
    };
    Promise.resolve()
      .then(() => key[2](device, out, card))
      .then(
        (fn) => {
          stop = fn;
          if (ended) stop?.();
        },
        () => end(),
      );
  }
  close() {
    this.lab.listeners.delete(this.listener);
    clearInterval(this.timer);
    clearTimeout(this.queued);
    clearTimeout(this.idle);
    for (const client of this.clients) client.res.end();
    this.clients.clear();
    this.reconcile();
  }
}
