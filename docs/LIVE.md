# See the app as it changes

Screenlab shares the running app between a browser, a terminal and a coding agent. Keep your project’s usual build tools running. For example, point Screenlab at your local Vite server or select a dedicated emulator running a development build with Fast Refresh.

## From a browser

1. Start `npm run ui`. Open the URL or select a running device and installed app. Choose **Live view**.
2. Navigate once to the problem. Click **Pin baseline** before editing the code.
3. Edit the source yourself or ask a connected agent to change it. Let the build system deliver the update. Use **Compare** on a card to see the baseline and current screen together.
4. Recheck layout and interaction. Replay only when repeating the recorded side effects is safe.

The dashboard checks for updates after a delay of 2, 5 or 15 seconds plus capture and polling time. Captures are sequential. This is a sampled view, not a video stream. The visible dashboard requests refreshes, and pauses requests while hidden or inspecting a dialog. Focus narrows the next refresh to one target. Live mode starts off. Stop it when you are finished.

A refresh never repeats your journey. If the app itself resets state during a build, navigate again. A refresh error retains the last image with a warning. A previously failed assertion still needs a replay.

## From a coding agent or terminal

Use `screenlab_state` with `refresh: true` through MCP. From a shell, capture fresh evidence from the active workspace without opening a new browser context.

```sh
node bin/screenlab.js send '{"op":"refresh"}' --out .screenlab/current
node bin/screenlab.js send '{"op":"scan","scan":{"target":"phone","from":320,"to":600,"step":16}}' --out .screenlab/stress
```

The terminal viewer follows changes to shared state. It does not start its own continuous capture loop. You can leave the browser closed if the agent requests updates.

## What to inspect

Web reports show up to six visible controls per sample where a dimension falls below 24 CSS pixels or horizontal clipping appears likely. These are prompts for visual review. Inline links, intentional ellipses and custom controls can produce false positives or misses. Check spacing, wrapping and actual interaction before changing code. The **Fits** badge only checks document width. A scan reports sampled states and refines observed horizontal overflow transitions. It can miss a narrow interval between samples.

For iOS preview, use the current screenshot and interact in Simulator. For interactive native targets, use screenshots and the interactive tree to inspect the app at the actual device size. A web resize cannot reproduce OS keyboards, permissions or system bars. Use dedicated test accounts. A connected agent can receive visible content and perform real actions.
