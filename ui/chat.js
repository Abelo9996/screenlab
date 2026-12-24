import { $, el, button, api, toast, memory, at } from './api.js';

export const kinds = {
  build: { name: 'Build', title: 'What should we build?', hint: 'A habit tracker with a streak calendar and reminders', about: 'Make an app or add a feature' },
  fix: { name: 'Fix', title: 'What is broken?', hint: 'The Save button does nothing on the phone', about: 'Reproduce a problem, then repair it' },
  test: { name: 'Test', title: 'What should we test?', hint: 'Sign up, finish the first lesson, then look for anything that breaks', about: 'Use the app like a real person' },
  review: { name: 'Review', title: 'What should we review?', hint: 'Check spacing, wording and contrast on every screen', about: 'Critique the design, no changes' },
};
const agents = { claude: 'Claude Code', codex: 'Codex', custom: 'Other CLI' };
export const chats = { list: [], projects: [], models: null, current: null, open: null };
let hooks = {},
  filter = memory.get('filter', 'all'),
  type = 'build';
const folded = new Set(memory.get('folded', []));
const seen = memory.get('seen', {});

export const statusOf = (c) => (c.waiting ? 'asks' : c.status === 'working' ? 'working' : (seen[c.id] ?? 0) < c.updated ? 'new' : 'idle');
const statusText = { asks: 'needs your answer', working: 'working', new: 'finished', idle: 'waiting for you' };

/* Sidebar */
export function drawTree() {
  $('filters').replaceChildren(
    ...['all', ...Object.keys(kinds)].map((key) => {
      const b = button(key === 'all' ? 'All' : kinds[key].name, () => {
        filter = key;
        memory.set('filter', key);
        drawTree();
      });
      b.dataset.kind = key;
      b.setAttribute('aria-pressed', String(filter === key));
      return b;
    }),
  );
  const groups = chats.projects.map((p) => {
    const mine = chats.list.filter((c) => c.root === p.root && (filter === 'all' || c.type === filter));
    if (filter !== 'all' && !mine.length) return null;
    const group = el('section', null, 'project');
    const head = el('div', null, 'projectHead');
    const name = button(p.name, () => {
      if (at.project !== p.root || !p.root) return hooks.project(p.root);
      folded.has(p.root) ? folded.delete(p.root) : folded.add(p.root);
      memory.set('folded', [...folded]);
      drawTree();
    });
    name.title = p.root || 'Screens opened from the command line or by a connected agent';
    name.setAttribute('aria-expanded', String(!folded.has(p.root)));
    if (p.open) name.append(el('span', 'live', 'live'));
    head.append(name);
    if (p.root) {
      const add = button('+', () => hooks.compose(p.root));
      add.title = 'New chat in ' + p.name;
      add.setAttribute('aria-label', add.title);
      head.append(add);
    }
    group.append(head);
    if (at.project === p.root && !$('app').matches('[data-layout=home]')) group.classList.add('current');
    if (!folded.has(p.root))
      for (const c of mine) {
        const row = button(null, () => hooks.open(c.id), 'chatRow');
        const state = statusOf(c);
        row.append(el('span', null, 'dot ' + state), el('span', c.title, 'title'), el('span', kinds[c.type].name, 'kind'));
        row.dataset.kind = c.type;
        row.title = c.title + '\n' + agents[c.client] + ', ' + statusText[state];
        row.setAttribute('aria-current', String(chats.current === c.id));
        group.append(row);
      }
    return group;
  });
  $('tree').replaceChildren(...groups.filter(Boolean));
  if (!$('tree').childElementCount)
    $('tree').append(el('p', filter === 'all' ? 'Your projects and chats will be listed here.' : 'No ' + kinds[filter].name + ' chats yet.', 'fine'));
}
let loading;
export async function refresh() {
  if (loading) return loading;
  loading = api({ op: 'chats' })
    .then((r) => {
      chats.projects = r.projects;
      chats.list = r.chats;
      if (!chats.models) {
        chats.models = r.models;
        pickers($('model'), $('effort'), $('client').value);
      }
      drawTree();
      drawWhere();
    })
    .finally(() => (loading = null));
  return loading;
}

/* Model and effort pickers */
export function pickers(modelBox, effortBox, client, model, effort) {
  const list = chats.models?.[client] || [];
  modelBox.replaceChildren(...list.map((m) => new Option(m.name, m.id)));
  if (model !== undefined && list.some((m) => m.id === model)) modelBox.value = model;
  const chosen = list.find((m) => m.id === modelBox.value);
  effortBox.replaceChildren(
    new Option('Default effort', ''),
    ...(chosen?.efforts || []).map((e) => new Option(e[0].toUpperCase() + e.slice(1) + ' effort', e)),
  );
  if (effort) effortBox.value = effort;
  modelBox.hidden = list.length < 2;
  effortBox.hidden = !chosen?.efforts?.length;
}

