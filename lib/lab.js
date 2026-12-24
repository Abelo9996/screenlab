import { coverage } from './coverage.js';
import { checkCount } from './ownership.js';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { Web, launch, presets, webUrl } from './web.js';
import { Native } from './native.js';
import { recover } from './recover.js';
import { problem, unit, resolveStep, tapResult, aimed } from './feedback.js';
import { reframe } from './frame.js';

const word = z.string().min(1).max(1024);
const size = z.number().int().min(240).max(2560);
const point = z.number().min(0).max(65535).optional();
export const actions = [
  'click',
  'permission',
  'date',
  'file',
  'pick',
  'dialog',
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
    unit: z.literal('fraction').optional(),
    exclude: z
      .array(z.enum(['ios', 'android']))
      .max(2)
      .optional(),
    clear: z.boolean().optional(),
    paste: z.boolean().optional(),
    iosPoint: z
      .strictObject({ x: z.number().int().nonnegative(), y: z.number().int().nonnegative() })
      .optional(),
    index: z.number().int().min(0).max(10000).optional(),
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
    if (s.paste && (s.target !== 'ios' || s.action !== 'type' || labelled(s) || !s.value))
      fail('Use paste only with iOS type at a focused field and nonempty text');
    if (
      s.action === 'permission' &&
      (!s.target ||
        !['microphone', 'camera'].includes(s.text) ||
        !['grant', 'deny', 'reset'].includes(s.value) ||
        s.selector ||
        s.labels)
    )
      fail('Choose a permission target, microphone or camera, and grant, deny or reset');
    if (['date', 'file', 'pick', 'dialog'].includes(s.action) && (!s.target || !labelled(s)))
      fail('Provide a target and the visible label or selector');
    if (
      s.action === 'date' &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(s.value) ||
        !Number.isFinite(Date.parse(s.value)) ||
        new Date(s.value).toISOString().slice(0, 10) !== s.value)
    )
      fail('Use a valid YYYY-MM-DD date');
    if (s.action === 'file' && s.value !== undefined && !/^[a-zA-Z0-9_-]{1,60}\.txt$/.test(s.value))
      fail('Choose a plain .txt fixture name without a path');
    const coordinates = [s.x, s.y, s.endX, s.endY].filter((x) => x != null);
    if (s.unit) {
      if (
        !['tap', 'swipe', 'drag'].includes(s.action) ||
        !coordinates.length ||
        coordinates.some((x) => x > 1)
      )
        fail('Fractional coordinates must be between 0 and 1 for tap, swipe or drag');
    } else if (coordinates.some((x) => !Number.isInteger(x)))
      fail('Use unit fraction for fractional coordinates');
    if (s.clear && (!['fill', 'type'].includes(s.action) || (!labelled(s) && s.target !== 'ios')))
      fail('Use clear with fill or iOS type');
    if (s.iosPoint && (!s.text || s.selector || !['click', 'tap', 'fill', 'type'].includes(s.action)))
      fail('iosPoint requires a labelled click or fill');
    if (
      s.index !== undefined &&
      (!s.text ||
        s.target !== 'android' ||
        s.selector ||
        !['click', 'tap', 'fill', 'expect'].includes(s.action))
    )
      fail('index requires an Android label step');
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
  detail: z.enum(['full', 'tree', 'summary', 'image', 'light']).optional(),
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
export const pauseOptions = { target: z.enum(['ios', 'android']), paused: z.boolean() };
export const rectOptions = { target: z.literal('android'), selector: word };
export const recoveryOptions = {
  target: word,
  revision: z.number().int().nonnegative(),
  mode: z.enum(['drop', 'retry']),
};
export const openOptions = { flow: journey, relaunch: z.boolean().optional() };
export const command = z.discriminatedUnion('op', [
  operation('pause', pauseOptions),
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
    ? 'Choose op: open, state, refresh, act, recover, pause, rect, scan or replay'
    : [issue.path.join('.'), issue.message].filter(Boolean).join(': ');
}
export class Lab {
  constructor({
    engine = 'chromium',
    native = [],
    'allow-multiple': allowMultiple = false,
    maxSteps = 60,
    progress = () => {},
  } = {}) {
    if (!['chromium', 'webkit', 'firefox'].includes(engine)) throw Error('Unknown browser engine');
    this.maxSteps = z.number().int().min(1).max(1000).parse(maxSteps);
    this.progress = progress;
    this.engine = engine;
    this.allowMultiple = allowMultiple;
    this.owned = new Set();
    checkCount(native.length, allowMultiple);
    this.native = native.map((s) => new Native(s));
    this.sessions = [];
    this.cards = [];
    this.history = [];
    this.paused = new Set();
    this.listeners = new Set();
    this.revision = 0;
  }
  // The live view follows these. Listeners must not throw or wait.
  emit(event) {
    for (const listener of this.listeners) listener(event);
  }
  bump() {
    this.revision++;
    this.emit({ type: 'change' });
  }
  // Projects in one workspace share a browser and take turns on native devices.
  launch() {
    return launch(this.engine);
  }
  async claim() {}
  async release(device) {
    const held = this.native.find((d) => d.device === device && this.sessions.includes(d));
    if (!held || held.released) return;
    for (let i = 0; this.busy || this.refreshing; i++) {
      if (i > 600) throw Error('Another project is still using this device. Try again shortly.');
      await new Promise((r) => setTimeout(r, 100));
    }
    this.paused.add(held.id);
    held.released = true;
    await held.close();
    this.bump();
  }
  matches(target, device) {
    return !target || (target === 'web' ? !!device.spec : device.id === target);
  }
  async run(input, replacement, scopedReply = false) {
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
      this.cards.some(
        (c) =>
          (!req.screen ||
            c.id === req.screen ||
            (req.screen === 'web' && c.coordinateUnit === 'css-pixels')) &&
          !this.paused.has(c.id) &&
          !c.preview &&
          c.image &&
          c.tree === undefined,
      )
    )
      req.refresh = true;
    if (req.op === 'state' && req.refresh) req.op = 'refresh';
    if (req.op === 'refresh') {
      if (req.screen && req.target && req.screen !== req.target)
        throw Error('screen and target must agree');
      req.target ??= req.screen;
    }
    const state = await this.perform(req, replacement);
    const scope = !scopedReply
      ? undefined
      : req.op === 'act'
        ? req.step.target
        : req.op === 'refresh' || req.op === 'recover'
          ? req.target
          : undefined;
    const ids = this.sessions
      .filter((d) => this.matches(scope, d) && !this.paused.has(d.id))
      .map((d) => d.id);
    let report;
    if (req.op === 'act')
      report = {
        op: req.op,
        step: state.history.length - 1,
        events: state.history.at(-1)?.events ?? [],
      };
    else if (req.op === 'pause' || req.op === 'recover' || req.op === 'refresh') {
      const events = state.cards
        .filter((c) => this.matches(req.target, c) && (!this.paused.has(c.id) || req.op === 'pause'))
        .map((c) => ({
          id: c.id,
          ...(req.op === 'pause' ? { paused: req.paused } : { error: c.refreshError || c.error }),
        }));
      report = { op: req.op, step: state.history.length - 1, events };
    }
    const output = { ...state, ...(report ? { operation: report } : {}) };
    if (!req.detail && !req.screen && !req.frame && !scope) return output;
    return {
      ...output,
      cards: await Promise.all(
        state.cards.map(async (c) => {
          const result = { ...c };
          const detail =
            (req.screen &&
              req.screen !== c.id &&
              !(req.screen === 'web' && this.sessions.some((d) => d.spec && d.id === c.id))) ||
            (scope && !ids.includes(c.id))
              ? 'summary'
              : req.detail;
          if (detail === 'summary' || detail === 'light' || detail === 'image') delete result.tree;
          if (detail === 'summary' || detail === 'light' || detail === 'tree') delete result.image;
          if (req.detail === 'light') {
            delete result.metrics;
            delete result.logs;
            delete result.targetHints;
          }
          return req.frame ? reframe(result, req.frame) : result;
        }),
      ),
    };
  }
  setPhase(phase) {
    this.phase = phase;
    if (phase) this.progress(phase);
    this.emit({ type: 'change' });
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
      if (req.op === 'pause') {
        const d = this.native.find((d) => d.id === req.target);
        if (!d || !this.sessions.includes(d)) throw Error('Open the native device before pausing it');
        if (req.paused) {
          this.paused.add(d.id);
          d.stopStream?.();
          d.axe?.reader?.close();
        } else {
          await this.claim([d]);
          // Another project used this device meanwhile, so bring this app back first.
          if (d.released) await d.open(this.flow?.url);
          d.released = false;
          this.paused.delete(d.id);
        }
      } else if (
        (req.target && this.paused.has(req.target)) ||
        (req.step?.target && this.paused.has(req.step.target))
      ) {
        throw Error('Resume the paused target before interacting');
      } else if (req.op === 'rect') {
        const device = this.sessions.find((d) => d.id === 'android');
        if (!device) throw Error('Open an Android screen first');
        const { androidRect } = await import('./webview.js');
        const rect = await androidRect(device, req.selector);
        return { ...this.state(), rect, busy: false, revision: this.revision + 1 };
      } else if (req.op === 'open' || req.op === 'replay') {
        if (this.paused.size) throw Error('Resume paused targets before opening or replaying a journey');
        const flow = req.op === 'open' ? req.flow : this.flow;
        const previous = req.op === 'replay' ? this.state() : null;
        if (flow?.steps.length > this.maxSteps)
          throw Error('Journey exceeds --max-steps ' + this.maxSteps);
        if (!flow) throw Error('Open a target first');
        const native = replacement === undefined ? this.native : replacement.map((s) => new Native(s));
        checkCount(native.length, this.allowMultiple);
        const screens = flow.screens ?? (flow.url ? presets : []);
        if (screens.length) webUrl(flow.url);
        if (flow.scan && !screens.some((s) => s.id === flow.scan.target))
          throw Error('Choose a web screen for the scan');
        const ids = [...screens, ...native].map((s) => s.id);
        if (!ids.length || new Set(ids).size !== ids.length)
          throw Error('Choose targets with unique names');
        if (
          flow.steps.some(
            (s) => s.target && !ids.includes(s.target) && !(s.target === 'web' && screens.length),
          )
        )
          throw Error('Step names an unknown target');
        if (screens.length && !this.browser) this.browser = await this.launch();
        await this.claim(native);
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
        if (req.step.target && !this.sessions.some((x) => this.matches(req.step.target, x)))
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
      this.busy = false;
      this.bump();
      this.setPhase(null);
    }
    return this.state();
  }
  // Observe hot reloads without relaunching an app or recording an interaction.
  async capture(target, detail) {
    if (target && !this.sessions.some((d) => this.matches(target, d))) throw Error('Unknown target');
    const next = this.cards.slice();
    let changed = false;
    for (const [i, device] of this.sessions.entries()) {
      if (!this.matches(target, device) || this.paused.has(device.id)) continue;
      const old = next[i];
      if (!old || (!old.image && !old.captureFailed && !old.launchFailed)) continue;
      try {
        // A screen that never launched has nothing to sample, so refresh retries the launch.
        if (old.launchFailed) await device.open(this.flow?.url);
        const current = await device.read(true, detail === 'light' ? 'image' : detail);
        current.coordinateUnit = unit(device);
        if (old.errorInfo && !old.captureFailed && !old.launchFailed) current.errorInfo = old.errorInfo;
        if (old.captureFailed || old.launchFailed) {
          const event = this.history[old.eventIndex]?.events.find((e) => e.id === device.id);
          if (event?.error === old.error) {
            delete event.error;
            delete event.cause;
            event.recovered = true;
            if (current.environment) event.environment = current.environment;
            if (current.warning) event.warning = current.warning;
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
        const { message: reason, info } = problem(error, device.id, this.history.length - 1, 'refresh');
        if (old.refreshError !== reason || !isDeepStrictEqual(old.refreshErrorInfo, info)) {
          next[i] = { ...old, refreshError: reason, refreshErrorInfo: info };
          changed = true;
        }
      }
    }
    this.cards = next;
    if (changed) this.bump();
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
    if (s && !s.target && this.paused.size)
      s = { ...s, exclude: [...new Set([...(s.exclude ?? []), ...this.paused])] };
    const selected = this.sessions.filter(
      (x) =>
        !this.paused.has(x.id) &&
        !s?.exclude?.includes(x.id) &&
        this.matches(s?.target, x) &&
        (s?.target || !x.preview || !s || s.action === 'inspect'),
    );
    if (!selected.length || (selected[0].preview && s && s.action !== 'inspect'))
      throw Error('Choose an interactive target. iOS preview is view only.');
    const events = [];
    for (const device of selected) {
      const i = this.sessions.indexOf(device);
      if (s && this.cards[i]?.error && s.action !== 'inspect') {
        events.push({
          id: device.id,
          error: 'Skipped after earlier failure',
          blockedBy: this.cards[i].errorInfo?.step,
        });
        continue;
      }
      this.setPhase((s?.action || 'Launching') + ' · ' + device.id);
      let observation, refused, errorInfo;
      let captureFailed = false,
        launchFailed = false;
      const start = performance.now();
      let error = s?.action === 'inspect' ? this.cards[i]?.error : undefined,
        card;
      try {
        if (s) {
          const resolved = resolveStep(s, device, this.cards[i]);
          if (this.listeners.size) {
            const at = aimed(resolved, this.cards[i]);
            const aim = (point) =>
              this.emit({ type: 'action', id: device.id, action: s.action, label: s.text, ...point });
            device.aim = at || !device.spec ? undefined : aim;
            if (at || !device.spec || !['click', 'fill'].includes(s.action)) aim(at);
          }
          observation = await device.act(resolved);
        }
        else await device.open(this.flow.url, replay);
      } catch (e) {
        ({ message: error, info: errorInfo } = problem(
          e,
          device.id,
          this.history.length,
          s?.action ?? 'open',
          device.app,
        ));
        if (s?.action === 'permission' && e.permission) observation = e.permission;
        launchFailed = !s;
        if (e.refused === true && s?.action === 'click' && device.axe) refused = true;
      }
      try {
        if (s || !error) {
          const actionMs = Math.round(performance.now() - start);
          this.setPhase('Capturing · ' + device.id);
          card = await device.read(
            false,
            detail === 'light' ? 'image' : detail,
            (msg) => this.setPhase(msg),
            s?.action === 'expect' ? observation : undefined,
          );
          if (card.timings) card.timings.actionMs = actionMs;
        }
      } catch (e) {
        captureFailed = !error;
        if (!error)
          ({ message: error, info: errorInfo } = problem(e, device.id, this.history.length, 'capture'));
      }
      const feedback =
        !error && ['tap', 'click', 'dialog', 'file', 'pick'].includes(s?.action)
          ? tapResult(this.cards[i], card)
          : {};
      this.cards[i] = {
        id: device.id,
        coordinateUnit: unit(device),
        ...feedback,
        ...(errorInfo ? { errorInfo } : {}),
        ...card,
        error,
        ...(captureFailed ? { captureFailed, eventIndex: this.history.length } : {}),
        ...(launchFailed ? { launchFailed, eventIndex: this.history.length } : {}),
      };
      this.emit({ type: 'result', id: device.id, ok: !error });
      events.push({
        id: device.id,
        error,
        ...feedback,
        ...(card?.environment ? { environment: card.environment } : {}),
        ...(card?.warning ? { warning: card.warning } : {}),
        ...(s?.action === 'permission' && observation?.verified ? { permission: observation } : {}),
        ...(observation?.inputMethod ? { inputMethod: observation.inputMethod } : {}),
        ...(error?.startsWith('Not testable here:') ? { status: 'not testable here' } : {}),
        ...(errorInfo ? { cause: errorInfo.cause } : {}),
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
      coverage: coverage(this.cards, this.history),
      recoveries: this.recoveries,
      cards: this.cards.map((c) => (this.paused.has(c.id) ? { ...c, paused: true } : c)),
      paused: [...this.paused],
      comparison: this.comparison,
      scan: this.scan,
      native: this.native.map((n) => ({
        id: n.id,
        app: n.app,
        ...(n.preview ? { preview: true } : {}),
        ...(n.released ? { released: true } : {}),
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
  async close({ managed = true } = {}) {
    try {
      await this.stopTargets();
    } finally {
      try {
        if (!this.sharedBrowser) await this.browser?.close();
      } finally {
        if (managed && !this.sharedDevices && this.owned.size) {
          const { stopDevices } = await import('./dev.js');
          const { command } = await import('./project.js');
          await stopDevices(this.owned, undefined, false, false, command);
          this.owned.clear();
        }
      }
    }
  }
}
