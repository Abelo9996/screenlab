# Screenlab

Live UI development for web, iOS and Android. See all 3 platforms in one browser as Claude Code or Codex stress-tests layouts, edits code and checks fixes.

[![Watch Screenlab navigate Android Settings, Playwright on the web and iOS Settings in separate recorded runs.](docs/platforms.gif)](https://abelo9996.github.io/screenlab/)

```sh
npx --yes https://codeload.github.com/Abelo9996/screenlab/tar.gz/main
```

[3 browser engines passed the web journey](https://github.com/Abelo9996/screenlab/actions/runs/48934248000) · [Native runs](https://github.com/Abelo9996/screenlab/actions/runs/48934248031) · [Scrub the replay](https://abelo9996.github.io/screenlab/) · [Web GIF](docs/replay.gif) · [Web demo in HD](https://abelo9996.github.io/screenlab/screenlab.mp4)

## Start in your project

The quickstart runs the public source archive. For a reusable command, run `npm ci && npm link` once in a Screenlab checkout. Then open a terminal in your app folder.

```sh
screenlab doctor
screenlab dev web
```

Use `screenlab dev ios` or `screenlab dev android` for native projects. Screenlab can create a dedicated virtual device with an installed SDK. Bring a built app with `--install` or attach to a running project from the browser. [Project guide and prerequisites](docs/START.md)

## Watch a change from code to screen

1. **Connect your work.** Paste your dev server URL or open the native device picker. Your existing tools build and hot-reload the app.
2. **Turn on Live view.** Keep the current screen open as you or your agent edits code. Pin a baseline to compare an edit. Focus one device to follow only that screen.
3. **Give the agent a task.** Choose **Connect agent**, then **Agent task**. Copy a **Review only** or **Fix and verify** prompt for your current screens. Screenlab provides screenshots, accessibility trees and interactions. The coding agent makes the source changes.
4. **Verify the fix.** Compare the updated screens and replay the original journey, including previously sampled widths.

> Open the navigation on each connected target. Check for clipped controls and hard-to-tap buttons. Scan the web page from 320 to 600 pixels. Show me the worst case, make the smallest source edit that fixes it, then refresh the screens and verify the same path.

**Focus → Stream** follows one screen. **Conditions** lets you stress a layout. Save versions in **Timeline**. Live view takes new captures at a selected interval. It does not repeat actions or reload a page. Use your existing dev server, rebuild or reload tools to deliver the code changes. [How live updates work](docs/LIVE.md)

## Choose your targets

| Target | What runs | What you can check |
|---|---|---|
| **Web** | Chromium, Firefox or WebKit via Playwright | Click, fill, scroll, press keys, assert visible elements and find the widths where overflow starts |
| **iOS** | Xcode Simulator on macOS with an installed app | Tap labels, read the accessibility tree and compare screens with AXe. Preview works without it |
| **Android** | Android Emulator or an authorized ADB test device | Inspect the UI tree, tap controls, fill fields, scroll and check labels |

Open **iOS Simulator · Android Emulator** to select connected devices and enter a bundle ID or package name. Include a web URL to run them together. Leave the URL empty for a native-only session. The dashboard shows captures after each step. The host runs the browsers and simulators.

The web demo uses **390 × 844** (phone), **768 × 1024** (tablet) and **1366 × 860** (laptop) CSS pixels. Change them in **Viewports** or define up to six sizes in a [journey file](docs/playwright.json). These are resizable web viewports. Only attached native targets run iOS or Android code.

[Device setup](docs/DEVICES.md) · [Platform verification](docs/VERIFY.md) · [CI and JUnit](docs/CI.md)

## Try the workspace

Use Node 22.12+ and a supported browser. The quickstart opens the [local workspace](http://127.0.0.1:4179). If needed, run `npx playwright-core install chromium`. Screenlab works without an AI account.

See a [live CSS change on Vite](docs/comparison.png) or choose **Try web demo**, then **Click** and enter `Get started`. Inspect the screens together or click a capture to tap one screen. [Workspace screenshot](docs/workspace.png) · [Start screen](docs/welcome.png)

## Keep the preview in your terminal

Run `npm run view` in another terminal while the workspace is open. Press a number to focus one screen, **0** for all screens or **q** to leave. You can also embed a panel in your own Node CLI or run just the browser UI.

<details>
<summary>See the browser and terminal side by side</summary>

![Screenlab’s terminal follows a phone and then all three screens as the browser opens the Playwright guide.](docs/terminal.gif)

[Embed Screenlab in a CLI](docs/TERMINAL.md)
</details>

### Capacitor and iOS

Run `screenlab dev ios --live-url http://127.0.0.1:5173` from a synced Capacitor project with your dev server running. Choose **Stream iOS** to watch it, drag to swipe, or tap a field and choose **Type at cursor**. Use `screenlab send --help` to drive the same session from a terminal. [Capacitor setup](docs/START.md#capacitor) · [CLI examples](docs/AGENTS.md#drive-a-running-lab-from-the-shell)

## Give an agent the same view

Run `screenlab agent codex` or `screenlab agent claude` from your app folder with the workspace open. Add `--fix` to request a source edit and a second visual check. Your CLI handles permissions and billing. [What the agent receives](docs/START.md#work-alongside-an-agent)

Choose **Connect agent** in the browser. Pick Claude Code, Codex or another MCP client, then copy the setup command or JSON. The dialog also includes a read-only prompt to check the connection.

Prefer the terminal? Print the setup command for your client from the checkout.

```sh
node bin/screenlab.js setup claude
node bin/screenlab.js setup codex
```

Run the printed command for your client and restart the CLI. The first tool call starts a local workspace if needed. Open the URL in the tool result whenever you want to watch. [Connection guide and tool inputs](docs/AGENTS.md)

Or use the CLI from another terminal.

```sh
node bin/screenlab.js send '{"op":"scan","scan":{"target":"phone"}}' --out .screenlab/before
node bin/screenlab.js send '{"op":"replay"}' --out .screenlab/after --strict
```

Each output directory contains PNGs for available captures, a journey file, a JSON report and JUnit XML. Use a different directory for each run. Exit code 1 signals an error and 2 signals overflow under `--strict`.

## Run web and native apps together

Run `node bin/screenlab.js devices` to list simulator states and Android connections. Add `--json` for automation.

Substitute your test devices and installed app identifiers. Omit any platform you do not need.

```sh
npm run ui -- http://localhost:3000 --native ios-axe:UDID:org.example.app --native android:SERIAL:org.example.app
```

Select **All screens** to interact by shared text on interactive targets. iOS preview stays view only. When labels differ, use a specific target for each step. A failed step stops further interactions on that target while the others continue.

## Limits

- Native project builds depend on local SDKs and project layout. [iOS control passed with AXe](https://github.com/Abelo9996/screenlab/actions/runs/48936369496). The alternative XCTest path remains experimental.
- Web previews use browser viewport sizes. They cannot prove native keyboard, safe area or OS behavior. [Web integration tests passed on Linux, macOS and Windows](https://github.com/Abelo9996/screenlab/actions/workflows/test.yml).
- “Fits” means the document has at most 1 CSS pixel of horizontal overflow. It can still have clipped content, overlaps or broken controls. Sampling can miss narrow ranges. Scanning resizes a running page, which can change state.
- Use trusted test apps and data. Replays repeat side effects. Native relaunches preserve app data. The loopback service trusts local processes. Screenshots, logs and journeys may contain secrets. Review them before sharing or sending them to an agent.

[Why this problem](docs/EVIDENCE.md) · [Tests and verification](docs/VERIFY.md)
