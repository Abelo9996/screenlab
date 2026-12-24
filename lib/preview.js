import { checkCount } from './ownership.js';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { project, serverURL } from './project.js';
import { insideProjects } from './chat.js';

const servers = new Map();
const worker = fileURLToPath(new URL('./target-worker.js', import.meta.url));

// One dev server per project folder, reused across previews and stopped with the workspace.
function devServer(root) {
  const running = servers.get(root);
  if (running && running.child.exitCode == null) return running.url;
  const args = project(root).web;
  if (!args) throw Error('No dev script in package.json. Add one (for example vite) first.');
  const child = spawn(args[0], args.slice(1), {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    shell: process.platform === 'win32',
  });
  const url = new Promise((ok, fail) => {
    let log = '';
    const timer = setTimeout(
      () => fail(Error('The dev server did not print a local URL within 90 s.')),
      90000,
    );
    for (const pipe of [child.stdout, child.stderr])
      pipe.on('data', (d) => {
        log = (log + d).slice(-4096);
        const u = serverURL(log);
        if (u) {
          clearTimeout(timer);
          ok(u);
        }
      });
    child.once('exit', () => {
      clearTimeout(timer);
      fail(Error('The dev server exited: ' + log.split('\n').slice(-4).join(' ')));
    });
  });
  url.catch(() => servers.delete(root));
  servers.set(root, { child, url });
  return url;
}
export function stopServers() {
  for (const { child } of servers.values())
    try {
      if (process.platform === 'win32') child.kill();
      else process.kill(-child.pid, 'SIGTERM');
    } catch {}
  servers.clear();
}

function nativeTarget(root, platform, live, progress, lab) {
  return new Promise((ok, fail) => {
    const child = spawn(
      process.execPath,
      [worker, platform, live || '', lab.allowMultiple ? 'multiple' : 'one'],
      { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => {
      for (const line of String(d).split('\n'))
        if (line.startsWith('progress ')) progress(platform + ': ' + line.slice(9));
    });
    child.on('error', fail);
    child.on('exit', () => {
      try {
        const last = JSON.parse(out.trim().split('\n').pop());
        if (last.owned) lab.owned.add(last.owned);
        last.spec ? ok(last.spec) : fail(Error(platform + ': ' + last.error));
      } catch {
        fail(Error(platform + ': build did not finish'));
      }
    });
  });
}

const phones = [
  { id: 'phone', width: 390, height: 844 },
  { id: 'tablet', width: 820, height: 1180 },
  { id: 'laptop', width: 1366, height: 860 },
];

async function build(lab, { root, platforms = ['web'], screens }) {
  if (!root || !insideProjects(root)) throw Error('Preview only runs for projects opened in Screenlab');
  const info = project(root);
  const native = platforms.filter((p) => p === 'ios' || p === 'android');
  checkCount(native.length, lab.allowMultiple);
  const url = await devServer(root);
  if (native.length && info.framework !== 'Capacitor')
    throw Error('Native previews need a Capacitor project with ios/android added (npx cap add ios).');
  const flow = platforms.includes('web') ? { url, screens: screens?.length ? screens : phones } : {};
  // Native builds take minutes. Show the web screens right away instead of an empty stage.
  if (native.length && flow.url && !lab.sessions.length) await lab.run({ op: 'open', flow }, []);
  const specs = [];
  const errors = [];
  for (const p of native)
    try {
      specs.push(await nativeTarget(root, p, url, (m) => lab.setPhase(m), lab));
    } catch (e) {
      errors.push(e.message);
    }
  if (!specs.length && !platforms.includes('web') && errors.length) throw Error(errors.join(' '));
  const state = await lab.run({ op: 'open', flow }, specs);
  return { ...state, preview: { url, errors } };
}

// Native builds can take minutes, so a call waits up to four minutes and the agent calls again.
const jobs = new Map();
export async function preview(lab, input) {
  const key = input.root + '|' + (input.platforms || ['web']).join(',');
  let job = jobs.get(key);
  if (!job || job.done) {
    job = { done: false };
    job.promise = build(lab, input).then(
      (r) => Object.assign(job, { done: true, result: r }),
      (e) => Object.assign(job, { done: true, error: e }),
    );
    jobs.set(key, job);
  }
  await Promise.race([job.promise, new Promise((r) => setTimeout(r, 240000))]);
  if (!job.done) return { ...lab.state(), preview: { running: true, phase: lab.phase } };
  jobs.delete(key);
  if (job.error) throw job.error;
  return job.result;
}