/* Conversation */
const rows = new Map();
let draftRow, workRow, ticking;
function rich(box, text) {
  // Light markdown built as nodes, so agent text is never parsed as HTML.
  const inline = (parent, line) => {
    for (const part of line.split(/(\*\*[^*]+\*\*|`[^`]+`)/))
      if (/^\*\*.+\*\*$/.test(part)) parent.append(el('strong', part.slice(2, -2)));
      else if (/^`.+`$/.test(part)) parent.append(el('code', part.slice(1, -1)));
      else if (part) parent.append(part);
  };
  for (const [i, block] of text.split(/```[\w-]*\n?/).entries()) {
    if (i % 2) {
      box.append(el('pre', block.replace(/\n$/, '')));
      continue;
    }
    let list;
    for (const line of block.split('\n')) {
      const item = /^\s*(?:[-*]|(\d+)[.)])\s+(.*)/.exec(line);
      if (item) {
        const tag = item[1] ? 'OL' : 'UL';
        if (list?.tagName !== tag) box.append((list = el(tag)));
        const li = el('li');
        if (item[1]) li.value = Number(item[1]);
        inline(li, item[2]);
        list.append(li);
        continue;
      }
      list = null;
      if (!line.trim()) continue;
      const head = /^#{1,4}\s+(.*)/.exec(line);
      const p = el(head ? 'h4' : 'p');
      inline(p, head ? head[1] : line);
      box.append(p);
    }
  }
}
function row(m) {
  const steps = m.role === 'tool';
  const box = el(steps && m.output ? 'details' : 'div', null, 'msg ' + m.role + (m.failed ? ' failed' : ''));
  if (steps) {
    const text = m.text.replace(/^Ran \/bin\/(?:ba|z)sh -lc /, 'Ran ');
    const [, verb, rest] = /^(\S+)\s*([\s\S]*)$/.exec(text) || [null, text, ''];
    const line = el(m.output ? 'summary' : 'div', null, 'line');
    line.append(el('b', verb), ' ' + rest);
    box.append(line);
    if (m.output) box.append(el('pre', m.output));
  } else if (m.role === 'agent') rich(box, m.text);
  else box.textContent = m.text;
  return box;
}
const atEnd = () => {
  const b = $('messages');
  return b.scrollHeight - b.scrollTop - b.clientHeight < 60;
};
function toEnd(smooth) {
  $('messages').scrollTo({ top: $('messages').scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
}
// Folds a long run of finished steps so replies stay easy to find.
function fold() {
  const box = $('messages');
  box.querySelectorAll('.run').forEach((n) => n.remove());
  let run = [];
  const close = () => {
    if (run.length > 5) {
      const hidden = run.slice(0, -3);
      const open = hidden[0].dataset.open;
      hidden.forEach((n) => (n.hidden = !open));
      const more = button(open ? 'Hide earlier steps' : 'Show ' + hidden.length + ' earlier steps', () => {
        open ? delete hidden[0].dataset.open : (hidden[0].dataset.open = '1');
        fold();
      }, 'run');
      hidden[0].before(more);
    }
    run = [];
  };
  for (const n of [...box.children]) n.classList.contains('tool') ? run.push(n) : close();
  close();
}
function drawHead() {
  const c = chats.open;
  if (!c) return;
  const state = statusOf({ ...c, updated: 0 });
  $('chatDot').className = 'dot ' + state;
  if (document.activeElement !== $('chatTitle')) $('chatTitle').textContent = c.title;
  $('chatSub').textContent = [kinds[c.type].name, chats.projects.find((p) => p.root === c.root)?.name ?? c.root.split('/').pop(), agents[c.client], statusText[state]].join(' · ');
  $('stopChat').hidden = c.status !== 'working';
  if (![$('chatModel'), $('chatEffort')].includes(document.activeElement))
    pickers($('chatModel'), $('chatEffort'), c.client, c.model, c.effort);
}
function working() {
  const c = chats.open;
  const on = c?.status === 'working' && !c.waiting;
  clearInterval(ticking);
  if (!on) {
    workRow?.remove();
    workRow = null;
    return;
  }
  workRow ??= el('div', null, 'msg pending');
  const tick = () => {
    const s = Math.max(0, Math.round((Date.now() - (c.started || Date.now())) / 1000));
    workRow.textContent = 'Working ' + (s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + (s % 60) + ' s');
  };
  tick();
  ticking = setInterval(tick, 1000);
  $('messages').append(workRow);
}
function draft(text) {
  const stick = atEnd();
  if (!text) {
    draftRow?.remove();
    draftRow = null;
  } else {
    draftRow ??= el('div', null, 'msg agent draft');
    draftRow.replaceChildren();
    rich(draftRow, text);
    $('messages').append(draftRow);
    if (workRow) $('messages').append(workRow);
  }
  if (stick) toEnd();
}
function draw(view, fresh) {
  const box = $('messages');
  const stick = fresh || atEnd();
  if (fresh) {
    box.replaceChildren();
    rows.clear();
    draftRow = workRow = null;
  }
  for (const [n, node] of rows)
    if (n < view.first) {
      node.remove();
      rows.delete(n);
    }
  for (const m of view.messages) {
    if (!m.text.trim() && !m.output) continue;
    const next = row(m),
      old = rows.get(m.n);
    if (old) {
      next.open = old.open;
      next.hidden = old.hidden;
      if (old.dataset.open) next.dataset.open = '1';
      old.replaceWith(next);
    } else {
      if (!fresh) next.classList.add('enter');
      draftRow ? draftRow.before(next) : workRow ? workRow.before(next) : box.append(next);
    }
    rows.set(m.n, next);
  }
  fold();
  draft(view.draft);
  chats.open = { ...view, messages: undefined };
  asks(view);
  working();
  drawHead();
  if (stick) toEnd(!fresh);
  $('latest').hidden = atEnd() || stick;
}
let shownAsks = '';
function asks(view) {
  const key = view.id + view.asks.map((a) => a.id).join();
  if (key === shownAsks) return;
  shownAsks = key;
  $('asks').replaceChildren(
    ...view.asks.map((a) => {
      const card = el('div', null, 'ask');
      const answer = (allow, always) =>
        send({ op: 'chat.answer', ask: a.id, allow, always });
      const line = el('div', null, 'row wrap');
      line.append(
        button('Allow', () => answer(true), 'primary'),
        button('Allow all in this chat', () => answer(true, true)),
        button('Deny', () => answer(false)),
      );
      card.append(el('strong', 'Allow this?'), el('p', a.text), line);
      return card;
    }),
  );
}
let fetching, again;
async function pull(fresh) {
  if (fetching && !fresh) return void (again = true);
  const id = chats.current;
  fetching = true;
  try {
    const { chat } = await api({ op: 'chat.view', id, since: fresh ? 0 : chats.open?.rev });
    if (chats.current === id) draw(chat, fresh);
  } finally {
    fetching = false;
    if (again) {
      again = false;
      pull().catch(() => {});
    }
  }
}
async function send(input) {
  try {
    const id = chats.current;
    const { chat } = await api({ ...input, id, since: chats.open?.rev });
    if (chat && chats.current === id) draw(chat);
    return true;
  } catch (e) {
    toast(e, 'bad');
  }
}
function look(c) {
  seen[c.id] = c.updated;
  memory.set('seen', seen);
}
export async function show(id) {
  chats.current = id;
  shownAsks = '';
  $('messages').classList.add('swap');
  try {
    await pull(true);
    look(chats.open);
  } finally {
    $('messages').classList.remove('swap');
  }
  drawTree();
}
export const seenNow = () => chats.open && look(chats.open);
export function onChat(message) {
  if (message.removed) {
    chats.list = chats.list.filter((c) => c.id !== message.removed);
    if (chats.current === message.removed) hooks.compose(at.project);
    return void refresh();
  }
  const { chat } = message;
  const i = chats.list.findIndex((c) => c.id === chat.id);
  if (i < 0) {
    chats.list.unshift(chat);
    refresh();
  } else chats.list[i] = chat;
  if (chat.id === chats.current && !document.hidden) {
    look(chat);
    if (message.rev !== chats.open?.rev) pull().catch(() => {});
  }
  drawTree();
}
export const onDraft = (m) => m.id === chats.current && draft(m.text);

/* New chat */
function drawTypes() {
  $('types').replaceChildren(
    ...Object.entries(kinds).map(([key, k]) => {
      const b = button(null, () => compose({ type: key }));
      b.dataset.kind = key;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(type === key));
      b.append(el('strong', k.name), el('span', k.about));
      return b;
    }),
  );
  $('homeTitle').textContent = kinds[type].title;
  $('idea').placeholder = kinds[type].hint;
}
function drawWhere(root) {
  const box = $('where');
  const old = root ?? box.value;
  const fresh = type === 'build' || type === 'fix' ? [new Option('New project', 'new')] : [];
  box.replaceChildren(
    ...(type === 'build' ? fresh : []),
    ...chats.projects.filter((p) => p.root).map((p) => new Option(p.name, p.root)),
    new Option('Another folder on this computer', 'folder'),
  );
  if ([...box.options].some((o) => o.value === old)) box.value = old;
  $('folderField').hidden = box.value !== 'folder';
}
export function compose({ type: next = type, root } = {}) {
  type = next;
  drawTypes();
  drawWhere(root);
  $('startProblem').hidden = true;
}
const grow = (box) => {
  box.style.height = 'auto';
  box.style.height = Math.min(220, box.scrollHeight + 2) + 'px';
};
const enter = (box, form) => {
  box.oninput = () => grow(box);
  box.onkeydown = (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    form.requestSubmit();
  };
};
export function setup(given) {
  hooks = given;
  enter($('idea'), $('start'));
  enter($('sayText'), $('say'));
  compose();
  $('where').onchange = () => ($('folderField').hidden = $('where').value !== 'folder');
  $('folder').oninput = async () => {
    const { folders } = await api({ op: 'chat.folders', path: $('folder').value }).catch(() => ({ folders: [] }));
    $('folders').replaceChildren(...folders.map((f) => new Option(f, f)));
  };
  $('client').onchange = () => {
    $('command').hidden = $('client').value !== 'custom';
    pickers($('model'), $('effort'), $('client').value);
  };
  $('model').onchange = () => pickers($('model'), $('effort'), $('client').value, $('model').value);
  $('start').onsubmit = async (e) => {
    e.preventDefault();
    const problem = (text) => {
      $('startProblem').textContent = text;
      $('startProblem').hidden = !text;
    };
    const platforms = [...document.querySelectorAll('input[name=platform]:checked')].map((b) => b.value);
    const where = $('where').value;
    if (!$('idea').value.trim()) return problem('Describe what the agent should do.');
    if (!platforms.length) return problem('Pick at least one platform.');
    if (where === 'folder' && !$('folder').value.trim()) return problem('Enter the folder your project is in.');
    problem('');
    const go = $('start').querySelector('.primary');
    go.disabled = true;
    try {
      const { chat } = await api({
        op: 'chat.start',
        type,
        client: $('client').value,
        command: $('command').value || undefined,
        idea: $('idea').value,
        platforms,
        root: ['new', 'folder'].includes(where) ? undefined : where,
        folder: where === 'folder' ? $('folder').value : undefined,
        model: $('model').hidden ? undefined : $('model').value,
        effort: $('effort').value || undefined,
      });
      $('idea').value = '';
      await refresh();
      await hooks.open(chat.id);
    } catch (err) {
      problem(err.message);
    } finally {
      go.disabled = false;
    }
  };
  $('say').onsubmit = async (e) => {
    e.preventDefault();
    const text = $('sayText').value;
    if (!text.trim() || !chats.current) return;
    $('sayText').value = '';
    grow($('sayText'));
    toEnd();
    if (!(await send({ op: 'chat.send', text }))) $('sayText').value = text;
  };
  $('stopChat').onclick = () => send({ op: 'chat.stop' });
  const settings = () => send({ op: 'chat.settings', model: $('chatModel').value, effort: $('chatEffort').value });
  $('chatModel').onchange = () => {
    pickers($('chatModel'), $('chatEffort'), chats.open.client, $('chatModel').value);
    settings();
  };
  $('chatEffort').onchange = settings;
  $('chatDelete').onclick = () => {
    if (confirm('Delete this chat? The project files stay as they are.')) send({ op: 'chat.remove' });
  };
  const title = $('chatTitle');
  title.ondblclick = () => {
    title.contentEditable = 'plaintext-only';
    title.focus();
    getSelection().selectAllChildren(title);
  };
  title.onkeydown = (e) => {
    if (e.key === 'Escape') title.textContent = chats.open.title;
    if (['Escape', 'Enter'].includes(e.key)) {
      e.preventDefault();
      title.blur();
    }
  };
  title.onblur = () => {
    if (title.contentEditable !== 'plaintext-only') return;
    title.contentEditable = 'false';
    if (title.textContent.trim() && title.textContent !== chats.open.title)
      send({ op: 'chat.rename', title: title.textContent });
  };
  $('messages').onscroll = () => ($('latest').hidden = atEnd());
  $('latest').onclick = () => toEnd(true);
}
