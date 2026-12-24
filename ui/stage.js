import { $, el, button, icon, lab, toast, memory, at, still } from './api.js';

// Screens sit on a canvas you can pan and zoom. Each card keeps its element for its whole life,
// so new frames, moves and focus changes animate instead of rebuilding the page.
export const stage = { state: null, focus: null, hidden: new Set(), waiting: [], note: '' };
const cards = new Map();
const camera = { x: 0, y: 0, k: 1, auto: true };
const HEAD = 46,
  GAP = 72;
let hooks = {};

const bytes = (data) =>
  Uint8Array.fromBase64 ? Uint8Array.fromBase64(data) : Uint8Array.from(atob(data), (c) => c.charCodeAt(0));

export function names(c) {
  const native = stage.state?.native.find((n) => n.id === c.id);
  if (c.id === 'ios' && (native || c.pending)) return ['iPhone', native?.preview ? 'view only' : 'iOS Simulator'];
  if (c.id === 'android' && (native || c.pending)) return ['Android', 'Emulator'];
  return [c.id[0].toUpperCase() + c.id.slice(1), c.width ? c.width + ' × ' + c.height : 'Web'];
}
export function plain(message, step) {
  const raw = String(message || '').replace(/\x1b\[[0-9;]*m|\[\d+m/g, '');
  const first = raw.split('\n')[0].trim();
  const what = step?.text || step?.selector;
  if (/Skipped after earlier failure/.test(raw)) return 'Skipped because an earlier step failed.';
  if (what && /timeout|timed out|waiting for|did not match|not found|no element|unable to find|resolved to 0/i.test(raw))
    return (step.action === 'expect' ? 'Did not see "' : 'Could not find "') + what + '" on this screen.';
  if (/timeout|timed out/i.test(first)) return 'The screen did not respond in time.';
  return first.length > 140 ? first.slice(0, 137) + '…' : first || 'Something went wrong.';
}
// The size a screen is drawn at before zoom. Android reports pixels, so bring it to phone scale.
function natural(c) {
  if (c.pending) return c.id === 'laptop' ? [1366, 860] : c.id === 'tablet' ? [820, 1180] : [400, 866];
  const [w, h] = [c.width || 390, c.height || 844];
  const ratio = c.id === 'android' && Math.min(w, h) > 600 ? 412 / Math.min(w, h) : 1;
  return [Math.round(w * ratio), Math.round(h * ratio)];
}

class Card {
  constructor(id) {
    this.id = id;
    this.box = el('article', null, 'card enter');
    this.box.dataset.id = id;
    this.head = el('div', null, 'head');
    this.name = el('h3');
    this.sub = el('span', null, 'sub');
    this.tag = button('', () => hooks.problem(this.data), 'tag');
    this.head.append(this.name, this.sub, this.tag);
    this.screen = el('div', null, 'screen');
    this.canvas = el('canvas');
    this.canvas.setAttribute('role', 'img');
    this.fx = el('div', null, 'fx');
    this.cursor = el('i', null, 'cursor');
    this.caption = el('div', null, 'caption');
    this.cover = el('div', null, 'cover');
    this.fx.append(this.cursor, this.caption);
    this.screen.append(this.canvas, this.fx, this.cover);
    this.box.append(this.head, this.screen);
    this.head.onclick = (e) => {
      if (e.target !== this.tag && !this.dragged) focus(stage.focus === id ? null : id);
    };
    this.move();
    this.touch();
    requestAnimationFrame(() => requestAnimationFrame(() => this.box.classList.remove('enter')));
  }
  // Drag a title to rearrange screens. Positions are remembered per project.
  move() {
    let from;
    this.head.onpointerdown = (e) => {
      if (e.button || e.target === this.tag) return;
      from = { x: e.clientX, y: e.clientY, left: this.x, top: this.y };
      this.dragged = false;
      this.head.setPointerCapture(e.pointerId);
      e.stopPropagation();
    };
    this.head.onpointermove = (e) => {
      if (!from) return;
      const [dx, dy] = [e.clientX - from.x, e.clientY - from.y];
      if (!this.dragged && Math.hypot(dx, dy) < 5) return;
      this.dragged = true;
      this.box.classList.add('dragging');
      this.place(from.left + dx / camera.k, from.top + dy / camera.k);
    };
    this.head.onpointerup = this.head.onpointercancel = () => {
      if (from && this.dragged) {
        const spots = memory.get('spots', {});
        (spots[at.project] ??= {})[this.id] = [Math.round(this.x), Math.round(this.y)];
        memory.set('spots', spots);
      }
      from = null;
      this.box.classList.remove('dragging');
    };
  }
  // A click taps the app, a drag swipes or scrolls it.
  touch() {
    let down;
    const point = (e) => {
      const r = this.canvas.getBoundingClientRect(),
        { width, height } = this.data;
      return [
        Math.max(0, Math.min(width - 1, Math.floor(((e.clientX - r.left) * width) / r.width))),
        Math.max(0, Math.min(height - 1, Math.floor(((e.clientY - r.top) * height) / r.height))),
      ];
    };
    this.canvas.onpointerdown = (e) => {
      if (e.button || !e.isPrimary || !this.data.width || this.data.preview || this.data.paused || panKey) return;
      e.stopPropagation();
      this.canvas.setPointerCapture(e.pointerId);
      down = point(e);
    };
    this.canvas.onpointercancel = () => (down = null);
    this.canvas.onpointerup = (e) => {
      if (!down) return;
      const [x, y] = down,
        [endX, endY] = point(e);
      down = null;
      const moved = Math.hypot(endX - x, endY - y) > this.data.width / 40;
      if (!moved) return act({ target: this.id, action: 'tap', x, y });
      if (this.data.axe || this.data.emulator) return act({ target: this.id, action: 'swipe', x, y, endX, endY });
      const distance = Math.abs(endY - y);
      if (distance) act({ target: this.id, action: 'scroll', value: endY < y ? 'down' : 'up', x, y, distance });
    };
  }
  place(x, y) {
    this.x = x;
    this.y = y;
    this.box.style.transform = 'translate(' + x + 'px,' + y + 'px)';
  }
  size([w, h]) {
    this.w = w;
    this.h = h;
    this.box.style.width = w + 'px';
    this.screen.style.height = h + 'px';
  }
  update(data) {
    this.data = data;
    const [name, sub] = names(data);
    this.name.textContent = name;
    this.sub.textContent = sub;
    this.canvas.setAttribute('aria-label', name + (data.title ? ' showing ' + data.title : ''));
    this.size(natural(data));
    const wide = data.metrics?.excess > 1;
    this.tag.textContent = data.error ? 'Needs a look' : wide ? 'Too wide' : '';
    this.tag.hidden = !(data.error || wide);
    this.box.classList.toggle('native', !data.metrics && !['phone', 'tablet', 'laptop'].includes(data.id));
    const native = stage.state?.native.find((n) => n.id === data.id);
    let say = null;
    if (data.pending) say = [stage.note || 'Getting this screen ready', null];
    else if (native?.released) say = ['Another project is using this device.', 'Use it here'];
    else if (data.paused) say = ['Paused', 'Resume'];
    else if (data.launchFailed) say = ['The app did not open here.', 'Try again'];
    else if (data.captureFailed && !this.drawn) say = ['Lost the picture from this screen.', 'Try again'];
    else if (!this.drawn) say = ['Connecting', null];
    this.cover.hidden = !say;
    this.box.classList.toggle('booting', !!data.pending || (!this.drawn && !data.paused && !data.launchFailed && !data.captureFailed));
    this.cover.replaceChildren();
    if (say) {
      this.cover.append(el('p', say[0]));
      if (say[1])
        this.cover.append(
          button(say[1], () =>
            hooks.run(
              data.paused
                ? { op: 'pause', target: data.id, paused: false }
                : { op: 'refresh', target: data.id },
            ),
          ),
        );
    }
  }
  async frame({ kind, key, data }) {
    if (kind === 'h264') return this.video(bytes(data), key);
    this.next = [kind, data];
    if (this.decoding) return;
    this.decoding = true;
    try {
      while (this.next) {
        const [type, raw] = this.next;
        this.next = null;
        const map = await createImageBitmap(new Blob([bytes(raw)], { type: 'image/' + type }));
        this.draw(map, map.width, map.height);
        map.close();
      }
    } catch {
    } finally {
      this.decoding = false;
    }
  }
  video(data, key) {
    if (key) {
      // Profile and level come from the stream's own parameter set.
      let i = 0;
      while (i < data.length - 6 && !(data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1 && (data[i + 3] & 31) === 7)) i++;
      const codec = 'avc1.' + [...data.slice(i + 4, i + 7)].map((n) => n.toString(16).padStart(2, '0')).join('');
      if (this.decoder?.state !== 'configured' || this.codec !== codec) {
        this.decoder?.state !== 'closed' && this.decoder?.close();
        this.codec = codec;
        this.decoder = new VideoDecoder({
          output: (frame) => {
            this.draw(frame, frame.displayWidth, frame.displayHeight);
            frame.close();
          },
          error: () => (this.decoder = null),
        });
        this.decoder.configure({ codec, optimizeForLatency: true });
      }
    }
    if (this.decoder?.state !== 'configured') return;
    this.time = (this.time || 0) + 1000;
    this.decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: this.time, data }));
  }
  draw(source, width, height) {
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.pen = this.canvas.getContext('2d', { alpha: false });
    }
    this.pen.drawImage(source, 0, 0);
    this.frames = (this.frames || 0) + 1;
    this.canvas.dataset.frames = this.frames;
    if (!this.drawn) {
      this.drawn = true;
      if (this.data) this.update(this.data);
    }
  }
  action({ action, label, x, y, endX, endY }) {
    const words = {
      click: 'Tapping',
      tap: 'Tapping',
      fill: 'Typing in',
      type: 'Typing',
      expect: 'Looking for',
      scroll: 'Scrolling',
      swipe: 'Swiping',
      drag: 'Dragging',
      key: 'Pressing a key',
      back: 'Going back',
      home: 'Going home',
      simulate: 'Changing settings',
      wait: 'Waiting',
    };
    if (action === 'inspect' || action === 'see') return;
    this.caption.textContent = (words[action] || 'Working') + (label ? ' "' + label.slice(0, 40) + '"' : '');
    this.caption.classList.add('on');
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => this.settle(), 6000);
    if (x == null) return;
    const to = (px, py) => {
      this.cursor.style.left = px * 100 + '%';
      this.cursor.style.top = py * 100 + '%';
    };
    to(x, y);
    this.cursor.classList.add('on');
    setTimeout(() => {
      const ring = el('i', null, 'ring');
      ring.style.left = x * 100 + '%';
      ring.style.top = y * 100 + '%';
      this.fx.append(ring);
      setTimeout(() => ring.remove(), 800);
      if (endX != null) to(endX, endY);
    }, still.matches ? 0 : 180);
  }
  result(ok) {
    this.caption.classList.toggle('bad', !ok);
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => this.settle(), 1400);
  }
  settle() {
    this.caption.classList.remove('on', 'bad');
    this.cursor.classList.remove('on');
  }
  close() {
    this.box.classList.add('leave');
    if (this.decoder && this.decoder.state !== 'closed') this.decoder.close();
    setTimeout(() => this.box.remove(), still.matches ? 0 : 260);
  }
}

