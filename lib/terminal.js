import { PNG } from 'pngjs';
import { setTimeout as delay } from 'node:timers/promises';
import { send } from './server.js';

const plain = (value) => String(value).replace(/[^ -~]/g, ' ');
const clamp = (n, min, max) => Math.max(min, Math.min(max, Math.floor(n)));
const reset = '\x1b[0m';
function thumbnail(image, width, height, color) {
  const png = PNG.sync.read(Buffer.from(image, 'base64'));
  const scale = Math.min(width / png.width, (2 * height) / png.height);
  const w = Math.max(1, Math.round(png.width * scale));
  const h = Math.max(1, Math.round((png.height * scale) / 2));
  // Average each cell's upper and lower halves to retain thin text and edges.
  function sample(x, y) {
    const startX = Math.floor((x * png.width) / w),
      endX = Math.floor(((x + 1) * png.width) / w);
    const startY = Math.floor((y * png.height) / (2 * h)),
      endY = Math.floor(((y + 1) * png.height) / (2 * h));
    let r = 0,
      g = 0,
      b = 0,
      n = 0;
    for (let j = startY; j < Math.max(startY + 1, endY); j++) {
      for (let i = startX; i < Math.max(startX + 1, endX); i++) {
        const pos = 4 * (j * png.width + i);
        r += png.data[pos];
        g += png.data[pos + 1];
        b += png.data[pos + 2];
        n++;
      }
    }
    return [r, g, b].map((v) => Math.round(v / n));
  }
  return Array.from({ length: height }, (_, row) => {
    const y = row - Math.floor((height - h) / 2);
    if (y < 0 || y >= h) return ' '.repeat(width);
    let line = '',
      prev = '';
    for (let x = 0; x < w; x++) {
      const top = sample(x, 2 * y),
        bottom = sample(x, 2 * y + 1);
      if (color) {
        const code = '\x1b[38;2;' + top.join(';') + ';48;2;' + bottom.join(';') + 'm';
        line += (code === prev ? '' : code) + '▀';
        prev = code;
      } else {
        const lum = [...top, ...bottom].reduce((a, b) => a + b, 0) / 1530;
        line += '@%#*+=-:. '[Math.round(lum * 9)];
      }
    }
    const pad = Math.floor((width - w) / 2);
    return ' '.repeat(pad) + line + (color ? reset : '') + ' '.repeat(width - w - pad);
  });
}

// Pure renderer for host CLIs. Never clear the host screen or alter stdin here.
export function renderFrame(state, { columns = 100, rows = 30, color = false, target } = {}) {
  const width = clamp(columns, 1, 320),
    height = clamp(rows, 1, 100);
  const cards = state.cards.filter((c) => !target || c.id === target);
  if (!cards.length) return (target ? 'Unknown screen' : 'Open a URL in Screenlab').slice(0, width);
  const head =
    'Screenlab   /   ' +
    plain(state.engine) +
    '   /   ' +
    plain(state.history.at(-1)?.action || 'ready') +
    '   /   ' +
    plain(cards[0].title || '');
  const lines = [head.slice(0, width)];
  const size = Math.floor((width - 2 * (cards.length - 1)) / cards.length);
  if (size < 15 || height < 8) {
    for (const c of cards) lines.push((plain(c.id) + ' ' + status(c)).slice(0, width));
    return lines.slice(0, height).join('\n');
  }
  const panels = cards.map((c) => {
    const body = c.image
      ? thumbnail(c.image, size, height - 4, color)
      : Array(height - 4).fill(' '.repeat(size));
    const label = plain(c.id) + ' ' + (c.width ? plain(c.width) + 'x' + plain(c.height) : '');
    return [label.slice(0, size).padEnd(size), ...body, status(c).slice(0, size).padEnd(size)];
  });
  lines.push('-'.repeat(width));
  for (let i = 0; i < height - 2; i++) lines.push(panels.map((p) => p[i]).join('  '));
  return lines.join('\n');
}
function status(c) {
  if (c.error) return 'FAILED ' + plain(c.error);
  if (c.refreshError) return 'STALE · refresh failed';
  if (c.preview) return 'View only';
  if (!c.metrics) return 'Captured';
  return c.metrics.excess > 1 ? 'Overflow +' + plain(c.metrics.excess) + 'px' : 'Fits';
}
export function connectLab({ port = 4179 } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid port');
  const request = (input) => send(port, input);
  return {
    request,
    async frame(options) {
      return renderFrame(await request({ op: 'state' }), options);
    },
  };
}
export async function view({ port, target, watch, color }) {
  const { stdin, stdout } = process;
  const lab = connectLab({ port });
  const options = () => ({
    columns: (stdout.columns || 101) - 1,
    rows: (stdout.rows || 32) - 2,
    color,
    target,
  });
  if (!watch) {
    console.log(await lab.frame(options()));
    return;
  }
  if (!stdout.isTTY || !stdin.isTTY) throw Error('--watch requires an interactive terminal');
  let done = false,
    dirty = true,
    state;
  function key(s) {
    if (s === 'q' || s === '\x03') done = true;
    if (s === '0') target = undefined;
    else if (/^[1-8]$/.test(s) && state?.cards[+s - 1]) target = state.cards[+s - 1].id;
    dirty = true;
  }
  const resize = () => {
    dirty = true;
  };
  const stop = () => {
    done = true;
  };
  const wasRaw = stdin.isRaw;
  try {
    stdout.write('\x1b[?1049h\x1b[?25l');
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.on('data', key);
    stdout.on('resize', resize);
    process.on('SIGTERM', stop);
    while (!done) {
      const r = await lab.request({ op: 'poll' });
      if (!r.busy && r.revision !== state?.revision) {
        state = await lab.request({ op: 'state' });
        dirty = true;
      }
      if (dirty && state) {
        const opts = options();
        const footer = '1-8 focus   0 all   q exit   |   http://127.0.0.1:' + port;
        stdout.write('\x1b[H\x1b[2J' + renderFrame(state, opts) + '\n' + footer.slice(0, opts.columns));
        dirty = false;
      }
      await delay(500);
    }
  } finally {
    process.off('SIGTERM', stop);
    stdout.off('resize', resize);
    stdin.off('data', key);
    stdin.setRawMode(wasRaw);
    stdin.pause();
    stdout.write(reset + '\x1b[?25h\x1b[?1049l');
  }
}

// Let a host own its session without starting a CLI subprocess.
export async function createWorkspace({
  engine,
  native,
  maxSteps,
  allowMultiple = false,
  port = 0,
} = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Invalid port');
  const { sdkPaths } = await import('./project.js');
  sdkPaths();
  const { Lab } = await import('./lab.js');
  const { serve } = await import('./server.js');
  const lab = new Lab({ engine, native, maxSteps, 'allow-multiple': allowMultiple });
  const { server, url, end } = await serve(lab, port);
  return {
    ...connectLab({ port: server.address().port }),
    url,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await end();
      await lab.close();
    },
  };
}
