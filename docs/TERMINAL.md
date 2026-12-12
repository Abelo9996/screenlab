# One session in a CLI and a browser

![Playwright's Get started journey shown in the dashboard and an embedded terminal](terminal.gif)

The recording shows the same live journey in the browser and an xterm.js panel rendered from Screenlab frames. The four views are condensed into 12 seconds.

## Standalone

From the checkout after `npm ci`, start the UI with `npm run ui -- https://playwright.dev/`. Open the printed local address. A browser alone is enough to run journeys.

## Follow an existing session

Run `npm run view` in another terminal. Use **1–8** to focus a screen by position, **0** to show all and **q** to quit the viewer. The lab continues running. Try clicking **Get started** in the browser or through your agent. Completed actions update the viewer. To change ports, pass `--port` to both commands.

- `node bin/screenlab.js view --target phone` prints one frame for a shell script.
- `npm run view -- --color` forces true color when NO_COLOR is set. Redirected frames default to plain ASCII.
- Terminal previews are downsampled. Use the browser for text, pixel-level inspection and input. The viewer follows captured states, with no continuous video stream.

## Embed in a Node CLI

Install the checkout as a local dependency in a separate project with `npm install ../screenlab` if the two projects are siblings. Inside an ES module use

```js
import { connectLab, renderFrame } from 'screenlab';

const lab = connectLab({ port: 4179 });
const state = await lab.request({ op: 'state' });
const panel = renderFrame(state, { columns: 80, rows: 24, color: true });
console.log(panel);
```

The package includes TypeScript declarations for the embedded API. Import `type Step`, `type Journey` or `type State` from `screenlab` for typed integrations.

The host owns keyboard input, cursor positioning and refresh timing. Poll `await lab.request({op:'poll'})` and redraw with `await lab.frame(options)` when the revision changes and busy is false. A target ID in options focuses one screen. Screenlab strips terminal control characters from page titles and errors.

To run without a separate Screenlab command, create a workspace inside the host. It listens on a free loopback port and serves the optional browser UI at `lab.url`.

```js
import { createWorkspace } from 'screenlab';

const lab = await createWorkspace();
try {
  console.log(lab.url);
  await lab.request({ op: 'open', flow: { url: 'https://playwright.dev/' } });
  await lab.request({ op: 'act', step: { action: 'click', text: 'Get started' } });
  console.log(await lab.frame({ target: 'phone', color: true }));
} finally {
  await lab.close();
}
```

Keep the workspace open while the host is interactive. Only close workspaces you create. Use trusted test inputs, since requests can perform real actions. An embedded viewer receives the same private screenshots and data as other local clients.
