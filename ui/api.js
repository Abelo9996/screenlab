export const $ = (id) => document.getElementById(id);
export function el(name, text, cls) {
  const n = document.createElement(name);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
export function button(label, fn, cls) {
  const b = el('button', label, cls);
  b.type = 'button';
  b.onclick = fn;
  return b;
}
export function icon(path, title, fn) {
  const b = button(null, fn, 'icon');
  b.title = title;
  b.setAttribute('aria-label', title);
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', path);
  svg.append(p);
  b.append(svg);
  return b;
}
// Which project the screens belong to. '' is the shared workspace the CLI and other agents use.
export const at = { project: '' };
const headers = { 'x-screenlab': '1', 'content-type': 'application/json' };
export async function api(input) {
  const response = await fetch('/api', { method: 'POST', headers, body: JSON.stringify(input) });
  const data = await response.json();
  if (!response.ok) throw Error(data.error);
  return data;
}
export const lab = (input) => api({ ...input, project: at.project || undefined });

export function toast(message, kind = '') {
  const text = String(message?.message ?? message).split('\n')[0].slice(0, 220);
  if ([...$('toasts').children].some((t) => t.textContent === text)) return;
  const t = el('div', text, 'toast ' + kind);
  $('toasts').append(t);
  setTimeout(() => {
    t.classList.add('leave');
    setTimeout(() => t.remove(), 300);
  }, 5000);
}
export const memory = {
  get(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem('screenlab.' + key)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem('screenlab.' + key, JSON.stringify(value));
    } catch {}
  },
};
export const still = matchMedia('(prefers-reduced-motion: reduce)');

// One connection carries every screen, the agent's input and chat updates. It reconnects by itself.
export function watch(onMessage, onLink) {
  let token,
    tries = 0;
  async function run() {
    const mine = (token = new AbortController());
    try {
      const response = await fetch('/api', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          op: 'live',
          project: at.project || undefined,
          video: typeof VideoDecoder === 'function',
        }),
        signal: mine.signal,
      });
      if (!response.ok) throw Error('No live view');
      tries = 0;
      onLink(true);
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let parts = [];
      for (;;) {
        const { value, done } = await reader.read();
        if (done || mine !== token) break;
        // Frames span many chunks, so join only once a line is complete.
        const end = value.lastIndexOf('\n');
        if (end < 0) {
          parts.push(value);
          continue;
        }
        parts.push(value.slice(0, end));
        const lines = parts.join('').split('\n');
        parts = [value.slice(end + 1)];
        for (const line of lines) if (line) onMessage(JSON.parse(line));
      }
    } catch {}
    if (mine !== token || document.hidden) return;
    onLink(false);
    setTimeout(() => mine === token && run(), Math.min(4000, 300 * 2 ** tries++));
  }
  const restart = () => {
    token?.abort();
    token = null;
    if (!document.hidden) run();
  };
  document.addEventListener('visibilitychange', restart);
  restart();
  return restart;
}
