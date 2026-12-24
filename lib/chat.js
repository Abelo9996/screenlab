import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setup } from './setup.js';

// Chats run a coding agent CLI inside one project folder and stream its work to the dashboard.
export const projectsRoot = () => resolve(process.env.SCREENLAB_PROJECTS || join(homedir(), 'Screenlab'));
export function slug(text) {
  return (
    String(text)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
      .replace(/-+$/, '') || 'app'
  );
}
export const openRoots = new Set();
export function models() {
  let codex = [];
  try {
    const cache = JSON.parse(readFileSync(join(homedir(), '.codex', 'models_cache.json'), 'utf8'));
    codex = cache.models
      .filter((m) => m.visibility === 'list')
      .map((m) => ({ id: m.slug, name: m.display_name || m.slug, efforts: (m.supported_reasoning_levels || []).map((r) => r.effort), effort: m.default_reasoning_level }));
  } catch {}
  const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];
  return {
    claude: [
      { id: '', name: 'Default model', efforts, effort: '' },
      ...['opus', 'sonnet', 'haiku', 'fable'].map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1), efforts, effort: '' })),
    ],
    codex: codex.length ? codex : [{ id: '', name: 'Codex default', efforts, effort: '' }],
    custom: [{ id: '', name: 'Set in the command', efforts: [], effort: '' }],
  };
}
export function insideProjects(dir) {
  if (openRoots.has(resolve(dir))) return true;
  const root = projectsRoot();
  const full = resolve(dir);
  return full === root || full.startsWith(root + sep);
}
// Folders under the Screenlab root plus every folder that has a chat or open screens.
export async function listProjects(chats = [], open = []) {
  const root = projectsRoot();
  const names = await readdir(root, { withFileTypes: true }).catch(() => []);
  const rows = new Map();
  const add = (dir, updated = 0) => {
    const row = rows.get(dir) ?? { name: dir ? basename(dir) : 'Shared screens', root: dir, updated: 0 };
    row.updated = Math.max(row.updated, updated);
    rows.set(dir, row);
    return row;
  };
  for (const d of names) if (d.isDirectory() && !d.name.startsWith('.')) add(join(root, d.name));
  for (const c of chats) add(c.root, c.updated);
  for (const dir of open) add(dir).open = true;
  return [...rows.values()].sort((a, b) => b.updated - a.updated || a.name.localeCompare(b.name));
}
// Completes a folder path as the user types it.
export async function folders(path = '') {
  const full = path.trim().replace(/^~(?=$|\/)/, homedir()) || homedir() + sep;
  const dir = full.endsWith(sep) ? full : dirname(full);
  const start = full.endsWith(sep) ? '' : basename(full).toLowerCase();
  const names = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return names
    .filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name.toLowerCase().startsWith(start))
    .slice(0, 12)
    .map((d) => join(dir, d.name));
}

