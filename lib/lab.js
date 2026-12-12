import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { Web, launch, presets, webUrl } from './web.js';
import { Native } from './native.js';
import { recover } from './recover.js';
import { reframe } from './frame.js';

const word = z.string().min(1).max(1024);
const size = z.number().int().min(240).max(2560);
const point = z.number().int().min(0).max(65535).optional();
export const actions = [
  'click',
  'fill',
  'expect',
  'key',
  'scroll',
  'simulate',
  'inspect',
  'tap',
  'swipe',
  'drag',
  'type',
  'wait',
  'back',
  'home',
  'see',
];
// One vocabulary: see, tap, type, swipe, wait, expect, back, home and key work on every target.
// tap and type also take a label (text or selector); they are stored as click and fill so
// recorded journeys stay identical to ones made with the older names.
export function canonical(s) {
  if (s.action === 'see') return { ...s, action: 'inspect' };
  const labelled = s.text != null || s.selector != null;
  if (s.action === 'tap' && labelled && s.x == null && s.y == null) return { ...s, action: 'click' };
  if (s.action === 'type' && labelled) return { ...s, action: 'fill' };
  return s;
}
const labelled = (s) => s.text != null || s.selector != null;
export const step = z
  .strictObject({
    action: z.enum(actions),
    text: word.optional(),
    labels: z.record(z.string().regex(/^[a-z][a-z0-9_-]{0,24}$/), word).optional(),
    cursorFallback: z.boolean().optional(),
    selector: word.optional(),
    role: word.optional(),
    value: z.string().max(2048).optional(),
    target: word.optional(),
    x: point,
    endX: point,
    endY: point,
    distance: z.number().int().positive().max(65535).optional(),
    ms: z.number().int().min(1).max(30000).optional(),
    y: point,
  })
  .superRefine((s, c) => {
    const fail = (message) => c.addIssue({ code: 'custom', message });
    if (
      s.labels &&
      (!s.text || s.selector || !['click', 'expect', 'fill', 'tap', 'type'].includes(s.action))
    )
      fail('Per-screen labels need a text locator');
    if (s.cursorFallback && !(s.target === 'ios' && s.action === 'fill' && s.text && !s.selector))
      fail('cursorFallback requires an iOS fill by text');
    if (['click', 'expect', 'fill'].includes(s.action) && !s.text && !s.selector)
      fail('Provide text or selector');
    if (s.action === 'scroll' && !['up', 'down'].includes(s.value)) fail('Use up or down');
    if (
      s.action === 'simulate' &&
      (!s.target ||
        ![
          'light',
          'dark',
          'rotate',
          'offline',
          'online',
          'slow-3g',
          'reduce-motion',
          'normal-motion',
          'large-text',
          'default-text',
        ].includes(s.value))
    )
      fail('Simulation needs one target and supported condition');
    if (s.action === 'tap' && !labelled(s) && (!s.target || s.x == null || s.y == null))
      fail('Tap needs text or selector, or a single target and coordinates');
    if (s.action === 'tap' && labelled(s) && (s.x != null || s.y != null))
      fail('Tap by label or by coordinates, not both');
    if (
      ['swipe', 'drag'].includes(s.action) &&
      (!s.target || [s.x, s.y, s.endX, s.endY].includes(undefined))
    )
      fail('Provide target, x, y, endX and endY');
    if (['home', 'back'].includes(s.action) && !s.target) fail('Provide a single target');
    if (s.action === 'type' && !labelled(s) && !s.target)
      fail('Type needs text or selector for a field, or a single target to type at the cursor');
    if (s.action === 'wait' && !((s.ms && s.value === undefined) || (!s.ms && s.value === 'stable')))
      fail('Wait needs ms or value "stable"');
    if (
      s.action === 'scroll' &&
      (s.x != null || s.y != null || s.distance != null) &&
      (!s.target || s.x == null || s.y == null || !s.distance)
    )
      fail('Custom scroll needs target, x, y and distance');
    if (['fill', 'type', 'key'].includes(s.action) && s.value == null) fail('Missing value');
  });
export const spec = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,24}$/),
  width: size,
  height: size,
});
export const scanSpec = z.strictObject({
  target: word,
  from: size.default(320),
  to: size.default(480),
  step: z.number().int().min(1).max(320).default(16),
});
export const journey = z.strictObject({
  minTarget: z.number().int().min(1).max(256).optional(),
  url: word.optional(),
  scan: scanSpec.optional(),
  screens: z.array(spec).max(6).optional(),
  steps: z.array(step).max(1000).default([]),
});