export function act(step) {
  cards.get(step.target)?.action({
    ...step,
    ...(step.x != null && {
      x: step.x / cards.get(step.target).data.width,
      y: step.y / cards.get(step.target).data.height,
    }),
    endX: undefined,
  });
  return lab({ op: 'act', step, detail: 'light' }).catch((e) =>
    toast(/busy/i.test(e.message) ? 'The agent is using the screens. Try again in a moment.' : e),
  );
}

export function sync() {
  const list = stage.state?.cards ?? [];
  const missing = stage.waiting
    .filter((id) => !list.some((c) => c.id === id || (id === 'web' && c.metrics)))
    .flatMap((id) => (id === 'web' ? ['phone', 'tablet', 'laptop'] : [id]))
    .filter((id) => !list.some((c) => c.id === id))
    .map((id) => ({ id, pending: true }));
  const all = [...list, ...missing];
  if (!all.some((c) => c.id === stage.focus)) stage.focus = null;
  const shown = all.filter((c) => !stage.hidden.has(c.id));
  for (const [id, card] of cards)
    if (!shown.some((c) => c.id === id)) {
      cards.delete(id);
      card.close();
    }
  let changed = false;
  for (const c of shown) {
    let card = cards.get(c.id);
    if (!card) {
      cards.set(c.id, (card = new Card(c.id)));
      card.fresh = true;
      $('world').append(card.box);
      changed = true;
    }
    const before = card.w + 'x' + card.h;
    card.update(c);
    if (card.fresh) {
      card.fresh = false;
      for (const message of recent.get(c.id) ?? []) card.frame(message);
    }
    if (before !== card.w + 'x' + card.h) changed = true;
  }
  if (changed || cards.size !== stage.count) {
    stage.count = cards.size;
    arrange();
  }
  chips(all);
  dock();
}

