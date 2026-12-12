import test from 'node:test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { command, journey, explain } from '../lib/lab.js';

// One vocabulary: every command the docs and help text show must pass the schema the CLI,
// MCP tools and dashboard all share. A renamed field fails here, not in a user's terminal.
const root = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
const docs = ['README.md', 'docs/AGENTS.md', 'docs/LIVE.md', 'docs/CI.md', 'docs/START.md', 'docs/TERMINAL.md'];
const help = execFileSync(process.execPath, [fileURLToPath(new URL('bin/screenlab.js', root)), 'send', '--help'], {
  encoding: 'utf8',
});

function sends(text) {
  return [...text.matchAll(/screenlab(?:\.js)? send '(\{.*?\})'/g)].map((m) => m[1]);
}

test('every send example in the docs and send --help validates', () => {
  const examples = [help, ...docs.map(read)].flatMap(sends);
  assert.ok(examples.length >= 8, 'expected examples, found ' + examples.length);
  for (const raw of examples) {
    const parsed = command.safeParse(JSON.parse(raw));
    assert.ok(parsed.success, raw + ' -> ' + (parsed.success || explain(parsed.error)));
  }
});

test('MCP tool examples in AGENTS.md validate as their op', () => {
  const rows = [...read('docs/AGENTS.md').matchAll(/^\| screenlab_(\w+) \| `(\{.*\})` \|$/gm)];
  assert.equal(rows.length, 8);
  for (const [, op, raw] of rows) {
    const { confirm, ...input } = JSON.parse(raw);
    if (op === 'replay') assert.equal(confirm, true);
    const parsed = command.safeParse({ op, ...input });
    assert.ok(parsed.success, op + ' ' + raw + ' -> ' + (parsed.success || explain(parsed.error)));
  }
  for (const raw of read('docs/AGENTS.md').match(/`\{"(?:refresh|detail)".*?\}`/g)) {
    assert.ok(command.safeParse({ op: 'state', ...JSON.parse(raw.slice(1, -1)) }).success, raw);
  }
});

test('journey examples in the docs validate', () => {
  for (const f of docs) {
    for (const [, raw] of read(f).matchAll(/```json\n(\{[\s\S]*?\})\n```/g)) {
      const value = JSON.parse(raw);
      if (!('steps' in value || 'url' in value)) continue;
      const parsed = journey.safeParse(value);
      assert.ok(parsed.success, f + ' -> ' + (parsed.success || explain(parsed.error)));
    }
  }
});

test('validation errors are one readable line', () => {
  for (const bad of [
    { op: 'nope' },
    { op: 'act', step: { action: 'tap', x: 1 } },
    { op: 'act', step: { action: 'wait' } },
    { op: 'state', screnn: 'ios' },
  ]) {
    const message = explain(command.safeParse(bad).error);
    assert.ok(message.length < 160 && !message.includes('\n'), JSON.stringify(bad) + ' -> ' + message);
  }
});

test('see, tap and type by label map onto the recorded step names', async () => {
  const { canonical } = await import('../lib/lab.js');
  const ok = (step) => command.safeParse({ op: 'act', step });
  for (const step of [
    { action: 'see' },
    { action: 'tap', text: 'Continue' },
    { action: 'tap', target: 'ios', x: 10, y: 20 },
    { action: 'type', text: 'Email', value: 'a@b.co' },
    { action: 'type', target: 'ios', value: 'Ada' },
    { action: 'expect', text: 'Welcome' },
    { action: 'swipe', target: 'ios', x: 1, y: 600, endX: 1, endY: 200 },
    { action: 'wait', value: 'stable' },
  ])
    assert.ok(ok(step).success, JSON.stringify(step));
  assert.ok(!ok({ action: 'tap', text: 'Go', x: 1, y: 1 }).success);
  assert.ok(!ok({ action: 'type', value: 'Ada' }).success);
  assert.equal(canonical({ action: 'see' }).action, 'inspect');
  assert.equal(canonical({ action: 'tap', text: 'Continue' }).action, 'click');
  assert.equal(canonical({ action: 'tap', target: 'ios', x: 1, y: 2 }).action, 'tap');
  assert.equal(canonical({ action: 'type', selector: '#email', value: 'x' }).action, 'fill');
  assert.equal(canonical({ action: 'type', target: 'ios', value: 'x' }).action, 'type');
});

test('a journey written with the new names records the stored names', async () => {
  const { Lab } = await import('../lib/lab.js');
  const lab = new Lab();
  const seen = [];
  lab.native = [
    {
      id: 'ios',
      app: 'x',
      async open() {},
      async act(s) {
        seen.push(s.action);
      },
      async read() {
        return { id: 'ios', image: 'AA', width: 1, height: 1 };
      },
      async close() {},
    },
  ];
  const state = await lab.run({
    op: 'open',
    flow: {
      steps: [
        { action: 'tap', text: 'Continue' },
        { action: 'type', text: 'Email', value: 'a@b.co' },
        { action: 'see' },
      ],
    },
  });
  assert.deepEqual(seen, ['click', 'fill', 'inspect']);
  assert.deepEqual(
    state.flow.steps.map((s) => s.action),
    ['click', 'fill'],
  );
  await lab.close();
});

test('step examples in the AGENTS.md table validate', () => {
  const rows = [...read('docs/AGENTS.md').matchAll(/^\| [a-z, ]+ \| .* \| `(\{"action".*\})` \|$/gm)];
  assert.equal(rows.length, 8);
  for (const [, raw] of rows) {
    const parsed = command.safeParse({ op: 'act', step: JSON.parse(raw) });
    assert.ok(parsed.success, raw + ' -> ' + (parsed.success || explain(parsed.error)));
  }
});
