import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { Web, launch, presets, webUrl } from './web.js';
import { Native } from './native.js';

const word = z.string().min(1).max(1024);
const size = z.number().int().min(240).max(2560);
export const step = z
  .strictObject({
    action: z.enum(['click', 'fill', 'expect', 'key', 'scroll', 'simulate', 'inspect', 'tap']),
    text: word.optional(),
    selector: word.optional(),
    role: word.optional(),
    value: z.string().max(2048).optional(),
    target: word.optional(),
    x: z.number().int().nonnegative().optional(),
    y: z.number().int().nonnegative().optional(),
  })
  .superRefine((s, c) => {
    const fail = (message) => c.addIssue({ code: 'custom', message });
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
    if (s.action === 'tap' && (!s.target || s.x == null || s.y == null))
      fail('Tap requires a single target and coordinates');
    if (['fill', 'key'].includes(s.action) && s.value == null) fail('Missing value');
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
  url: word.optional(),
  scan: scanSpec.optional(),
  screens: z.array(spec).max(6).optional(),
  steps: z.array(step).max(60).default([]),
});
export const command = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('open'), flow: journey }),
  z.strictObject({ op: z.literal('act'), step }),
  z.strictObject({ op: z.literal('scan'), scan: scanSpec }),
  z.strictObject({ op: z.literal('refresh'), target: word.optional() }),
  ...['state', 'replay'].map((op) => z.strictObject({ op: z.literal(op) })),
]);

export class Lab {
  constructor({ engine = 'chromium', native = [] } = {}) {
    if (!['chromium', 'webkit', 'firefox'].includes(engine)) throw Error('Unknown browser engine');
    this.engine = engine;
    this.native = native.map((s) => new Native(s));
    this.sessions = [];
    this.cards = [];
    this.history = [];
    this.revision = 0;
  }
  async run(input, replacement) {
    const req = command.parse(input);
    if (req.op === 'state') return this.state();
    while (this.refreshing) await this.refreshing;
    if (req.op === 'refresh') {
      if (this.busy) return this.state();
      this.refreshing = this.capture(req.target);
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
      if (req.op === 'open' || req.op === 'replay') {
        const flow = req.op === 'open' ? req.flow : this.flow;
        const previous = req.op === 'replay' ? this.state() : null;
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
        this.flow = { url: flow.url, screens, steps: [] };
        this.comparison = null;
        this.scan = null;
        this.history = [];
        this.cards = [];
        await this.execute(null, !!previous);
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
      } else if (req.op === 'act') {
        if (!this.flow) throw Error('Open a target first');
        if (this.flow.steps.length >= 60) throw Error('Journey limit reached');
        if (req.step.target && !this.sessions.some((x) => x.id === req.step.target))
          throw Error('Unknown target');
        this.comparison = null;
        this.scan = null;
        delete this.flow.scan;
        await this.execute(req.step);
      } else {
        await this.resize(req.scan);
        this.comparison = null;
      }
    } finally {
      this.revision++;
      this.busy = false;
    }
    return this.state();
  }
  // Observe hot reloads without relaunching an app or recording an interaction.
  async capture(target) {
    if (target && !this.sessions.some((d) => d.id === target)) throw Error('Unknown target');
    const next = this.cards.slice();
    let changed = false;
    for (const [i, device] of this.sessions.entries()) {
      if (target && target !== device.id) continue;
      const old = next[i];
      if (!old?.image) continue;
      try {
        const current = await device.read(true);
        const { image: oldImage, ...oldMeta } = old;
        const { image, ...meta } = current;
        if (oldImage !== image || !isDeepStrictEqual(oldMeta, { ...meta, error: old.error })) {
          next[i] = { ...current, error: old.error };
          changed = true;
        }
      } catch (error) {
        const reason = String(error.message).slice(0, 250);
        if (old.refreshError !== reason) {
          next[i] = { ...old, refreshError: reason };
          changed = true;
        }
      }
    }
    if (changed) {
      this.cards = next;
      this.revision++;
    }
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
  async execute(s, replay = false) {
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
      let error = s?.action === 'inspect' ? this.cards[i]?.error : undefined,
        card;
      try {
        if (s) await device.act(s);
        else await device.open(this.flow.url, replay);
      } catch (e) {
        error = e.message.slice(0, 450);
      }
      try {
        if (s || !error) card = await device.read();
      } catch (e) {
        error ??= e.message.slice(0, 450);
      }
      this.cards[i] = { id: device.id, ...card, error };
      events.push({ id: device.id, error, overflow: card?.metrics?.excess });
    }
    if (s && s.action !== 'inspect') this.flow.steps.push(s);
    if (!s || s.action !== 'inspect') this.history.push({ action: s?.action || 'open', events });
  }
  state() {
    return {
      revision: this.revision,
      busy: !!this.busy,
      engine: this.engine,
      flow: this.flow,
      history: this.history,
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
    for (const d of this.sessions) await d.close().catch(() => {});
    this.sessions = [];
  }
  async close() {
    await this.stopTargets();
    await this.browser?.close();
  }
}