// Try one row, two rows and so on, and keep the arrangement that draws the screens largest.
export function arrange(reset = false) {
  if (reset) {
    const spots = memory.get('spots', {});
    delete spots[at.project];
    memory.set('spots', spots);
  }
  const spots = memory.get('spots', {})[at.project] || {};
  const list = [...cards.values()];
  if (!list.length) return;
  const view = $('view').getBoundingClientRect();
  let best;
  for (let rows = 1; rows <= Math.min(3, list.length); rows++) {
    const total = list.reduce((n, c) => n + c.w + GAP, 0);
    const lines = [[]];
    let used = 0;
    for (const c of list) {
      if (used && used + c.w / 2 > total / rows && lines.length < rows) {
        lines.push([]);
        used = 0;
      }
      lines.at(-1).push(c);
      used += c.w + GAP;
    }
    const width = Math.max(...lines.map((l) => l.reduce((n, c) => n + c.w + GAP, -GAP)));
    const height = lines.reduce((n, l) => n + Math.max(...l.map((c) => c.h)) + GAP * 1.4, 0);
    const k = Math.min(view.width / width, view.height / height);
    if (!best || k > best.k * 1.08) best = { k, lines, width };
  }
  let y = 0;
  for (const line of best.lines) {
    const width = line.reduce((n, c) => n + c.w + GAP, -GAP);
    let x = (best.width - width) / 2;
    const tall = Math.max(...line.map((c) => c.h));
    for (const c of line) {
      const [sx, sy] = spots[c.id] || [x, y + (tall - c.h) / 2];
      c.place(sx, sy);
      x += c.w + GAP;
    }
    y += tall + GAP * 1.4;
  }
  if (camera.auto) frame();
}
function apply(glide) {
  const world = $('world');
  world.classList.toggle('glide', !!glide);
  world.style.transform = 'translate(' + camera.x + 'px,' + camera.y + 'px) scale(' + camera.k + ')';
  world.style.setProperty('--ik', 1 / camera.k);
  world.style.setProperty('--k', camera.k);
}
// Point the camera at one screen, or at all of them.
export function frame(ids = stage.focus ? [stage.focus] : [...cards.keys()], glide = true) {
  const list = ids.map((id) => cards.get(id)).filter(Boolean);
  if (!list.length) return;
  const view = $('view').getBoundingClientRect();
  if (!view.width || !view.height) return;
  const left = Math.min(...list.map((c) => c.x)),
    top = Math.min(...list.map((c) => c.y)),
    right = Math.max(...list.map((c) => c.x + c.w)),
    bottom = Math.max(...list.map((c) => c.y + c.h));
  const pad = 28,
    foot = stage.focus ? 76 : pad;
  camera.k = Math.min(
    (view.width - pad * 2) / (right - left),
    (view.height - HEAD - pad - foot) / (bottom - top),
    stage.focus ? 1.6 : 1.15,
  );
  camera.k = Math.max(0.05, camera.k);
  camera.x = (view.width - (right - left) * camera.k) / 2 - left * camera.k;
  camera.y = HEAD + (view.height - HEAD - foot - (bottom - top) * camera.k) / 2 + pad / 2 - top * camera.k;
  camera.auto = true;
  apply(glide);
}
export function focus(id) {
  stage.focus = id;
  for (const [key, card] of cards) {
    card.box.classList.toggle('focused', key === id);
    card.box.classList.toggle('dim', !!id && key !== id);
  }
  frame();
  dock();
  hooks.focused?.(id);
}
export function zoom(factor, cx, cy, glide = true) {
  const view = $('view').getBoundingClientRect();
  cx ??= view.width / 2;
  cy ??= view.height / 2;
  const k = Math.min(4, Math.max(0.05, camera.k * factor));
  camera.x = cx - ((cx - camera.x) * k) / camera.k;
  camera.y = cy - ((cy - camera.y) * k) / camera.k;
  camera.k = k;
  camera.auto = false;
  apply(glide);
}
function chips(all) {
  $('chips').replaceChildren(
    ...all.map((c) => {
      const on = !stage.hidden.has(c.id);
      const b = button(names(c)[0], () => {
        on ? stage.hidden.add(c.id) : stage.hidden.delete(c.id);
        sync();
      });
      b.setAttribute('aria-pressed', String(on));
      b.title = (on ? 'Hide ' : 'Show ') + names(c)[0];
      if (c.error) b.classList.add('bad');
      return b;
    }),
  );
}
// Controls for the screen in focus.
let docked;
function dock() {
  const c = stage.state?.cards.find((c) => c.id === stage.focus);
  $('dock').hidden = !c;
  const key = c && [c.id, c.paused, c.preview, at.project].join();
  if (key === docked) return;
  docked = key;
  if (!c) return;
  const row = [];
  if (!c.preview && !c.paused) {
    if (c.id !== 'ios') row.push(button('Back', () => act({ target: c.id, action: 'back' })));
    if (!c.metrics) row.push(button('Home', () => act({ target: c.id, action: 'home' })));
    const type = el('form');
    const input = el('input');
    input.placeholder = 'Type into the app';
    input.setAttribute('aria-label', 'Type into the app');
    type.append(input);
    type.onsubmit = async (e) => {
      e.preventDefault();
      if (input.value) await act({ target: c.id, action: 'type', value: input.value });
      else await act({ target: c.id, action: 'key', value: 'Enter' });
      input.value = '';
    };
    row.push(type, button('Appearance', () => hooks.conditions(c)));
  }
  if (!c.metrics)
    row.push(
      button(c.paused ? 'Resume' : 'Pause', () =>
        hooks.run({ op: 'pause', target: c.id, paused: !c.paused }),
      ),
    );
  row.push(
    button('Inspect', () => hooks.inspect(c.id)),
    icon('M6 6l12 12M18 6L6 18', 'Show all screens (Esc)', () => focus(null)),
  );
  $('dock').replaceChildren(...row);
}

