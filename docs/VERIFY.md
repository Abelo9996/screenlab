# Platform evidence

Screenlab connects a running project to a browser, a terminal and an MCP client. The public tour assembles captures from independent runs, with timing and click highlights added for readability. Open the local workspace to interact with your own builds.

| Runtime | What was verified | Evidence |
|---|---|---|
| Web | Chromium, Firefox and WebKit opened Screenlab’s public player locally, navigated to the completed frame and verified its result at three viewport sizes. | [Browser jobs](https://github.com/Abelo9996/screenlab/actions/runs/48934248000) |
| Android | On an Android 14 emulator, Screenlab opened Settings, read the accessibility tree, selected Network & internet, and confirmed Airplane mode was visible. The switch was left untouched. | [Runner](https://github.com/Abelo9996/screenlab/actions/runs/48933355863) · [Before](frames/before-android.png) · [After](frames/after-android.png) |
| iOS | In a booted iPhone Simulator, Screenlab opened Settings once and captured the light and dark appearances using simctl. The separate [XCTest control attempt](https://github.com/Abelo9996/screenlab/actions/runs/48933448214) failed at runner startup. | [Preview run](https://github.com/Abelo9996/screenlab/actions/runs/48934248031) · [Light](frames/ios-light.png) · [Dark](frames/ios-dark.png) |
| iOS control | AXe read Settings, tapped General and verified About on an iPhone Simulator. | [Runner](https://github.com/Abelo9996/screenlab/actions/runs/48936369496) · [Result](frames/after-ios.png) |
| Android + web | An emulator and Chromium opened in one session. Screenlab received successive ADB PNG frames and tapped Network & internet on Android. | [Mixed session](https://github.com/Abelo9996/screenlab/actions/runs/48937546404) |
| iOS + web | One session opened Chromium and iOS Settings, tapped a native label and received multiple JPEG frames while the saved web capture stayed unchanged. | [Mixed session](https://github.com/Abelo9996/screenlab/actions/runs/48936866207) |
| Live view | A running web page changed without navigating. The dashboard picked up its new title, the agent identified a small control, and the original click count stayed unchanged. | [Integration test](../test/screenlab.test.js) |

These runs exercise separate environments. They do not establish simultaneous native operation, physical device support, arbitrary app compatibility or complete accessibility coverage. Native integration is experimental. Re-run the [native checks](../.github/workflows/platforms.yml) on disposable English-language devices only.

## A CSS change without losing the current screen

On December 12, 2026 we launched the vanilla template from create-vite 9.4.0 with `screenlab dev web`. With Vite 8.4.2 running, we clicked `#counter` once across the default web screens and changed the button CSS in src/style.css. After refresh, every PNG changed and each accessibility tree still reported “Count is 1”. Action history stayed at open and click. We pinned that state and changed the button again for the [dashboard comparison](comparison.png).

## Reproduce the web demo

From the checkout with dependencies installed, run

```sh
node bin/screenlab.js run --journey docs/playwright.json --out .screenlab/demo --strict
```

The December 11, 2026 run in Chrome on macOS opened the public Playwright homepage, clicked Get started, and checked the Installation heading. The recorded widths and outcomes are below. The site can change.

| Screen | Viewport | Final page title | Horizontal overflow |
|---|---|---|---|
| Phone | 390 × 844 | Installation \| Playwright | 0 px |
| Tablet | 768 × 1024 | Installation \| Playwright | 0 px |
| Laptop | 1366 × 860 | Installation \| Playwright | 0 px |

The [interactive replay](https://abelo9996.github.io/screenlab/) uses the six [original screenshots](frames/) returned by the Screenlab MCP server. The client called `screenlab_open`, `screenlab_act` for the click, then `screenlab_act` for the heading assertion in the JSON journey. The labels, click rings, timing and transitions are editorial overlays. This is a recorded example. The separate [dashboard GIF](demo.gif) shows the actual workspace controls.

## Local regression suite

Run `npm test`. The integration test connects a real MCP client, a browser dashboard and a local fixture. It reveals a receipt, finds overflow from 350 through 405 px, checks the suspected element and repeats the same interaction after a CSS change. This fixture isolates a known failure for tests. It provides no evidence of a defect in Playwright.

The [Actions workflow](https://github.com/Abelo9996/screenlab/actions/workflows/test.yml) covers Ubuntu, Windows and macOS. It runs on pull requests and pushes to main and can also be triggered manually. Native command tests use an injected driver and check the installed CLI version. They do not boot devices.
