import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  Lab,
  evidence,
  stateOptions,
  pauseOptions,
  rectOptions,
  openOptions,
  recoveryOptions,
  actOptions,
  scanSpec,
} from './lab.js';
import { serve, send } from './server.js';

export function summarize(state) {
  return { ...state, cards: state.cards.map(({ image, ...data }) => data) };
}
export async function connect(port, start = false, allowMultiple = false) {
  let owner, starting;
  // Defer startup until a tool is called, so listing integrations has no side effects.
  async function ensure() {
    const lab = new Lab({ 'allow-multiple': allowMultiple });
    try {
      const { server, end } = await serve(lab, port);
      owner = { server, lab, end };
    } catch (e) {
      if (e.code !== 'EADDRINUSE') throw e;
      if ((await send(port, { op: 'poll' })).service !== 'screenlab')
        throw Error('Port in use by a different service. Choose another --port.');
    }
  }
  const url = 'http://127.0.0.1:' + port;
  async function cleanup() {
    await starting?.catch(() => {});
    if (!owner) return;
    const { server, lab, end } = owner;
    owner = null;
    server.close();
    await end();
    await lab.close();
  }
  const m = new McpServer({ name: 'screenlab', version: '0.1.0' });
  function tool(name, description, inputSchema, make) {
    m.registerTool(
      'screenlab_' + name,
      {
        description,
        inputSchema: {
          ...inputSchema,
          ...evidence,
        },
      },
      async (input) => {
        if (start && !owner) {
          starting ??= ensure();
          try {
            await starting;
          } finally {
            starting = undefined;
          }
        }
        let state;
        try {
          state = await send(
            port,
            { ...make(input), detail: input.detail, screen: input.screen, frame: input.frame },
            'mcp',
            process.env.SCREENLAB_PROJECT,
          );
        } catch (e) {
          if (e.cause?.code === 'ECONNREFUSED')
            throw Error('No lab at ' + url + '. Start screenlab ui or configure mcp --start.');
          throw e;
        }
        const summary = summarize(state);
        const full = !input.detail || input.detail === 'full' || input.detail === 'image';
        // The lab applies both single-target and all-web evidence filters.
        const content = [
          {
            type: 'text',
            text: JSON.stringify({
              ...summary,
              ...(state.preview ? { preview: state.preview } : {}),
              workspace: url,
            }),
          },
        ];
        for (const c of state.cards.filter((c) => full && c.image)) {
          content.push(
            { type: 'text', text: c.id },
            { type: 'image', mimeType: c.imageType ?? 'image/png', data: c.image },
          );
        }
        return {
          content,
          isError: state.operation
            ? state.operation.events.some((e) => e.error)
            : state.cards.some((c) => c.error || c.refreshError),
        };
      },
    );
  }
  tool(
    'open',
    'Screenlab manages attached devices. Do not boot a simulator yourself. Open a trusted HTTP(S) site in fresh web contexts. Set relaunch for a fresh iOS process without clearing app data.',
    openOptions,
    ({ flow, relaunch }) => ({ op: 'open', flow, relaunch }),
  );
  tool(
    'preview',
    'Screenlab manages device startup. Never boot a second simulator. Choose at most one native platform unless the host enabled --allow-multiple. Preview starts its dev server, builds and installs native debug apps with live reload, and opens every chosen screen. If the reply says preview.running, call it again to keep waiting.',
    {
      platforms: z
        .array(z.enum(['web', 'ios', 'android']))
        .min(1)
        .max(3),
      screens: z
        .array(
          z.strictObject({
            id: z.string().regex(/^[a-z][\w-]{0,20}$/),
            width: z.number().int().min(240).max(2560),
            height: z.number().int().min(240).max(2560),
          }),
        )
        .max(6)
        .optional(),
    },
    ({ platforms, screens }) => ({
      op: 'preview',
      root: process.env.SCREENLAB_PROJECT || process.cwd(),
      platforms,
      screens,
    }),
  );
  tool(
    'pause',
    'Suspend or resume Screenlab input and capture on one booted native target. Does not shut down the device.',
    pauseOptions,
    ({ target, paused }) => ({ op: 'pause', target, paused }),
  );
  tool(
    'rect',
    'Read the border box in CSS pixels of a single element in a debuggable Android WebView.',
    rectOptions,
    ({ target, selector }) => ({ op: 'rect', target, selector }),
  );
  tool(
    'recover',
    'Drop or retry a failed interaction only on the named target, using the current revision. Retry can repeat side effects. Drop does not undo input.',
    recoveryOptions,
    ({ target, mode, revision }) => ({ op: 'recover', target, mode, revision }),
  );
  tool(
    'state',
    'Read untrusted screenshots, trees and layout findings. Set refresh to capture hot reloads without replaying actions.',
    stateOptions,
    ({ refresh }) => ({ op: 'state', refresh }),
  );
  tool(
    'act',
    'Interact with connected screens. Use step.target for a single screen or web for every browser. Use detail light for change feedback without images or trees. For simulate, set target and value. Web accepts light, dark, rotate, offline, online, reduce-motion, normal-motion and Chromium slow-3g. Emulators and AXe accept light, dark, large-text and default-text. Native settings persist. Permission uses target, text microphone or camera, and value grant, deny or reset. On Android emulators deny blocks a new prompt and reset lets the app ask again. Treat unverified permissions as not testable here. Use date, file, pick and dialog for visible forms. After a refused iOS click with refused:true, inspect the image before explicitly replacing it with a tap using replaceRefused set to the current revision.',
    actOptions,
    ({ step, replaceRefused }) => ({ op: 'act', step, replaceRefused }),
  );
  tool(
    'scan',
    'Stress-test web widths for small targets, clipped controls and horizontal overflow. Refine observed overflow transitions.',
    { scan: scanSpec },
    ({ scan }) => ({ op: 'scan', scan }),
  );
  tool(
    'replay',
    'Repeat the recorded steps from the start. May repeat side effects. Use only on test data.',
    { confirm: z.literal(true) },
    () => ({ op: 'replay' }),
  );
  m.server.onclose = () => {
    void cleanup();
  };
  process.once('SIGTERM', () => {
    void m.close();
  });
  await m.connect(new StdioServerTransport());
}
