import { $, at, api, lab, memory, toast, watch } from './api.js';
import * as view from './stage.js';
import * as talk from './chat.js';
import * as kit from './tools.js';

const { stage } = view;
const { chats } = talk;
const app = $('app');
let relink = () => {},
  live = false,
  revision;

function layout(name, keep = true) {
  app.dataset.layout = name;
  if (keep && name !== 'home') memory.set('layout', name);
  for (const b of document.querySelectorAll('[data-set]')) b.setAttribute('aria-pressed', String(b.dataset.set === name));
}
// Screens without a chat (opened from the command line) use the whole width.
const preferred = () => (chats.current ? memory.get('layout', 'split') : 'screens');

function status(s) {
  const c = chats.open;
  stage.note = s?.busy ? friendly(s.phase) : c?.status === 'working' ? 'Waiting for the app to start' : '';
  $('status').textContent = !live ? 'Reconnecting' : s?.busy ? friendly(s.phase) : '';
  $('status').classList.toggle('busy', !!s?.busy || !live);
}
function friendly(phase = '') {
  const name = (id) => ({ ios: 'iPhone', android: 'Android' })[id] || id;
  const [verb, id] = phase.split(' · ');
  if (/^(ios|android): /.test(phase)) return name(phase.split(':')[0]) + ': ' + phase.slice(phase.indexOf(':') + 2).replace(/…$/, '').replace(/ · /g, ', ');
  if (verb === 'Launching') return 'Opening ' + name(id);
  return id ? 'Working on ' + name(id) : 'Working';
}
let last;
async function load() {
  const project = at.project;
  const state = await lab({ op: 'state', detail: 'summary' });
  if (project !== at.project) return;
  const had = stage.state?.cards.length;
  stage.state = state;
  revision = state.revision;
  draw();
  if (!had && state.cards.length) {
    if (app.dataset.layout === 'home' && !composing && !chats.current) layout('screens', false);
    talk.refresh().catch(() => {});
  }
}
function draw() {
  const c = chats.open;
  const active = c && chats.current && c.root === at.project;
  stage.waiting = active && !stage.state?.cards.length && c.status === 'working' ? c.platforms : [];
  if (!stage.state) return;
  view.sync();
  const none = !stage.state.cards.length && !stage.waiting.length;
  $('empty').hidden = !none;
  $('empty').textContent = none ? (active ? 'No screens open. Send a message and the agent will open them.' : 'No screens open yet.') : '';
  kit.draw();
}
function onMessage(m) {
  if (m.e === 'frame') return view.onFrame(m);
  if (m.e === 'action') return view.onAction(m);
  if (m.e === 'result') return view.onResult(m);
  if (m.e === 'draft') return talk.onDraft(m);
  if (m.e === 'chat') {
    talk.onChat(m);
    status(last);
    if (m.chat?.id === chats.current) draw();
    return;
  }
  if (m.e !== 'state') return;
  last = m;
  status(m);
  if (m.lastTool) {
    kit.tools.said = 'Connected. Last request at ' + new Date(m.lastTool.time).toLocaleTimeString();
    if ($('activity')) $('activity').textContent = kit.tools.said;
  }
  if (m.revision !== revision || !stage.state) load().catch(() => {});
  else if (stage.waiting.length) draw();
}

let composing = false;
function enter(root) {
  if (root === at.project && stage.state) return;
  at.project = root;
  memory.set('project', root);
  kit.tools.baseline = kit.tools.before = null;
  view.clear();
  revision = undefined;
  relink();
}
async function open(id) {
  const c = chats.list.find((c) => c.id === id);
  if (!c) return compose();
  composing = false;
  enter(c.root);
  memory.set('chat', id);
  await talk.show(id);
  layout(memory.get('layout', 'split'));
  draw();
}
function project(root) {
  const newest = chats.list.find((c) => c.root === root);
  if (root && newest) return open(newest.id);
  if (root) return compose(root);
  composing = false;
  chats.current = chats.open = null;
  memory.set('chat', null);
  enter('');
  layout('screens', false);
  talk.drawTree();
}
function compose(root) {
  composing = true;
  chats.current = chats.open = null;
  memory.set('chat', null);
  layout('home');
  talk.compose({ root });
  talk.drawTree();
  $('idea').focus();
}

document.querySelectorAll('[data-set]').forEach(
  (b) => (b.onclick = () => (b.dataset.set !== 'screens' && !chats.current ? toast('Open a chat first.') : layout(b.dataset.set))),
);
$('new').onclick = () => compose();
const side = (open) => {
  app.classList.toggle('folded', !open);
  memory.set('side', open);
};
$('fold').onclick = () => side(false);
$('unfold').onclick = () => side(true);
if (!memory.get('side', innerWidth > 860)) side(false);

const width = (px) => {
  const w = Math.round(Math.max(320, Math.min(innerWidth * 0.6, px)));
  app.style.setProperty('--chat', w + 'px');
  memory.set('chatWidth', w);
};
if (memory.get('chatWidth')) width(memory.get('chatWidth'));
$('grip').onpointerdown = (e) => {
  $('grip').setPointerCapture(e.pointerId);
  app.classList.add('sizing');
  const left = $('chat').getBoundingClientRect().left;
  $('grip').onpointermove = (m) => width(m.clientX - left);
  $('grip').onpointerup = $('grip').onpointercancel = () => {
    app.classList.remove('sizing');
    $('grip').onpointermove = null;
  };
};
$('grip').onkeydown = (e) => {
  const by = { ArrowLeft: -24, ArrowRight: 24 }[e.key];
  if (by) width($('chat').offsetWidth + by);
};
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input,textarea,select,dialog,[contenteditable=plaintext-only]')) return;
  if (e.key === '[') side(app.classList.contains('folded'));
  else if (e.key === 'n') compose();
  else return;
  e.preventDefault();
});
$('open').onsubmit = (e) => {
  e.preventDefault();
  const value = $('url').value.trim();
  if (!value) return $('url').focus();
  const local = /^(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(value);
  const url = value.includes('://') ? value : (local ? 'http://' : 'https://') + value;
  project('');
  kit.run({ op: 'open', flow: { url } });
};

view.setup({ run: kit.run, inspect: kit.inspect, problem: kit.problem, conditions: kit.conditions });
kit.setup({ changed: () => load().catch(() => {}), shared: () => project('') });
talk.setup({ open, project, compose });
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !chats.current) return;
  talk.show(chats.current).catch(() => {});
});

await talk.refresh().catch(() => {});
const wanted = memory.get('chat');
const shared = await api({ op: 'state', detail: 'summary' }).catch(() => null);
if (chats.list.some((c) => c.id === wanted)) await open(wanted).catch(() => compose());
else if (shared?.cards.length || shared?.busy) project('');
else compose();
composing = composing && !shared?.busy;
relink = watch(onMessage, (on) => {
  live = on;
  if (on) revision = undefined;
  status(last);
});
