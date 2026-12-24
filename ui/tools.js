import { $, el, button, api, lab, toast } from './api.js';
import { stage, names, plain, sync, act } from './stage.js';

// Everything that is not the chat or the screens: steps, widths, comparisons, saved pictures, devices.
export const tools = { baseline: null, sizes: null, tab: 'steps', said: '' };
const dialog = document.querySelector('dialog');
let hooks = {};
const show = (...nodes) => {
  $('detail').replaceChildren(...nodes);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
};
const full = async (screen) => (await lab({ op: 'state' })).cards.filter((c) => !screen || c.id === screen);
const picture = (c) => {
  const img = el('img');
  img.src = 'data:image/png;base64,' + c.image;
  img.alt = c.id + ' capture of ' + (c.title || 'the app');
  return img;
};

let running = 0;
export async function run(input) {
  running++;
  document.body.classList.add('running');
  try {
    if (input.op === 'replay' || input.op === 'open') tools.before = await full().catch(() => []);
    const state = await lab(input.op === 'launch' ? input : { ...input, detail: 'light' });
    if (input.op === 'replay') tools.tab = 'compare';
    return state;
  } catch (e) {
    toast(e, 'bad');
  } finally {
    if (!--running) document.body.classList.remove('running');
    hooks.changed();
  }
}
function describe(step, flow) {
  if (!step) return flow?.url ? 'Open ' + flow.url.replace(/^https?:\/\//, '') : 'Open the app';
  const what = step.text || step.selector;
  const names = {
    click: 'Tap',
    tap: 'Tap',
    fill: 'Type',
    type: 'Type',
    expect: 'Expect',
    key: 'Press',
    scroll: 'Scroll',
    back: 'Back',
    home: 'Home',
    swipe: 'Swipe',
    simulate: 'Set',
    inspect: 'Look at the screen',
    wait: 'Wait',
  };
  const verb = names[step.action] || step.action;
  if (step.action === 'fill') return 'Type "' + (step.value ?? '') + '" into ' + what;
  if (what) return verb + ' "' + what + '"';
  if (step.x != null) return verb + ' at ' + step.x + ', ' + step.y;
  if (step.value) return verb + ' ' + step.value;
  return verb;
}
function copyBox(content, label) {
  const box = el('div', null, 'copyBox');
  const code = el('pre', content);
  code.tabIndex = 0;
  const copy = button(label, async () => {
    try {
      await navigator.clipboard.writeText(content);
      copy.textContent = 'Copied ✓';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      copy.textContent = 'Selected · copy manually';
    }
  });
  box.append(code, copy);
  return box;
}
export async function connect() {
  try {
    const settings = await api({ op: 'setup' });
    const pane = el('div', null, 'setup');
    const tabs = el('div', null, 'tabs'),
      instructions = el('div');
    const activity = el('p', 'Waiting for the first MCP tool call…', 'good');
    activity.id = 'activity';
    if (tools.said) activity.textContent = tools.said;
    const choices = [
      ['claude', 'Claude Code'],
      ['codex', 'Codex'],
      ['json', 'Other MCP'],
    ];
    function select(key) {
      for (const [i, tab] of [...tabs.children].entries())
        tab.setAttribute('aria-pressed', String(choices[i][0] === key));
      const help =
        key === 'claude'
          ? 'Run in the project you are developing. Claude Code saves this locally for that project.'
          : key === 'codex'
            ? 'Run once to register Screenlab in your Codex user configuration.'
            : 'Merge this entry into your client’s MCP configuration.';
      instructions.replaceChildren(
        el('h3', key === 'json' ? '1. Add the server' : '1. Run in ' + settings.shell),
        el('p', help),
        copyBox(settings[key], key === 'json' ? 'Copy JSON' : 'Copy command'),
        el('h3', '2. Restart your CLI and try this prompt'),
        copyBox(
          'Use screenlab_state with detail "summary". Tell me which screens are open and give me the workspace URL. Do not change anything.',
          'Copy prompt',
        ),
        activity,
      );
    }
    for (const [key, name] of choices) tabs.append(button(name, () => select(key)));
    select('claude');
    pane.append(
      el('h2', 'Connect an agent'),
      el(
        'p',
        'One shared workspace at ' +
          location.origin +
          '. Your client can see captures and perform actions. Use test data only.',
      ),
      tabs,
      instructions,
    );
    $('detail').replaceChildren(pane);
    dialog.showModal();
    dialog.scrollTop = 0;
  } catch (e) {
    toast(e, 'bad');
  }
}
export async function devices() {
  const panel = el('div', null, 'setup');
  panel.append(el('h2', 'Connect your apps'), el('p', 'Looking for simulators and ADB connections…'));
  $('detail').replaceChildren(panel);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  let inventory;
  try {
    inventory = await api({ op: 'devices' });
  } catch (e) {
    panel.append(el('p', e.message, 'warn'));
    return;
  }
  panel.lastChild.textContent =
    'Choose dedicated test devices only. Opening replaces this journey and relaunches selected apps. Connected agents can inspect and interact with them.';
  const form = el('form', null, 'targetForm');
  const web = el('input');
  web.type = 'url';
  web.placeholder = 'https://example.org';
  web.value = stage.state?.flow?.url || '';
  const label = el('label', 'Web URL · optional');
  label.append(web);
  form.append(label);
  const fields = [];
  for (const [key, title, pkg] of [
    ['ios', 'iOS Simulator', 'Bundle ID'],
    ['android', 'Android Emulator or ADB device', 'Package name'],
  ]) {
    const group = el('fieldset');
    group.append(el('legend', title));
    const start = button('Start dedicated device', async () => {
      start.disabled = true;
      start.textContent = 'Starting…';
      try {
        await api({ op: 'boot', platform: key });
        if (dialog.open) await devices();
      } catch (e) {
        start.disabled = false;
        start.textContent = 'Retry';
        message.textContent = e.message;
      }
    });
    group.append(start);
    const available = inventory[key].devices.filter((d) => d.connected);
    if (!available.length) {
      group.append(el('p', inventory[key].hint || 'No connected devices.'));
      if (inventory[key].devices.length)
        group.append(el('small', inventory[key].devices.length + ' detected · none connected'));
    } else {
      const select = el('select');
      select.setAttribute('aria-label', title);
      select.append(new Option('Skip this platform', ''));
      for (const d of available)
        select.append(
          new Option(d.name ? d.name + ' · iOS ' + d.runtime + ' · ' + d.id.slice(0, 8) : d.id, d.id),
        );
      const app = el('input');
      app.placeholder = 'org.example.app';
      app.disabled = true;
      app.value = stage.state?.native.find((n) => n.id === key)?.app || '';
      const suggestions = el('select');
      suggestions.setAttribute('aria-label', title + ' installed apps');
      suggestions.hidden = true;
      suggestions.onchange = () => {
        if (suggestions.value) app.value = suggestions.value;
      };
      const listApps = button('List installed apps', async () => {
        const device = select.value;
        if (!device) return;
        listApps.disabled = true;
        message.textContent = '';
        try {
          const names = await api({ op: 'apps', platform: key, device });
          if (select.value !== device) return;
          if (!names.length)
            throw Error('No apps found. Install your app first or enter its identifier.');
          suggestions.replaceChildren(
            new Option('Select app…', ''),
            ...names.map((n) => new Option(n, n)),
          );
          suggestions.hidden = false;
        } catch (e) {
          message.textContent = e.message;
        } finally {
          listApps.disabled = !select.value;
        }
      });
      listApps.disabled = true;
      select.onchange = () => {
        listApps.disabled = !select.value;
        suggestions.hidden = true;
        app.required = !!select.value;
        app.disabled = !select.value;
      };
      const field = el('label', pkg);
      field.append(app);
      group.append(select, listApps, suggestions, field);
      const mode = el('select');
      if (key === 'ios') {
        mode.setAttribute('aria-label', 'iOS mode');
        mode.append(
          new Option('Live preview · view only', 'preview'),
          new Option('Interactive · AXe', 'axe'),
          new Option('XCTest · experimental', 'control'),
        );
        if (stage.state?.native.some((n) => n.id === 'ios' && !n.preview))
          mode.value = stage.state.cards.find((c) => c.id === 'ios')?.axe ? 'axe' : 'control';
        else if (inventory.ios.axe) mode.value = 'axe';
        group.append(mode);
      }
      fields.push({ key, select, app, mode });
    }
    form.append(group);
  }
  const message = el('p', null, 'warn');
  form.append(
    message,
    button('Refresh devices', devices),
    el('button', 'Open selected targets', 'primary'),
  );
  form.onsubmit = (e) => {
    e.preventDefault();
    const native = fields
      .filter((f) => f.select.value)
      .map((f) => ({
        platform: f.key,
        device: f.select.value,
        app: f.app.value.trim(),
        axe: f.mode.value === 'axe',
        preview: f.mode.value === 'preview',
      }));
    if (!native.length && !web.value) {
      message.textContent = 'Enter a web URL or connect a test device.';
      return;
    }
    dialog.close();
    tools.baseline = null;
    hooks.shared();
    run({ op: 'launch', native, flow: web.value ? { url: web.value, screens: tools.sizes } : {} });
  };
  panel.append(form);
}

export async function inspect(id) {
  const [c] = await full(id).catch(() => []);
  if (!c) return;
  const pane = el('div', null, 'setup');
  pane.append(el('h2', names(c)[0]), el('p', c.url || c.title || ''));
  const before = tools.baseline?.find((x) => x.id === id);
  const pair = el('div', null, before ? 'compare' : '');
  for (const shot of [before, c]) if (shot?.image) pair.append(picture(shot));
  pane.append(pair);
  const notes = [
    ...(c.metrics?.excess > 1 ? ['The page is ' + c.metrics.excess + ' px wider than the screen. Check ' + c.metrics.suspects.map((s) => s.selector).join(', ')] : []),
    ...(c.metrics?.controls ?? []).map((i) => i.issue + ': ' + (i.label || i.element) + ', ' + i.width + ' × ' + i.height),
    ...(c.metrics?.truncated ?? []).map((i) => 'cut-off text: ' + i.text),
    ...(c.targetHints ?? []).map((h) => 'small target: ' + h.label + ', ' + h.width + ' × ' + h.height + ' ' + h.unit),
    ...(c.logs ?? []).map((l) => 'console: ' + l),
  ];
  if (notes.length) {
    const list = el('ul');
    list.append(...notes.map((n) => el('li', n)));
    pane.append(el('h3', 'Worth checking'), list);
  }
  const tree = el('details');
  tree.append(el('summary', 'Accessibility tree'), el('pre', c.tree || 'Unavailable'));
  pane.append(tree);
  show(pane);
}
// A plain account of what went wrong on one screen, with the technical detail folded away.
export function problem(c) {
  const { history, flow, revision } = stage.state;
  const at = history.findLastIndex((h) => h.events.some((e) => e.id === c.id && e.error));
  const step = flow?.steps[at - 1];
  const raw = history[at]?.events.find((e) => e.id === c.id)?.error || c.error;
  const pane = el('div', null, 'setup problemBox');
  pane.append(el('h2', names(c)[0]));
  if (!c.error) {
    pane.append(el('p', 'The page is ' + c.metrics.excess + ' px wider than this screen, so it scrolls sideways.'));
    return show(pane, button('Inspect', () => inspect(c.id)));
  }
  pane.append(el('p', c.launchFailed ? 'The app did not open.' : c.captureFailed ? 'Lost the picture from this screen. Your app is still running.' : plain(raw, step)));
  const line = el('div', null, 'row wrap');
  const go = (input) => {
    dialog.close();
    run(input);
  };
  if (c.captureFailed || c.launchFailed) line.append(button('Try again', () => go({ op: 'refresh', target: c.id }), 'primary'));
  else if (at > 0 && raw !== 'Skipped after earlier failure')
    line.append(
      button('Carry on without this step', () => go({ op: 'recover', mode: 'drop', target: c.id, revision }), 'primary'),
      button('Do the step again', () => go({ op: 'recover', mode: 'retry', target: c.id, revision })),
    );
  const more = el('details');
  more.append(el('summary', 'Technical details'), el('pre', c.errorInfo?.detail || String(raw)));
  pane.append(line, more);
  show(pane);
}
export function conditions(c) {
  const modes = c.metrics
    ? ['light', 'dark', 'rotate', 'offline', 'online', 'reduce-motion', 'normal-motion', ...(c.runtime === 'chromium' ? ['slow-3g'] : [])]
    : ['light', 'dark', 'large-text', 'default-text', ...(c.axe ? ['reduce-motion', 'normal-motion'] : [])];
  const line = el('div', null, 'row wrap');
  for (const value of modes)
    line.append(
      button(value[0].toUpperCase() + value.slice(1).replaceAll('-', ' '), () => {
        dialog.close();
        act({ target: c.id, action: 'simulate', value });
      }),
    );
  const pane = el('div', null, 'setup');
  pane.append(el('h2', 'Appearance on ' + names(c)[0]), el('p', c.metrics ? 'Applies until this screen is opened again.' : 'Stays on the test device until you change it back.'), line);
  show(pane);
}

/* Drawer */
const tabs = { steps: 'Steps', widths: 'Widths', compare: 'Compare', saved: 'Saved' };
export function toggle(open = $('tools').hidden) {
  $('tools').hidden = !open;
  $('toolsButton').setAttribute('aria-expanded', String(open));
  draw();
}
export function draw() {
  const s = stage.state;
  $('compare').hidden = $('tools').hidden || tools.tab !== 'compare';
  if ($('tools').hidden || !s) return;
  if ($('tools').contains(document.activeElement) && document.activeElement.matches('input,select')) return;
  const bar = el('div', null, 'seg');
  for (const [key, name] of Object.entries(tabs)) {
    const b = button(name, () => {
      tools.tab = key;
      draw();
    });
    b.dataset.tab = key;
    b.setAttribute('aria-pressed', String(tools.tab === key));
    bar.append(b);
  }
  const pane = el('div', null, 'pane');
  $('tools').replaceChildren(bar, pane);
  ({ steps, widths, compare, saved })[tools.tab](pane, s);
}
function steps(pane, s) {
  const list = el('ol', null, 'steps');
  s.history.forEach(({ events }, i) => {
    const step = s.flow?.steps[i - 1];
    const failed = events.filter((e) => e.error);
    const li = el('li', describe(step, s.flow), failed.length ? 'failed' : '');
    if (failed.length) li.append(el('span', failed.map((e) => e.id).join(', ') + ': ' + plain(failed[0].error, step)));
    list.append(li);
  });
  const line = el('div', null, 'row wrap');
  const ready = !!s.flow;
  const replay = button('Replay all steps', () => confirm('Open the app again and repeat every step?') && run({ op: 'replay' }));
  const save = button('Save to a file', () => {
    const link = el('a');
    link.download = 'journey.json';
    link.href = URL.createObjectURL(new Blob([JSON.stringify(s.flow, null, 2)], { type: 'application/json' }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });
  replay.id = 'replay';
  replay.disabled = save.disabled = !ready;
  line.append(replay, save, button('Open a file', () => $('file').click()));
  pane.append(el('p', 'What you and the agent did on these screens. Replaying it after a change shows before and after.', 'fine'), line, list);
  if (!ready) return;
  const form = el('form', null, 'stack');
  form.id = 'action';
  const target = el('select'), action = el('select'), text = el('input'), value = el('input');
  target.append(new Option('Every screen', ''), ...s.cards.filter((c) => !c.preview).map((c) => new Option(names(c)[0], c.id)));
  if (stage.focus) target.value = stage.focus;
  for (const [k, v] of [['click', 'Tap'], ['fill', 'Type into'], ['expect', 'Expect text'], ['scroll', 'Scroll down']]) action.append(new Option(v, k));
  text.placeholder = 'Label or visible text';
  value.placeholder = 'Text to type';
  value.hidden = true;
  [target, action, text, value].forEach((n, i) => n.setAttribute('aria-label', ['Screen', 'Action', 'Label', 'Text to type'][i]));
  action.onchange = () => {
    text.hidden = action.value === 'scroll';
    value.hidden = action.value !== 'fill';
  };
  form.append(el('h3', 'Run one step'), target, action, text, value, el('button', 'Run step'));
  form.onsubmit = (e) => {
    e.preventDefault();
    const step = { action: action.value, target: target.value || undefined };
    if (step.action === 'scroll') step.value = 'down';
    else step.text = text.value;
    if (step.action === 'fill') step.value = value.value;
    document.activeElement.blur();
    run({ op: 'act', step });
  };
  pane.append(form);
}
function widths(pane, s) {
  const web = s.cards.filter((c) => c.metrics);
  if (!web.length) return pane.append(el('p', 'Open a web screen to check it at other widths.', 'fine'));
  const form = el('form', null, 'stack');
  form.id = 'scan';
  const screen = el('select');
  screen.setAttribute('aria-label', 'Screen to resize');
  screen.append(...web.map((c) => new Option(names(c)[0], c.id)));
  const field = (label, id, v) => {
    const l = el('label', label), i = el('input');
    Object.assign(i, { type: 'number', id, value: v, min: id === 'step' ? 1 : 240, max: id === 'step' ? 320 : 2560, required: true });
    l.append(i);
    return l;
  };
  form.append(el('p', 'Resizes one screen step by step and reports the widths where content stops fitting.', 'fine'), screen, field('From', 'from', 320), field('To', 'to', 480), field('Step', 'step', 16), el('button', 'Check widths', 'primary'));
  form.onsubmit = (e) => {
    e.preventDefault();
    document.activeElement.blur();
    run({ op: 'scan', scan: { target: screen.value, from: +$('from').value, to: +$('to').value, step: +$('step').value } });
  };
  pane.append(form);
  if (!s.scan) return;
  const bad = s.scan.measurements.filter((m) => m.excess > 1);
  const out = el('div');
  out.id = 'result';
  out.append(el('p', bad.length ? bad.length + ' of ' + s.scan.measurements.length + ' widths are too narrow for the content.' : 'Everything fits at ' + s.scan.measurements.length + ' widths.'));
  for (const e of s.scan.edges) out.append(el('p', 'Overflow ' + (e.overflow ? 'starts' : 'ends') + ' between ' + e.last + ' and ' + e.first + ' px'));
  const who = [...new Set(bad.flatMap((m) => m.suspects.map((x) => x.selector)))];
  if (who.length) out.append(el('p', 'Look at ' + who.join(', ')));
  pane.append(out);
}
async function compare(pane, s) {
  const pin = button(tools.baseline ? 'Clear the before picture' : 'Use the screens now as before', async () => {
    tools.baseline = tools.baseline ? null : await full();
    draw();
  });
  pin.id = 'pin';
  pane.append(el('p', 'Keep a before picture, make a change, then compare. Replaying steps does this by itself.', 'fine'), pin);
  const before = tools.baseline || (s.comparison && tools.before);
  const box = $('compare');
  if (!before?.length) return box.replaceChildren(el('p', 'Nothing to compare yet.', 'fine'));
  const now = await full();
  const bad = (c) => !!c.error || c.metrics?.excess > 1;
  box.replaceChildren(
    ...now.map((c) => {
      const b = before.find((x) => x.id === c.id);
      const verdict = !b ? 'New' : bad(b) && !bad(c) ? 'Fixed' : !bad(b) && bad(c) ? 'Broke' : bad(c) ? 'Still failing' : b.image === c.image ? 'Same' : 'Changed';
      const pair = el('article', null, 'pair ' + verdict.toLowerCase().replace(' ', '-'));
      const h = el('h3', names(c)[0]);
      h.append(el('span', verdict, 'tag'));
      const sides = el('div', null, 'sides');
      for (const [label, shot] of [['Before', b], ['After', c]]) {
        const fig = el('figure');
        fig.append(el('figcaption', label), shot?.image ? picture(shot) : el('div', 'No picture', 'none'));
        sides.append(fig);
      }
      pair.append(h, sides);
      return pair;
    }),
  );
}
// Persist only when explicitly requested, per browser origin. No URLs or accessibility text.
let archive;
function storeFrames(mode, fn) {
  if (!archive)
    archive = new Promise((resolve, reject) => {
      const request = indexedDB.open('screenlab-visuals', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('versions', { keyPath: 'time' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  return archive.then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction('versions', mode);
        const req = fn(tx.objectStore('versions'));
        tx.oncomplete = () => resolve(req?.result);
        tx.onabort = () => reject(tx.error);
      }),
  );
}
async function saved(pane) {
  const rows = await storeFrames('readonly', (store) => store.getAll()).catch(() => []);
  const save = button('Save these screens', async () => {
    const cards = (await full()).filter((c) => c.image && !c.error).map(({ id, image, width, height, title }) => ({ id, image, width, height, title }));
    if (!cards.length) return toast('No pictures to save yet.');
    await storeFrames('readwrite', (store) => {
      store.put({ time: Date.now(), cards });
      const keys = store.getAllKeys();
      keys.onsuccess = () => keys.result.slice(0, -12).forEach((k) => store.delete(k));
    });
    draw();
  }, 'primary');
  save.id = 'saveNow';
  pane.append(el('p', 'Pictures stay in this browser. The newest 12 sets are kept and may show private content.', 'fine'), save);
  for (const entry of rows.reverse()) {
    const set = button(null, () => {
      tools.baseline = entry.cards;
      tools.tab = 'compare';
      draw();
    }, 'version');
    set.title = 'Compare with the screens now';
    set.append(...entry.cards.slice(0, 4).map(picture), el('span', new Date(entry.time).toLocaleString()));
    pane.append(set);
  }
  if (rows.length)
    pane.append(button('Delete all saved pictures', async () => {
      if (!confirm('Delete all saved pictures in this browser?')) return;
      await storeFrames('readwrite', (store) => store.clear());
      draw();
    }));
}
export function setup(given) {
  hooks = given;
  $('toolsButton').onclick = () => toggle();
  $('connect').onclick = connect;
  $('devices').onclick = devices;
  $('file').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const flow = JSON.parse(await file.text());
      if (confirm('Run the steps in ' + file.name + '? Use only files you trust.')) await run({ op: 'open', flow });
    } catch {
      toast('That file is not a saved Screenlab journey.', 'bad');
    }
  };
}