export const evidence = {
  detail: z.enum(['full', 'tree', 'summary', 'image']).optional(),
  screen: word.optional(),
  // Smaller replies: re-encode or shrink returned images. card.scale follows the new width.
  frame: z
    .strictObject({
      format: z.enum(['png', 'jpeg']).optional(),
      width: z.number().int().min(80).max(4096).optional(),
    })
    .optional(),
};
export const stateOptions = { refresh: z.boolean().optional() };
const operation = (op, fields = {}) => z.strictObject({ op: z.literal(op), ...fields, ...evidence });
export const actOptions = { step, replaceRefused: z.number().int().nonnegative().optional() };
export const rectOptions = { target: z.literal('android'), selector: word };
export const recoveryOptions = {
  target: word,
  revision: z.number().int().nonnegative(),
  mode: z.enum(['drop', 'retry']),
};
export const openOptions = { flow: journey, relaunch: z.boolean().optional() };
export const command = z.discriminatedUnion('op', [
  operation('rect', rectOptions),
  operation('open', openOptions),
  operation('recover', recoveryOptions),
  operation('act', actOptions),
  operation('scan', { scan: scanSpec }),
  operation('refresh', { target: word.optional() }),
  operation('state', stateOptions),
  operation('replay'),
]);
export function explain(e) {
  const issue = e.issues?.[0];
  if (!issue) return e.message;
  return issue.path[0] === 'op'
    ? 'Choose op: open, state, refresh, act, recover, rect, scan or replay'
    : [issue.path.join('.'), issue.message].filter(Boolean).join(': ');
}
export class Lab {
  constructor({ engine = 'chromium', native = [], maxSteps = 60, progress = () => {} } = {}) {
    if (!['chromium', 'webkit', 'firefox'].includes(engine)) throw Error('Unknown browser engine');
    this.maxSteps = z.number().int().min(1).max(1000).parse(maxSteps);
    this.progress = progress;
    this.engine = engine;
    this.native = native.map((s) => new Native(s));
    this.sessions = [];
    this.cards = [];
    this.history = [];
    this.revision = 0;
  }
  async run(input, replacement) {
    const req = command.parse(input);
    if (req.step) req.step = canonical(req.step);
    if (req.flow) req.flow = { ...req.flow, steps: req.flow.steps.map(canonical) };
    if (req.op === 'act' && req.step.action === 'inspect') {
      if (req.replaceRefused !== undefined) throw Error('Replacement requires an explicit iOS tap');
      req.op = 'refresh';
      req.target = req.step.target;
    }
    if (
      req.op === 'state' &&
      req.detail === 'tree' &&
      !this.busy &&
      this.cards.some((c) => (!req.screen || c.id === req.screen) && c.axe && c.tree === undefined)
    )
      req.refresh = true;
    if (req.op === 'state' && req.refresh) req.op = 'refresh';
    if (req.op === 'refresh') {
      if (req.screen && req.target && req.screen !== req.target)
        throw Error('screen and target must agree');
      req.target ??= req.screen;
    }
    const state = await this.perform(req, replacement);
    if (!req.detail && !req.screen && !req.frame) return state;
    return {
      ...state,
      cards: await Promise.all(
        state.cards.map(async (c) => {
          const result = { ...c };
          const detail = req.screen && req.screen !== c.id ? 'summary' : req.detail;
          if (detail === 'summary' || detail === 'image') delete result.tree;
          if (detail === 'summary' || detail === 'tree') delete result.image;
          return req.frame ? reframe(result, req.frame) : result;
        }),
      ),
    };
  }
  setPhase(phase) {
    this.phase = phase;
    if (phase) this.progress(phase);
  }
  async perform(req, replacement) {
    if (req.op === 'state') return this.state();
    while (this.refreshing) await this.refreshing;
    if (req.op === 'refresh') {
      if (this.busy) return this.state();
      this.refreshing = this.capture(req.target, req.detail);
      try {
        await this.refreshing;
        return this.state();
      } finally {
        this.refreshing = null;
      }
    }
    if (this.busy) throw Error('Lab busy. Wait for the current step.');
    this.busy = true;
    try {
      if (req.op === 'rect') {
        const device = this.sessions.find((d) => d.id === 'android');
        if (!device) throw Error('Open an Android screen first');
        const { androidRect } = await import('./webview.js');
        const rect = await androidRect(device, req.selector);
        return { ...this.state(), rect, busy: false, revision: this.revision + 1 };
      }
      if (req.op === 'open' || req.op === 'replay') {
        const flow = req.op === 'open' ? req.flow : this.flow;
        const previous = req.op === 'replay' ? this.state() : null;
        if (flow?.steps.length > this.maxSteps)
          throw Error('Journey exceeds --max-steps ' + this.maxSteps);
        if (!flow) throw Error('Open a target first');
        const native = replacement === undefined ? this.native : replacement.map((s) => new Native(s));
        const screens = flow.screens ?? (flow.url ? presets : []);
        if (screens.length) webUrl(flow.url);
        if (flow.scan && !screens.some((s) => s.id === flow.scan.target))
          throw Error('Choose a web screen for the scan');
        const ids = [...screens, ...native].map((s) => s.id);
        if (!ids.length || new Set(ids).size !== ids.length)
          throw Error('Choose targets with unique names');
        if (flow.steps.some((s) => s.target && !ids.includes(s.target)))
          throw Error('Step names an unknown target');
        if (screens.length && !this.browser) this.browser = await launch(this.engine);
        await this.stopTargets();
        this.native = native;
        this.sessions = [...screens.map((s) => new Web(this.browser, s, this.engine)), ...this.native];
        this.flow = {
          url: flow.url,
          screens,
          steps: [],
          ...(flow.minTarget ? { minTarget: flow.minTarget } : {}),
        };
        for (const d of this.sessions) d.minTarget = flow.minTarget;
        this.comparison = null;
        this.scan = null;
        this.history = [];
        this.recoveries = [];
        this.cards = [];
        await this.execute(null, !!previous || req.relaunch === true);
        for (const s of flow.steps) await this.execute(s);
        if (flow.scan) {
          this.flow.scan = flow.scan;
          if (!this.cards.find((c) => c.id === flow.scan.target)?.error)
            await this.resize(
              flow.scan,
              previous?.scan?.measurements.map((m) => m.width),
            );
        }
        if (previous) {
          const summary = (state) => ({
            screens: state.cards.map(({ id, error, metrics }) => ({
              id,
              error,
              overflow: metrics?.excess,
              controlHints: metrics?.controls?.length,
            })),
            overflowingWidths: state.scan?.measurements.filter((m) => m.excess > 1).map((m) => m.width),
            transitions: state.scan?.edges,
          });
          this.comparison = { before: summary(previous), after: summary(this) };
        }
      } else if (req.op === 'recover') {
        const { replacement } = recover(this, req.target, req.revision, req.mode);
        if (replacement) await this.execute(replacement, false, req.detail);
      } else if (req.op === 'act' && req.replaceRefused !== undefined) {
        const { prior, error } = recover(this, 'ios', req.replaceRefused, 'replace', req.step);
        await this.execute(req.step, false, req.detail);
        this.history.at(-1).replacedRefusal = { step: prior, error };
      } else if (req.op === 'act') {
        if (!this.flow) throw Error('Open a target first');
        if (this.flow.steps.length >= this.maxSteps)
          throw Error('Journey limit reached. Restart with a larger --max-steps (up to 1000).');
        if (req.step.target && !this.sessions.some((x) => x.id === req.step.target))
          throw Error('Unknown target');
        this.comparison = null;
        this.scan = null;
        delete this.flow.scan;
        await this.execute(req.step, false, req.detail);
      } else {
        await this.resize(req.scan);
        this.comparison = null;
      }
    } finally {
      this.revision++;
      this.busy = false;
      this.setPhase(null);
    }
    return this.state();
  }
  // Observe hot reloads without relaunching an app or recording an interaction.
  async capture(target, detail) {
    if (target && !this.sessions.some((d) => d.id === target)) throw Error('Unknown target');
    const next = this.cards.slice();
    let changed = false;
    for (const [i, device] of this.sessions.entries()) {
      if (target && target !== device.id) continue;
      const old = next[i];
      if (!old || (!old.image && !old.captureFailed && !old.launchFailed)) continue;
      try {
        // A screen that never launched has nothing to sample, so refresh retries the launch.
        if (old.launchFailed) await device.open(this.flow?.url);
        const current = await device.read(true, detail);
        if (old.captureFailed || old.launchFailed) {
          const event = this.history[old.eventIndex]?.events.find((e) => e.id === device.id);
          if (event?.error === old.error) {
            delete event.error;
            event.recovered = true;
          }
        }
        const { image: oldImage, timings: priorTimings, ...oldMeta } = old;
        const { image, timings, ...meta } = current;
        if (
          oldImage !== image ||
          old.launchFailed ||
          !isDeepStrictEqual(oldMeta, { ...meta, error: old.captureFailed ? undefined : old.error })
        ) {
          next[i] = { ...current, error: old.captureFailed || old.launchFailed ? undefined : old.error };
          changed = true;
        } else if (timings) next[i] = { ...old, timings };
      } catch (error) {
        const reason = String(error.message).slice(0, 250);
        if (old.refreshError !== reason) {
          next[i] = { ...old, refreshError: reason };
          changed = true;
        }
      }
    }
    this.cards = next;
    if (changed) this.revision++;
  }
  async resize({ target, from, to, step }, recheck) {
    const device = this.sessions.find((x) => x.id === target);
    if (!device?.scan || from >= to || Math.ceil((to - from) / step) > 64)
      throw Error('Choose a web target and 1–64 intervals');
    if (this.cards.find((c) => c.id === target)?.error)
      throw Error('Resolve the failed step before scanning');
    this.scan = await device.scan({ from, to, step, recheck });
    this.flow.scan = { target, from, to, step };
    await this.execute({ action: 'inspect', target });
  }
  async execute(s, replay = false, detail) {
    const selected = this.sessions.filter((x) =>
      s?.target ? x.id === s.target : !x.preview || !s || s.action === 'inspect',
    );
    if (!selected.length || (selected[0].preview && s && s.action !== 'inspect'))
      throw Error('Choose an interactive target. iOS preview is view only.');
    const events = [];
    for (const device of selected) {
      const i = this.sessions.indexOf(device);
      if (s && this.cards[i]?.error && s.action !== 'inspect') {
        events.push({ id: device.id, error: 'Skipped after earlier failure' });
        continue;
      }
      this.setPhase((s?.action || 'Launching') + ' · ' + device.id);
      let observation, refused;
      let captureFailed = false,
        launchFailed = false;
      const start = performance.now();
      let error = s?.action === 'inspect' ? this.cards[i]?.error : undefined,
        card;
      try {
        if (s)
          observation = await device.act(
            s.labels && Object.hasOwn(s.labels, device.id) ? { ...s, text: s.labels[device.id] } : s,
          );
        else await device.open(this.flow.url, replay);
      } catch (e) {
        error = e.message.slice(0, 450);
        launchFailed = !s;
        if (e.refused === true && s?.action === 'click' && device.axe) refused = true;
      }
      try {
        if (s || !error) {
          const actionMs = Math.round(performance.now() - start);
          this.setPhase('Capturing · ' + device.id);
          card = await device.read(false, detail, (msg) => this.setPhase(msg), observation);
          if (card.timings) card.timings.actionMs = actionMs;
        }
      } catch (e) {
        captureFailed = !error;
        error ??= e.message.slice(0, 450);
      }
      this.cards[i] = {
        id: device.id,
        ...card,
        error,
        ...(captureFailed ? { captureFailed, eventIndex: this.history.length } : {}),
        ...(launchFailed ? { launchFailed, eventIndex: this.history.length } : {}),
      };
      events.push({
        id: device.id,
        error,
        ...(refused ? { refused } : {}),
        overflow: card?.metrics?.excess,
      });
    }
    if (s && s.action !== 'inspect') this.flow.steps.push(s);
    if (!s || s.action !== 'inspect') this.history.push({ action: s?.action || 'open', events });
  }
  state() {
    return {
      revision: this.revision,
      busy: !!this.busy,
      phase: this.phase || 'ready',
      maxSteps: this.maxSteps,
      engine: this.engine,
      flow: this.flow,
      history: this.history,
      recoveries: this.recoveries,
      cards: this.cards,
      comparison: this.comparison,
      scan: this.scan,
      native: this.native.map((n) => ({
        id: n.id,
        app: n.app,
        ...(n.preview ? { preview: true } : {}),
      })),
    };
  }
  async stopTargets() {
    const errors = [];
    for (const d of this.sessions)
      try {
        await d.close();
      } catch (e) {
        errors.push(d.id + ': ' + e.message);
      }
    if (errors.length) throw Error('Could not close ' + errors.join(', '));
    this.sessions = [];
  }
  async close() {
    try {
      await this.stopTargets();
    } finally {
      await this.browser?.close();
    }
  }
}