// What a chat is for. Test and review chats look and report; they do not edit the project.
export const types = {
  build: { edits: true, brief: 'This is a Build chat: make what the user asks for and show it working on the screens.' },
  fix: {
    edits: true,
    brief:
      'This is a Fix chat. First reproduce the problem on a screen, then make the smallest change that fixes it, then repeat the same steps on every screen and say what you saw before and after.',
  },
  test: {
    edits: false,
    brief:
      'This is a Test chat. Use the app the way a first-time user would, on every screen: tap through the main flows, type real-looking test data, try mistakes and going back. Do not change any project files. Finish with a short list of problems, worst first, each with the screen, the steps and what a person would see.',
  },
  review: {
    edits: false,
    brief:
      'This is a Review chat. Look closely at every screen for layout, spacing, readability, contrast, wording and consistency between platforms. Do not change any project files. Finish with a short list of suggested changes, most useful first, each naming the screen.',
  },
};
export function brief(root, platforms, existing, type = 'build') {
  const wanted = platforms?.length ? platforms.join(', ') : 'web, ios and android';
  const { edits, brief: purpose } = types[type];
  return [
    'You are working inside Screenlab. The user watches live web, iOS and Android screens next to this chat, so show work on screen instead of describing it.',
    'Project folder: ' + root + '.' + (edits ? ' Create and edit files only inside it.' : ''),
    purpose,
    'Target platforms for this chat: ' + wanted + '.',
    existing
      ? 'This is an existing project. Work in this folder directly; do not copy it elsewhere or scaffold a new app. Check package.json scripts, install dependencies if missing, then open the screens.'
      : 'For a new app use Capacitor: a Vite web app (npm create vite@latest . -- --template vanilla-ts unless the idea needs React), then npm i @capacitor/core @capacitor/cli and the platform packages, npx cap init with an id like org.example.<name> and webDir dist, npx cap add ios and/or android, npm run build, npx cap sync.',
    'Screenlab manages devices. Never boot a simulator yourself. Preview web plus at most one native platform at a time.',
    'Open the screens early: the user is watching an empty stage until you do. Do not spend more than a few steps reading before you call screenlab_preview. As soon as the web app runs, call the screenlab_preview tool with the target platforms. It starts the dev server, builds and installs native debug apps with live reload and opens every screen. Call it again after adding a platform or native plugin.',
    (edits ? 'After each change, call' : 'Call') +
      ' screenlab_state with refresh true and look at every screen. Use screenlab_act to tap and type through the app like a user would. ' +
      (edits
        ? 'Fix what looks wrong on any screen before you say a task is done, and never claim something works without checking a screen.'
        : 'Never report something you did not see on a screen.'),
    'When a tool fails, sort it out yourself or say in one plain sentence what the user will notice. Do not give the user commands to run.',
    'Keep chat replies short: say what you ' + (edits ? 'changed and what you checked.' : 'checked and what you found.'),
  ].join('\n');
}

function mcpConfig(port, root) {
  const cfg = JSON.parse(setup(port).json).mcpServers.screenlab;
  cfg.args = cfg.args.filter((a) => a !== '--start');
  return { ...cfg, env: { ...(cfg.env || {}), SCREENLAB_PROJECT: root } };
}

function summarize(name, input = {}) {
  const short = (s) => String(s).replace(/\s+/g, ' ').slice(0, 160);
  if (name === 'Bash') return 'Ran ' + short(input.command);
  if (/^(Write|Edit|MultiEdit)$/.test(name)) return (name === 'Write' ? 'Wrote ' : 'Edited ') + short(input.file_path || '');
  if (name === 'Read') return 'Read ' + short(input.file_path || '');
  if (name.startsWith('mcp__screenlab__')) return 'Screenlab: ' + name.slice(16).replace(/_/g, ' ');
  return name + (input.description ? ': ' + short(input.description) : '');
}

const quiet = new Set(['ToolSearch', 'TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList']);
function failure(content) {
  const text = typeof content === 'string' ? content : (content || []).map((c) => c.text || '').join(' ');
  try {
    const data = JSON.parse(text);
    const card = data.cards?.find((c) => c.error);
    return String(data.error || card?.error || 'see the screens').slice(0, 200);
  } catch {
    return text.replace(/<\/?tool_use_error>/g, '').split('\n')[0].slice(0, 200);
  }
}

// Stored outside the projects, so a user's repository never gains files it did not ask for.
const store = () => join(projectsRoot(), '.screenlab', 'chats');
const kept = ['id', 'client', 'type', 'title', 'idea', 'root', 'platforms', 'command', 'model', 'effort'];
const saved = [...kept, 'existing', 'session', 'messages', 'count', 'created', 'updated'];

