# See the app as it changes

Screenlab shares the running app between a browser, a terminal and a coding agent. Keep your project’s usual build tools running. For example, point Screenlab at your local Vite server or select a dedicated emulator running a development build with Fast Refresh.

## From a browser

1. Start `npm run ui`. Open the URL or select a running device and installed app. Choose **Live view**.
2. Navigate once to the problem. Click **Pin baseline** before editing the code.
3. Edit the source yourself or ask a connected agent to change it. Let the build system deliver the update. Use **Compare** on a card to see the baseline and current screen together.
4. Recheck layout and interaction. Replay only when repeating the recorded side effects is safe.

The dashboard checks for updates after a delay of 2, 5 or 15 seconds plus capture and polling time. Captures are sequential. This is a sampled view, not a video stream. The visible dashboard requests refreshes, and pauses requests while hidden or inspecting a dialog. Focus narrows the next refresh to one target. Live mode starts off. Stop it when you are finished.

A refresh never repeats your journey. If the app itself resets state during a build, navigate again. A refresh error retains the last image with a warning. If the initial capture failed, **Retry capture** reads the current app without launching again. A previously failed assertion still needs a replay.

## From a coding agent or terminal

Use `screenlab_state` with `refresh: true` through MCP. From a shell, capture fresh evidence from the active workspace without opening a new browser context.

```sh
node bin/screenlab.js send '{"op":"refresh"}' --out .screenlab/current
node bin/screenlab.js send '{"op":"scan","scan":{"target":"phone","from":320,"to":600,"step":16}}' --out .screenlab/stress
```

The terminal viewer follows changes to shared state. It does not start its own continuous capture loop. You can leave the browser closed if the agent requests updates.

## What to inspect

Use **Inspect** for target dimensions, possible truncation and accessibility details. Web reports show up to 24 hints per sample. Below a viewport width of 800 CSS pixels the default minimum is 44 CSS pixels. Wider screens default to 24. Use `--min-target 48` or `flow.minTarget` to override it. Check `metrics.frames` for up to 80 visible controls and `metrics.truncated` for ellipsis or line clamp hints.

Native trees include frames where the bridge supplies them. Native `targetHints` default to 44 points on iOS and 48 dp on Android with known display density. Compact iOS WebKit rows may lack frames. Web captures after actions wait for a quiet DOM and finite animations for up to 1.8 seconds. Slow network work can outlast this wait. Use an explicit expectation for the destination screen. These are prompts for visual review. Inline links, intentional ellipses and custom controls can produce false positives or misses. Check spacing, wrapping and actual interaction before changing code. The **Fits** badge only checks document width. A scan reports sampled states and refines observed horizontal overflow transitions. It can miss a narrow interval between samples.

For iOS preview, use the current screenshot and interact in Simulator. For interactive native targets, use screenshots and the interactive tree to inspect the app at the actual device size. A web resize cannot reproduce OS keyboards, permissions or system bars. Use dedicated test accounts. A connected agent can receive visible content and perform real actions.

## Stream one screen

Choose **Stream iOS** directly from an interactive simulator card or select **Focus → Stream**. The counter estimates frames received by the browser. On iOS the bridge requests half-size JPEG frames at up to 8 fps. Tap, swipe and type during streaming skip the accessibility tree. Use **Stop stream** for a full-resolution PNG and current labels.

Chromium pushes screencast frames. Android requests successive PNG frames over ADB, so its update rate depends on the device and transfer time. Firefox, WebKit and simctl preview use periodic Live view. Streaming pauses periodic checks. **Stop stream** takes a fresh capture for inspection. Hiding the tab ends the stream. Only the latest focused stream is active in a workspace.

## Conditions and saved versions

Choose **Conditions** to change the selected web viewport's orientation, theme, motion preference or connectivity. Slow network throttling needs Chromium. Return to online to clear it. AXe supports simulator appearance, text size and reduced motion. Android emulators support theme and font scale. These settings persist on the device, including after disconnecting. Restore them manually. The same actions can be recorded via MCP, for example `{"step":{"action":"simulate","target":"phone","value":"dark"}}`.

**Timeline → Save now** keeps a screenshot set in this browser's IndexedDB. **Record changes** saves changed captures at most once every five seconds while the dashboard receives updates. It does not save video frames. Select a thumbnail to compare it with the same screen ID. The timeline keeps the latest 12 sets across projects on this port. **Clear all** deletes this browser's saved versions. Screen contents may be sensitive. Use Pin baseline instead for a temporary comparison.