// The newest picture of every screen, kept so a card that appears later is never blank.
const recent = new Map();
export function onFrame(message) {
  const { id, kind, key } = message;
  if (kind === 'h264' && !key) recent.get(id)?.push(message);
  else recent.set(id, [message]);
  cards.get(id)?.frame(message);
}
export const onAction = (message) => cards.get(message.id)?.action(message);
export const onResult = (message) => cards.get(message.id)?.result(message.ok);
export function clear() {
  for (const card of cards.values()) card.close();
  cards.clear();
  recent.clear();
  stage.state = null;
  stage.focus = null;
  stage.count = 0;
  camera.auto = true;
  sync();
}

let panKey = false;
export function setup(given) {
  hooks = given;
  const view = $('view');
  view.addEventListener(
    'wheel',
    (e) => {
      if (e.target.closest('#compare')) return;
      e.preventDefault();
      const r = view.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey)
        return zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), e.clientX - r.left, e.clientY - r.top, false);
      camera.x -= e.deltaX;
      camera.y -= e.deltaY;
      camera.auto = false;
      apply(false);
    },
    { passive: false },
  );
  let from;
  view.onpointerdown = (e) => {
    if (e.button > 1 || e.target.closest('button,#compare,#empty')) return;
    from = [e.clientX - camera.x, e.clientY - camera.y, e.clientX, e.clientY];
    view.setPointerCapture(e.pointerId);
  };
  view.onpointermove = (e) => {
    if (!from) return;
    if (Math.hypot(e.clientX - from[2], e.clientY - from[3]) < 4) return;
    view.classList.add('panning');
    camera.x = e.clientX - from[0];
    camera.y = e.clientY - from[1];
    camera.auto = false;
    apply(false);
  };
  view.onpointerup = view.onpointercancel = () => {
    from = null;
    view.classList.remove('panning');
  };
  view.ondblclick = (e) => {
    if (e.target === view || e.target === $('world')) focus(null);
  };
  $('zoomIn').onclick = () => zoom(1.25);
  $('zoomOut').onclick = () => zoom(0.8);
  $('fitAll').onclick = () => focus(null);
  let width = 0;
  new ResizeObserver(([{ contentRect }]) => {
    if (!camera.auto || !cards.size) return;
    // Rows depend on the shape of the space, so lay the screens out again when it changes.
    if (Math.abs(contentRect.width - width) > 40) {
      width = contentRect.width;
      arrange();
    } else frame(undefined, false);
  }).observe(view);
  addEventListener('keydown', (e) => {
    if (e.key === ' ' && !e.target.closest('input,textarea,select,button')) panKey = true;
    if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input,textarea,select,dialog')) return;
    const list = [...cards.keys()];
    if (e.key === 'Escape') focus(null);
    else if (e.key === '0') focus(null);
    else if (e.key === '+' || e.key === '=') zoom(1.25);
    else if (e.key === '-') zoom(0.8);
    else if (/^[1-9]$/.test(e.key) && list[e.key - 1]) focus(list[e.key - 1]);
    else return;
    e.preventDefault();
  });
  addEventListener('keyup', (e) => {
    if (e.key === ' ') panKey = false;
  });
}
