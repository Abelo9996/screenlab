const $ = (id) => document.getElementById(id);
const dialog = document.querySelector('dialog');
const el = (name, text, cls) => {
  const n = document.createElement(name);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
function button(label, fn) {
  const b = el('button', label);
  b.type = 'button';
  b.onclick = fn;
  return b;
}
let state,
  baseline,
  pending = false,
  custom;
async function api(input) {
  const response = await fetch('/api', {
    method: 'POST',
    headers: { 'x-screenlab': '1', 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error);
  return data;
}
function error(e) {
  $('error').hidden = !e;
  $('error').textContent = e?.message || '';
}
async function run(input) {
  if (pending) return;
  pending = true;
  error();
  $('status').textContent = input.op === 'scan' ? 'Scanning widths…' : 'Capturing…';
  document.querySelector('main').inert = true;
  try {
    render(await api(input));
  } catch (e) {
    error(e);
    $('status').textContent = 'Failed';
  } finally {
    pending = false;
    document.querySelector('main').inert = false;
  }
}
function list(id, values) {
  const s = $(id),
    old = s.value;
  s.replaceChildren(...values.map((v) => new Option(v || 'All screens', v)));
  if (values.includes(old)) s.value = old;
}
function picture(card) {
  const img = el('img');
  img.src = 'data:image/png;base64,' + card.image;
  img.alt = card.id + ' capture of ' + card.title;
  return img;
}
function verdict(c) {
  return c.error
    ? 'Failed'
    : c.metrics?.excess > 1
      ? '+' + c.metrics.excess + ' px'
      : c.metrics
        ? 'Fits'
        : 'Captured';
}
function inspect(c) {
  const detail = $('detail');
  detail.replaceChildren(el('h2', c.id + ' / ' + c.title), el('p', c.url || c.runtime));
  const pair = el('div');
  const before = baseline?.cards.find((x) => x.id === c.id);
  if (before) pair.className = 'compare';
  for (const card of [before, c].filter(Boolean)) {
    const fig = el('figure');
    fig.append(
      el(
        'figcaption',
        (card === before ? 'Baseline' : 'Current') +
          ' · ' +
          verdict(card) +
          ' · ' +
          (card.width || '—') +
          ' × ' +
          (card.height || '—'),
      ),
    );
    if (card.image) fig.append(picture(card));
    if (card.error) fig.append(el('pre', card.error, 'warn'));
    pair.append(fig);
  }
  detail.append(pair);
  if (c.metrics?.suspects.length)
    detail.append(
      el('h2', 'Check width, wrapping and min-width'),
      el('pre', JSON.stringify(c.metrics.suspects, null, 2)),
    );
  if (c.logs?.length) detail.append(el('h2', 'Console errors'), el('pre', c.logs.join('\n')));
  detail.append(el('h2', 'Accessibility tree'), el('pre', c.tree || 'Unavailable'));
  dialog.showModal();
  dialog.scrollTop = 0;
}
function card(c) {
  const box = el('div', null, 'card');
  box.style.setProperty('--weight', Math.max(0.5, (c.width || 390) / 520));
  const head = el('h3', c.id);
  head.append(el('span', verdict(c), 'tag ' + (c.error || c.metrics?.excess > 1 ? 'warn' : '')));
  const frame = el('div', null, 'stage');
  if (c.image) {
    const img = picture(c);
    if (!c.error) {
      img.className = 'interactive';
      img.title = 'Click to tap this screen';
      img.onclick = (e) => {
        const r = img.getBoundingClientRect();
        run({
          op: 'act',
          step: {
            action: 'tap',
            target: c.id,
            x: Math.floor(((e.clientX - r.left) * c.width) / r.width),
            y: Math.floor(((e.clientY - r.top) * c.height) / r.height),
          },
        });
      };
    }
    frame.append(img);
  } else frame.append(el('p', 'Capture unavailable'));
  const bar = el('div', null, 'bar');
  bar.append(
    el('span', c.width ? c.width + ' × ' + c.height : 'No image', 'dims'),
    button(baseline ? 'Compare ↗' : 'Inspect ↗', () => inspect(c)),
  );
  box.append(head, frame, bar);
  return box;
}
function render(data) {
  state = data;
  $('engine').textContent = [data.engine, ...data.native.map((n) => n.id)].join(' / ');
  $('status').textContent = data.busy ? 'Running…' : 'Local';
  if (document.activeElement !== $('url')) $('url').value = data.flow?.url || '';
  $('count').textContent = data.cards.length + ' screens';
  $('wall').replaceChildren(...data.cards.map(card));
  if (!data.cards.length) {
    const empty = el('div', null, 'empty');
    empty.append(
      el('h2', 'See one site at three widths'),
      el('p', 'Open a URL above or start with a live example.'),
      button('Try Wikipedia ↗', () => run({ op: 'open', flow: { url: 'https://www.wikipedia.org/' } })),
    );
    $('wall').append(empty);
  }
  $('pin').textContent = baseline ? 'Clear baseline' : 'Pin baseline';
  list('target', ['', ...data.cards.map((c) => c.id)]);
  list('screen', data.flow?.screens.map((s) => s.id) || []);
  for (const id of ['pin', 'save', 'replay']) $(id).disabled = !data.flow;
  $('action').hidden = !data.flow;
  $('scan').hidden = !$('screen').value;
  $('history').replaceChildren();
  if (!data.history.length) $('history').textContent = 'Actions will appear here as you work.';
  data.history.forEach(({ action, events }, i) => {
    const s = data.flow.steps[i - 1];
    const row = el(
      'div',
      String(i).padStart(2, '0') +
        '   ' +
        action +
        ' ' +
        (s?.text || s?.selector || '') +
        '  ·  ' +
        events.map((e) => e.id).join(', '),
      'row',
    );
    for (const e of events) if (e.error) row.append(el('p', e.id + ' · ' + e.error, 'warn'));
    if (i && i === data.history.length - 1)
      row.append(
        button('Remove last step & replay', () => {
          const flow = { ...data.flow, steps: data.flow.steps.slice(0, -1) };
          delete flow.scan;
          if (confirm('Start over and repeat all remaining steps?')) run({ op: 'open', flow });
        }),
      );
    $('history').prepend(row);
  });
  $('change').hidden = !data.comparison;
  if (data.comparison) {
    const compact = (s) =>
      s.screens
        .map(
          (c) =>
            c.id +
            ' ' +
            (c.error ? 'failed' : c.overflow == null ? 'captured' : c.overflow + ' px overflow'),
        )
        .join(', ') +
      (s.overflowingWidths ? ' · ' + s.overflowingWidths.length + ' overflowing samples' : '');
    $('change').textContent =
      'Before: ' + compact(data.comparison.before) + '  →  Replay: ' + compact(data.comparison.after);
  }
  const scan = data.scan;
  $('result').textContent = 'Find where the page starts or stops overflowing horizontally.';
  if (scan) {
    const bad = scan.measurements.filter((m) => m.excess > 1);
    $('result').textContent =
      scan.id + ' · ' + bad.length + ' of ' + scan.measurements.length + ' sampled widths overflow.';
    for (const e of scan.edges)
      $('result').append(
        el(
          'p',
          e.last + ' → ' + e.first + ' px · overflow ' + (e.overflow ? 'starts' : 'ends'),
          e.overflow ? 'warn' : 'good',
        ),
      );
    const suspects = [...new Set(bad.flatMap((m) => m.suspects.map((s) => s.selector)))];
    if (suspects.length)
      $('result').append(el('p', 'Check min-width and wrapping on ' + suspects.join(', ')));
  }
}
$('open').onsubmit = (e) => {
  e.preventDefault();
  run({ op: 'open', flow: { url: $('url').value || undefined, screens: custom } });
};
$('sizes').onclick = () => {
  const form = el('form');
  const specs = custom || state?.flow?.screens;
  const screens = specs?.length
    ? specs
    : [
        { id: 'phone', width: 390, height: 844 },
        { id: 'tablet', width: 768, height: 1024 },
        { id: 'laptop', width: 1366, height: 860 },
      ];
  const fields = screens.map((s) => {
    const label = el('label', s.id + ' · width × height');
    const inputs = [s.width, s.height].map((n) => {
      const i = el('input');
      Object.assign(i, { type: 'number', min: 240, max: 2560, required: true, value: n });
      label.append(i);
      return i;
    });
    form.append(label);
    return inputs;
  });
  form.append(el('button', 'Use sizes'));
  form.onsubmit = (e) => {
    e.preventDefault();
    custom = screens.map((s, i) => ({ ...s, width: +fields[i][0].value, height: +fields[i][1].value }));
    $('sizes').textContent = 'Custom sizes';
    dialog.close();
  };
  $('detail').replaceChildren(el('h2', 'Viewports for the next open'), form);
  dialog.showModal();
};
$('actionType').onchange = () => {
  const a = $('actionType').value;
  $('text').hidden = !['fill', 'click', 'expect'].includes(a);
  $('value').hidden = !['key', 'fill'].includes(a);
  $('direction').hidden = a !== 'scroll';
};
$('action').onsubmit = (e) => {
  e.preventDefault();
  const step = { action: $('actionType').value, target: $('target').value || undefined };
  if (!$('text').hidden) step.text = $('text').value;
  if (!$('value').hidden) step.value = $('value').value;
  if (!$('direction').hidden) step.value = $('direction').value;
  run({ op: 'act', step });
};
$('scan').onsubmit = (e) => {
  e.preventDefault();
  run({
    op: 'scan',
    scan: {
      target: $('screen').value,
      from: +$('from').value,
      to: +$('to').value,
      step: +$('step').value,
    },
  });
};
$('pin').onclick = () => {
  baseline = baseline ? null : state;
  render(state);
};
$('replay').onclick = () => run({ op: 'replay' });
$('save').onclick = () => {
  const link = el('a');
  link.download = 'journey.json';
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(state.flow, null, 2)], { type: 'application/json' }),
  );
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
$('load').onclick = () => $('file').click();
$('file').onchange = async (e) => {
  try {
    const f = e.target.files[0];
    if (!f) return;
    const flow = JSON.parse(await f.text());
    if (confirm('Run the steps in ' + f.name + '? Use only trusted journeys and test data.'))
      await run({ op: 'open', flow });
  } catch (err) {
    error(err);
  } finally {
    e.target.value = '';
  }
};
async function poll() {
  try {
    if (pending) return;
    const r = await api({ op: 'poll' });
    if (pending) return;
    if (r.busy) $('status').textContent = 'Running…';
    else if (state?.revision !== r.revision || $('status').textContent === 'Disconnected')
      await run({ op: 'state' });
    else $('status').textContent = 'Local';
  } catch {
    $('status').textContent = 'Disconnected';
  } finally {
    setTimeout(poll, 1300);
  }
}
poll();