export class Chats {
  constructor(port, send = () => {}) {
    this.port = port;
    this.tell = send;
    this.sessions = new Map();
    this.ready = this.load();
  }
  async load() {
    for (const name of await readdir(store()).catch(() => [])) {
      if (!name.endsWith('.json')) continue;
      try {
        const data = JSON.parse(await readFile(join(store(), name), 'utf8'));
        if (!data.id || !data.root || !types[data.type]) continue;
        openRoots.add(data.root);
        const rev = 1 + Math.max(0, ...data.messages.map((m) => m.rev || 0));
        this.sessions.set(data.id, { ...this.blank(), ...data, rev });
      } catch {}
    }
  }
  blank() {
    return { draft: '', tools: new Map(), messages: [], status: 'idle', asks: new Map(), queue: [], count: 0, rev: 1, allowAll: false };
  }
  save(s) {
    clearTimeout(s.saving);
    s.saving = null;
    if (!this.sessions.has(s.id)) return;
    try {
      mkdirSync(store(), { recursive: true, mode: 0o700 });
      const file = join(store(), s.id + '.json');
      writeFileSync(file + '.tmp', JSON.stringify(Object.fromEntries(saved.map((k) => [k, s[k]]))), { mode: 0o600 });
      renameSync(file + '.tmp', file);
    } catch {}
  }
  // Tells the dashboard a chat moved on. It fetches only the messages after the revision it has.
  changed(s) {
    s.rev++;
    s.updated = Date.now();
    s.saving ??= setTimeout(() => this.save(s), 800);
    this.tell({ e: 'chat', rev: s.rev, chat: this.summary(s) });
  }
  touch(s, m) {
    m.rev = s.rev + 1;
    this.changed(s);
  }
  add(s, role, text, extra = {}) {
    const m = { n: ++s.count, role, text: String(text ?? ''), time: Date.now(), ...extra };
    s.messages.push(m);
    if (s.messages.length > 400) s.messages.splice(0, s.messages.length - 400);
    this.touch(s, m);
    return m;
  }
  find(id) {
    const s = this.sessions.get(id);
    if (!s) throw Error('That chat is no longer here');
    return s;
  }
  settings(id, { model, effort }) {
    const s = this.find(id);
    if (model !== undefined) s.model = model;
    if (effort !== undefined) s.effort = effort;
    // Claude keeps one process per chat, so restart it with --resume when it is idle.
    if (s.client === 'claude' && s.child && s.status !== 'working') {
      s.stopping = true;
      const old = s.child;
      s.child = null;
      old.kill('SIGTERM');
    }
    this.add(s, 'note', 'Model: ' + (s.model || 'default') + (s.effort ? ' · effort ' + s.effort : ''));
  }
  rename(id, title) {
    const s = this.find(id);
    if (title?.trim()) s.title = title.trim().slice(0, 80);
    this.changed(s);
  }
  async remove(id) {
    const s = this.find(id);
    this.stop(id);
    this.sessions.delete(id);
    clearTimeout(s.saving);
    await rm(join(store(), s.id + '.json'), { force: true });
    this.tell({ e: 'chat', removed: id });
    return { removed: id };
  }
  async start({ client = 'claude', type = 'build', idea, root, name, platforms, command, model, effort, folder }) {
    if (!['claude', 'codex', 'custom'].includes(client)) throw Error('Choose claude, codex or custom');
    if (!Object.hasOwn(types, type)) throw Error('Choose build, fix, test or review');
    if (!idea?.trim()) throw Error('Describe what to do');
    if (client === 'custom' && !/\{prompt\}/.test(command || ''))
      throw Error('A custom CLI command must contain {prompt}, for example: gemini -p {prompt}');
    await this.ready;
    let dir = resolve(root || join(projectsRoot(), slug(name || idea)));
    let existing = false;
    if (folder?.trim()) {
      dir = resolve(folder.trim().replace(/^~(?=$|\/)/, homedir()));
      if (!(await stat(dir).catch(() => null))?.isDirectory()) throw Error('No folder at ' + dir);
      openRoots.add(dir);
      existing = true;
    } else if (!insideProjects(dir)) throw Error('Projects live under ' + projectsRoot());
    else existing = (await readdir(dir).catch(() => [])).some((n) => !n.startsWith('.'));
    if (!existing && !types[type].edits) throw Error('Choose a project to ' + type + ' first.');
    await mkdir(dir, { recursive: true });
    const s = {
      ...this.blank(),
      id: randomUUID(),
      client,
      type,
      idea: idea.trim(),
      title: idea.trim().replace(/\s+/g, ' ').slice(0, 70),
      root: dir,
      platforms: platforms?.length ? platforms : ['web', 'ios', 'android'],
      command,
      model: model ?? (client === 'codex' ? models().codex[0]?.id : ''),
      effort: effort ?? '',
      existing,
      created: Date.now(),
    };
    this.sessions.set(s.id, s);
    this.add(s, 'user', s.idea);
    this.turn(s, s.idea);
    return this.view(s.id);
  }
  send(id, text) {
    const s = this.find(id);
    if (!text?.trim()) throw Error('Type a message');
    this.add(s, 'user', text.trim());
    // Claude takes messages while it works. The others get them when the current turn ends.
    if (s.status === 'working' && s.client !== 'claude') s.queue.push(text.trim());
    else this.turn(s, text.trim());
  }
  // The end of a turn, for clients that run one process per message.
  finish(s) {
    s.draft = '';
    s.status = 'idle';
    const next = s.queue.splice(0).join('\n\n');
    if (next && this.sessions.has(s.id)) this.turn(s, next);
    this.changed(s);
  }
  turn(s, text) {
    s.status = 'working';
    s.started = Date.now();
    this.changed(s);
    if (s.client === 'claude') return this.claude(s, text);
    if (s.client === 'codex') return this.codex(s, text);
    return this.custom(s, text);
  }
  lines(child, s, fn) {
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let m;
        try {
          m = JSON.parse(line);
        } catch {
          continue;
        }
        fn(m);
      }
    });
    let err = '';
    child.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
    child.on('error', (e) => {
      s.status = 'idle';
      this.add(s, 'error', e.code === 'ENOENT' ? 'Could not find the ' + s.client + ' command. Install it first.' : e.message);
    });
    return () => err;
  }
  claude(s, text) {
    const msg = JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n';
    if (s.child && s.child.exitCode == null) return s.child.stdin.write(msg);
    const args = [
      '-p',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      '--permission-prompt-tool',
      'stdio',
      '--permission-mode',
      types[s.type].edits ? 'acceptEdits' : 'default',
      ...(types[s.type].edits ? [] : ['--disallowedTools', 'Edit,Write,MultiEdit,NotebookEdit']),
      // The user's global allowlists and hooks stay out of Screenlab chats.
      '--setting-sources',
      'project,local',
      '--mcp-config',
      JSON.stringify({ mcpServers: { screenlab: mcpConfig(this.port, s.root) } }),
      '--strict-mcp-config',
      '--allowedTools',
      'mcp__screenlab',
      '--append-system-prompt',
      brief(s.root, s.platforms, s.existing, s.type),
      '--include-partial-messages',
      ...(s.model ? ['--model', s.model] : []),
      ...(s.effort ? ['--effort', s.effort] : []),
      ...(s.session ? ['--resume', s.session] : []),
    ];
    const child = spawn('claude', args, { cwd: s.root, stdio: ['pipe', 'pipe', 'pipe'] });
    s.child = child;
    const stderr = this.lines(child, s, (m) => {
      if (m.type === 'system' && m.subtype === 'init') s.session = m.session_id;
      else if (m.type === 'stream_event') {
        const d = m.event?.delta;
        if (d?.type === 'text_delta') {
          s.draft += d.text;
          if (!s.drafting) {
            s.drafting = setTimeout(() => {
              s.drafting = null;
              if (s.draft) this.tell({ e: 'draft', id: s.id, text: s.draft });
            }, 60);
          }
        }
      } else if (m.type === 'assistant')
        for (const part of m.message?.content || []) {
          if (part.type === 'text' && part.text.trim()) {
            s.draft = '';
            this.add(s, 'agent', part.text);
          } else if (part.type === 'tool_use' && !quiet.has(part.name))
            s.tools.set(part.id, this.add(s, 'tool', summarize(part.name, part.input)));
        }
      else if (m.type === 'user')
        for (const part of m.message?.content || [])
          if (part.type === 'tool_result') {
            const line = s.tools.get(part.tool_use_id);
            const text = typeof part.content === 'string' ? part.content : (part.content || []).map((c) => c.text || (c.type === 'image' ? '[screenshot]' : '')).join('\n');
            if (line) {
              line.output = text.slice(0, 6000);
              if (part.is_error) line.failed = true;
              s.tools.delete(part.tool_use_id);
              this.touch(s, line);
            } else if (part.is_error) this.add(s, 'tool', 'Failed: ' + failure(part.content), { failed: true });
          }
      if (m.type === 'control_request' && m.request?.subtype === 'can_use_tool') {
        const reply = (allow, message) =>
          child.stdin.write(
            JSON.stringify({
              type: 'control_response',
              response: {
                subtype: 'success',
                request_id: m.request_id,
                response: allow
                  ? { behavior: 'allow', updatedInput: m.request.input }
                  : { behavior: 'deny', message: message || 'The user declined this in Screenlab.' },
              },
            }) + '\n',
          );
        if (s.allowAll) return reply(true);
        const ask = { id: m.request_id, tool: m.request.tool_name, text: summarize(m.request.tool_name, m.request.input).replace(/^Ran /, 'Run ').replace(/^Wrote /, 'Write ').replace(/^Edited /, 'Edit '), reply };
        s.asks.set(ask.id, ask);
        this.changed(s);
      }
      if (m.type === 'result') {
        s.status = 'idle';
        s.draft = '';
        if (m.is_error && m.result) this.add(s, 'error', m.result);
        this.changed(s);
      }
    });
    child.on('exit', (code) => {
      if (s.child !== child) return;
      s.child = null;
      s.asks.clear();
      s.draft = '';
      s.status = 'idle';
      if (code && !s.stopping) this.add(s, 'error', 'Claude Code exited (' + code + '). ' + stderr().split('\n').slice(-3).join(' '));
      s.stopping = false;
      this.changed(s);
    });
    child.stdin.write(msg);
  }
  codex(s, text) {
    const cfg = mcpConfig(this.port, s.root);
    const config = [
      '-c',
      'mcp_servers.screenlab.command=' + JSON.stringify(cfg.command),
      '-c',
      'mcp_servers.screenlab.args=' + JSON.stringify(cfg.args),
      '-c',
      'mcp_servers.screenlab.env=' + JSON.stringify(cfg.env).replace(/"(\w+)":/g, '$1='),
      // codex exec cannot ask, so Screenlab's own tools are pre-approved; shell commands stay sandboxed.
      '-c',
      'mcp_servers.screenlab.default_tools_approval_mode="approve"',
      '-c',
      'sandbox_workspace_write.network_access=true',
      '-c',
      'sandbox_mode=' + JSON.stringify(types[s.type].edits ? 'workspace-write' : 'read-only'),
      ...(s.model ? ['-m', s.model] : []),
      ...(s.effort ? ['-c', 'model_reasoning_effort=' + JSON.stringify(s.effort)] : []),
    ];
    const args = s.session
      ? ['exec', 'resume', ...config, '--json', '--skip-git-repo-check', s.session, text]
      : ['exec', ...config, '--json', '--skip-git-repo-check', '-C', s.root, brief(s.root, s.platforms, s.existing, s.type) + '\n\nTask: ' + text];
    const child = spawn('codex', args, { cwd: s.root, stdio: ['ignore', 'pipe', 'pipe'] });
    s.child = child;
    const stderr = this.lines(child, s, (m) => {
      if (m.type === 'thread.started') s.session = m.thread_id;
      const item = m.item;
      if (m.type === 'item.completed' && item) {
        if (item.type === 'agent_message' && item.text) this.add(s, 'agent', item.text);
        else if (item.type === 'command_execution')
          this.add(s, 'tool', 'Ran ' + String(item.command).slice(0, 160), {
            failed: item.exit_code ? true : undefined,
            output: String(item.aggregated_output ?? '').slice(0, 6000),
          });
        else if (item.type === 'reasoning' && item.text) this.add(s, 'tool', 'Thinking: ' + item.text.slice(0, 400));
        else if (item.type === 'file_change') this.add(s, 'tool', 'Edited ' + (item.changes || []).map((c) => c.path).join(', ').slice(0, 160));
        else if (item.type === 'mcp_tool_call') this.add(s, 'tool', 'Screenlab: ' + String(item.tool).replace(/^screenlab_/, '').replace(/_/g, ' '));
      }
      if (m.type === 'error' || m.type === 'turn.failed') this.add(s, 'error', m.message || m.error?.message || 'Codex failed');
    });
    child.on('exit', (code) => {
      if (s.child === child) s.child = null;
      if (code && !s.stopping) this.add(s, 'error', 'Codex exited (' + code + '). ' + stderr().split('\n').slice(-3).join(' '));
      s.stopping = false;
      this.finish(s);
    });
  }
  custom(s, text) {
    const history = s.messages
      .slice(-12)
      .map((m) => (m.role === 'user' ? 'User: ' : 'Assistant: ') + m.text)
      .join('\n');
    const prompt = brief(s.root, s.platforms, s.existing, s.type) + '\n\n' + history;
    const [file, ...rest] = s.command.trim().split(/\s+/).map((a) => (a === '{prompt}' ? prompt : a));
    const child = spawn(file, rest, { cwd: s.root, stdio: ['ignore', 'pipe', 'pipe'] });
    s.child = child;
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', () => {});
    child.on('error', (e) => this.add(s, 'error', e.message));
    child.on('exit', () => {
      if (s.child === child) s.child = null;
      if (out.trim()) this.add(s, 'agent', out.trim().slice(0, 20000));
      this.finish(s);
    });
  }
  answer(id, askId, allow, always = false) {
    const s = this.sessions.get(id);
    const ask = s?.asks.get(askId);
    if (!ask) throw Error('That request is no longer waiting');
    s.asks.delete(askId);
    if (always && allow) s.allowAll = true;
    ask.reply(allow);
    this.add(s, 'note', (allow ? 'Allowed: ' : 'Declined: ') + ask.text);
  }
  stop(id) {
    const s = this.find(id);
    s.queue.length = 0;
    if (!s.child) return;
    s.stopping = true;
    for (const ask of s.asks.values()) ask.reply(false, 'Stopped by the user.');
    s.asks.clear();
    s.child.kill('SIGTERM');
    s.draft = '';
    if (s.status === 'working') this.add(s, 'note', 'Stopped');
    s.status = 'idle';
    this.changed(s);
  }
  summary(s) {
    return {
      ...Object.fromEntries([...kept, 'created', 'updated', 'started', 'status', 'allowAll'].map((k) => [k, s[k]])),
      waiting: s.asks.size,
      last: s.messages.findLast((m) => m.role === 'tool' || m.role === 'agent')?.text.slice(0, 120),
    };
  }
  list() {
    return [...this.sessions.values()].map((s) => this.summary(s)).sort((a, b) => b.updated - a.updated);
  }
  view(id, since = 0) {
    const s = this.find(id);
    return {
      ...this.summary(s),
      rev: s.rev,
      since,
      first: s.messages[0]?.n ?? 0,
      draft: s.draft,
      messages: s.messages.filter((m) => m.rev > since),
      asks: [...s.asks.values()].map(({ id, tool, text }) => ({ id, tool, text })),
    };
  }
  close() {
    for (const s of this.sessions.values()) {
      if (s.child) this.stop(s.id);
      if (s.saving) this.save(s);
    }
  }
}
