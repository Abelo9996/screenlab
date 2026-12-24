# See the app as it changes

Screenlab shares the running app between a browser, a terminal and a coding agent. Keep your project’s usual build tools running. For example, point Screenlab at your local Vite server or select a dedicated emulator running a development build with Fast Refresh.

## From a browser

1. Start `npm run ui`. Open the URL or select a running device and installed app. Choose **Live view**.
2. Navigate once to the problem. Click **Pin baseline** before editing the code.
3. Edit the source yourself or ask a connected agent to change it. Let the build system deliver the update. Use **Compare** on a card to see the baseline and current screen together.
4. Recheck layout and interaction. Replay only when repeating the recorded side effects is safe.

Screens update as they change. See How live video works below.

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

## How live video works

Every open screen is live from the moment it appears. There is nothing to turn on. One local connection carries all screens, each step as it starts, and chat updates. It reconnects by itself and stops while the tab is hidden.

- **Chromium** sends a frame when the page changes, up to about 30 per second.
- **Android** uses the device's own H.264 recorder, decoded by your browser. Without a working recorder, Screenlab takes pictures instead.
- **iOS** uses the AXe video stream at half size. The rate depends on how busy the Mac is.
- **Firefox, WebKit and view-only simulators** use repeated pictures, a few per second at most.

Live video is for watching. Agents and **Inspect** still use full-size captures with labels.

Drag the background or scroll to pan, pinch or Ctrl/Cmd + scroll to zoom, click a screen's title to focus it, and drag a title to move it. Keys: 0 shows everything, 1 to 9 focus a screen, Esc goes back, [ hides the sidebar, n starts a chat.

## Projects and chats

Each project has its own screens, and several chats can run at once. A simulator or emulator shows one app at a time, so it goes to the project that opened it last. The other project shows **Use it here** to take it back.

Build and Fix chats edit the project. Test and Review chats cannot use Claude Code's edit tools, and run in a read-only sandbox in Codex. Shell commands in Claude Code still ask you first. Chats are saved in `~/Screenlab/.screenlab/chats`, not in your project.

## Conditions and saved versions

Focus a screen and choose **Appearance** to change the selected web viewport's orientation, theme, motion preference or connectivity. Slow network throttling needs Chromium. Return to online to clear it. AXe supports simulator appearance, text size and reduced motion. Android emulators support theme and font scale. These settings persist on the device, including after disconnecting. Restore them manually. The same actions can be recorded via MCP, for example `{"step":{"action":"simulate","target":"phone","value":"dark"}}`.

**Tools → Saved** keeps screenshot sets in this browser's IndexedDB, the latest 12 across projects on this port. Choose a set to compare it with the screens now. **Tools → Compare** keeps a temporary before picture instead. Screen contents may be sensitive.