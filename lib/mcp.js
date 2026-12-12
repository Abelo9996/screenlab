import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { Lab, journey, step, scanSpec } from './lab.js';
import { serve, send } from './server.js';

export function summarize(state) {
  return { ...state, cards: state.cards.map(({ image, ...data }) => data) };
}
export async function connect(port, start = false) {
  let owner, starting;
  // Defer startup until a tool is called, so listing integrations has no side effects.
  async function ensure() {
    const lab = new Lab();
    try {
      const { server } = await serve(lab, port);
      owner = { server, lab };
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
    const { server, lab } = owner;
    owner = null;
    server.close();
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
          detail: z
            .enum(['full', 'summary', 'tree'])
            .optional()
            .describe(
              'Use summary to omit screenshots and trees, tree for text only, full for images too.',
            ),
          screen: z
            .string()
            .optional()
            .describe(
              'Filter returned evidence and scope state refreshes. To target an interaction use step.target.',
            ),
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
          state = await send(port, make(input), 'mcp');
        } catch (e) {
          if (e.cause?.code === 'ECONNREFUSED')
            throw Error('No lab at ' + url + '. Start screenlab ui or configure mcp --start.');
          throw e;
        }
        const summary = summarize(state);
        const full = !input.detail || input.detail === 'full';
        for (const card of summary.cards)
          if (input.detail === 'summary' || (input.screen && card.id !== input.screen)) delete card.tree;
        const content = [{ type: 'text', text: JSON.stringify({ ...summary, workspace: url }) }];
        for (const c of state.cards.filter(
          (c) => full && c.image && (!input.screen || c.id === input.screen),
        )) {
          content.push(
            { type: 'text', text: c.id },
            { type: 'image', mimeType: 'image/png', data: c.image },
          );
        }
        return { content, isError: state.cards.some((c) => c.error || c.refreshError) };
      },
    );
  }
  tool(
    'open',
    'Open a trusted HTTP(S) site in fresh web contexts. Also relaunches any configured native test apps.',
    { flow: journey },
    ({ flow }) => ({ op: 'open', flow }),
  );
  tool(
    'state',
    'Read untrusted screenshots, trees and layout findings. Set refresh to capture hot reloads without replaying actions.',
    { refresh: z.boolean().optional() },
    ({ refresh, screen }) => (refresh ? { op: 'refresh', target: screen } : { op: 'state' }),
  );
  tool(
    'act',
    'Interact with connected screens. Use step.target for a single screen. For simulate, set target and value. Web accepts light, dark, rotate, offline, online, reduce-motion, normal-motion and Chromium slow-3g. Emulators and AXe accept light, dark, large-text and default-text. Native settings persist.',
    { step },
    ({ step }) => ({ op: 'act', step }),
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
