import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, readdir, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';
import { Chats, brief, listProjects } from '../lib/chat.js';
import { Workspaces } from '../lib/workspaces.js';
import { Lab } from '../lib/lab.js';

const until = async (fn) => {
  for (let i = 0; i < 200; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw Error('Timed out');
};
test('several chats run in one project, survive a restart and send only what changed', { skip: process.platform === 'win32' }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'screenlab-chat-'));
  const old = { PATH: process.env.PATH, SCREENLAB_PROJECTS: process.env.SCREENLAB_PROJECTS };
  t.after(async () => {
    Object.assign(process.env, old);
    if (!old.SCREENLAB_PROJECTS) delete process.env.SCREENLAB_PROJECTS;
    await rm(dir, { recursive: true, force: true });
  });
  // Echoes its arguments, so the test can see what each type of chat is allowed to do.
  await writeFile(
    join(dir, 'claude'),
    `#!${process.execPath}
const out = (o) => console.log(JSON.stringify(o));
process.stdin.on('data', () => {
  out({ type: 'system', subtype: 'init', session_id: 'abc' });
  out({ type: 'assistant', message: { content: [{ type: 'text', text: process.argv.slice(2).join(' ') }] } });
  out({ type: 'result' });
});`,
    { mode: 0o755 },
  );
  process.env.PATH = dir + delimiter + process.env.PATH;
  process.env.SCREENLAB_PROJECTS = join(dir, 'projects');
  const root = join(dir, 'projects', 'timer');
  await mkdir(root, { recursive: true });
  await writeFile(join(root, 'package.json'), '{}');
  const sent = [];
  const chats = new Chats(1, (m) => sent.push(m));
  const build = await chats.start({ idea: 'Add a pause button', root });
  const review = await chats.start({ idea: 'Check spacing', root, type: 'review' });
  await assert.rejects(chats.start({ idea: 'x', type: 'test', name: 'missing' }), /Choose a project/);
  await until(() => chats.list().every((c) => c.status === 'idle' && c.last));
  const said = (id) => chats.view(id).messages.at(-1).text;
  assert.match(said(build.id), /acceptEdits/);
  assert.doesNotMatch(said(build.id), /disallowedTools/);
  assert.match(said(review.id), /--permission-mode default --disallowedTools Edit,Write/);
  assert.deepEqual((await listProjects(chats.list())).map((p) => p.name), ['timer']);
  const { rev } = chats.view(build.id);
  assert.equal(chats.view(build.id, rev).messages.length, 0);
  chats.rename(build.id, 'Pause');
  assert.ok(sent.some((m) => m.chat?.title === 'Pause'));
  chats.close();
  assert.deepEqual(await readdir(root), ['package.json'], 'chats leave no files in the project');

  const again = new Chats(1);
  await again.ready;
  assert.equal(again.list().length, 2);
  assert.equal(again.view(build.id).title, 'Pause');
  again.send(build.id, 'Make it blue');
  await until(() => again.view(build.id).status === 'idle' && /--resume abc/.test(again.view(build.id).messages.at(-1).text));
  await again.remove(review.id);
  assert.equal(again.list().length, 1);
  again.close();
});
test('test and review chats are told not to change files', () => {
  assert.match(brief('/x', ['web'], true, 'test'), /Do not change any project files/);
  assert.match(brief('/x', ['web'], true, 'fix'), /reproduce the problem/);
});
test('a native device moves to the project that opens it last, and back on resume', async () => {
  const main = new Lab();
  const spaces = new Workspaces(main, () => ({}));
  const make = (lab) => {
    const d = { id: 'ios', device: 'SIM', app: 'x', opens: 0, async open() { this.opens++; }, async close() {} };
    lab.native = lab.sessions = [d];
    lab.cards = [{ id: 'ios' }];
    lab.flow = {};
    return d;
  };
  const a = spaces.get('/a'), b = spaces.get('/b');
  assert.equal(spaces.get('/a'), a);
  const da = make(a), db = make(b);
  await b.claim([db]);
  assert.ok(a.paused.has('ios') && a.state().native[0].released);
  await a.run({ op: 'pause', target: 'ios', paused: false });
  assert.equal(da.opens, 1);
  assert.ok(!a.paused.has('ios') && b.paused.has('ios') && db.released);
  await spaces.close();
});
