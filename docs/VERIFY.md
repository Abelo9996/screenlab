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

## Hybrid apps

On an [Android 14 emulator](https://github.com/Abelo9996/screenlab/actions/runs/48946329548/job/150542924961), Screenlab built the Capacitor debug APK, installed it and read the WebView, Name field and Join button in the agent-device snapshot. This check covers label visibility only.

A [second Android run](https://github.com/Abelo9996/screenlab/actions/runs/48957719219/job/150580961729) read a button’s DOM border box inside a Capacitor WebView and recorded accessibility frames. Screenlab swiped, refreshed and selected the fixed Library button by name. The button changed to Opened only if the page had scrolled and that button received the click. The same job passed native Settings navigation and concurrent Chromium video. This covers one fixed control on one emulator. It cannot establish the cause of every misplaced tap.

On the [iOS Simulator](https://github.com/Abelo9996/screenlab/actions/runs/48947640834/job/150547139153), Screenlab built and installed a Capacitor app, loaded the local form, tapped the field, typed Ada, verified the field value, tapped Join, verified Welcome and swiped. The same sequence passed replay. The server exited cleanly and the simulator reached Shutdown.

The [independent scenario run](https://github.com/Abelo9996/screenlab/actions/runs/48958429573/job/150581777733) restarted the app with `open`, deliberately failed an assertion, dropped that step and found the next field without another launch. The coordinate journey and replay passed. The dedicated simulator shut down. Image-only refreshes took 190, 124 and 121 ms on this single runner. The refresh with a tree took 1,977 ms.

**Open failures** — AXe refused both label fill and click as covered. Both click attempts reported zero input events. The job remains red. The opt-in cursor fallback only covers a missing software keyboard after a field tap. It cannot help when AXe refuses the tap itself. [Explicit replacement after visual review](AGENTS.md#recover-a-refused-ios-click) is covered by local tests. For a failed fill, drop the failed step, tap a verified point and check focus before typing. A [separate run](https://github.com/Abelo9996/screenlab/actions/runs/48957208760/job/150577890980) observed a coordinate type command that left the field unchanged. Verify the field value before submitting.

### Input feedback and field replacement

The [Android emulator check](https://github.com/Abelo9996/screenlab/actions/runs/49038404876/job/150840896912) selected the second of two buttons named Plan using role and index, verified the changed label and checked that the other button did not receive the click. It also verified a fixed button after a swipe and refresh.

The [iOS simulator check](https://github.com/Abelo9996/screenlab/actions/runs/49037882310/job/150836980542) filled a field at a reviewed point, selected the existing text with `clear:true`, verified its exact replacement and checked the resulting screen after a click. Recovery, coordinate replay and shutdown passed. The job remains red because both direct WebKit label actions returned `targetCovered`. Screenlab does not infer a safe tap from a refused action. See [shared journey controls](AGENTS.md#scope-a-shared-journey).

These checks used separate hosted machines. They do not measure the load of running both virtual devices on one host. A change in a frame alone cannot establish that the intended control received input.

## iOS capture latency

With a persistent AXe reader, the [Capacitor run](https://github.com/Abelo9996/screenlab/actions/runs/48950525065/job/150556372486) returned **81, 61 and 59 ms** for image-only refreshes and **1,187 ms** with a tree over loopback. Cold capture took 33 seconds. These are single-machine results from the run with the separate failed label click above. They measure refresh, not action latency or live video frame rate.

The [Settings check](https://github.com/Abelo9996/screenlab/actions/runs/48950789555/job/150557241550) measured 235, 390, 1,913, 507 and 277 ms in process on a separate single machine. All five came from AXe. Resizing to one pixel per point, opening General, finding About and streaming alongside Chromium passed. The overall job failed because a separate setup probe ran before accessibility was ready. One refresh exceeded one second even with the reader running.

### Earlier measurements

Warm refresh times in milliseconds on disposable hosted macOS runners. Each row is a single-machine observation. The [check](../checks/hybrid.mjs) measures the loopback request and response, excluding CLI startup and file export. These are measurements during development, with different revisions and runner loads.

| Job | Image 1 | Image 2 | Image 3 | With tree |
|---|---:|---:|---:|---:|
| [First launch](https://github.com/Abelo9996/screenlab/actions/runs/48944545443/job/150537192126) | 647 | 501 | 749 | 2655 |
| [Replay](https://github.com/Abelo9996/screenlab/actions/runs/48945539186/job/150540366039) | 764 | 688 | 2178 | 7370 |
| [Missing input](https://github.com/Abelo9996/screenlab/actions/runs/48946770916/job/150544345695) | 3305 | 503 | 1352 | 2616 |
| [Verified shutdown](https://github.com/Abelo9996/screenlab/actions/runs/48947640834/job/150547139153) | 2276 | 1227 | 911 | 4543 |

In the four runs above, seven of twelve image-only refreshes finished under one second. The median was 838 ms. Cold capture alone took 87 seconds on the first runner. Use **Stream iOS** to follow visual changes between actions and request a full refresh for current labels.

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

## Startup with an existing device

On December 24, 2026, the [guarded reproduction](https://github.com/Abelo9996/screenlab/actions/runs/51607800248) ran the unmodified CLI from 1c3b6b7 on a hosted Mac. One iPhone 17 Pro running iOS 26.5 was already booted. `screenlab boot ios` requested `simctl create Screenlab` for a second iPhone 17 Pro. A command guard allowed inventory reads and blocked creation. The CLI exited 1 and the same single device remained booted. This reproduces the extra device request without measuring or inducing the reported overload.

The [repeat on iOS 26.4.1](https://github.com/Abelo9996/screenlab/actions/runs/51608667936) reported the iPhone 17 Pro and refused to create or boot another device. The host load threshold is exercised with injected load readings in `test/ownership.test.js`. No stress test deliberately overloads the host.

## What capture conditions establish

- The [Android 14 baseline](https://github.com/Abelo9996/screenlab/actions/runs/51608671133) reported SwiftShader through SurfaceFlinger. The original Settings capture had no environment, warning or coverage. A [repeat with the updated driver](https://github.com/Abelo9996/screenlab/actions/runs/51609404820) detected software graphics, checked motion in both modes and checked the granted bit in a disposable Capacitor app. This early check could not distinguish denial from reset. These checks did not reproduce page clipping or compare with a hardware GPU.
- The [iOS authorization probe](https://github.com/Abelo9996/screenlab/actions/runs/51609520465) launched a separate Swift app after each permission change. It reported granted, denied and undetermined in that order. The probe never recorded audio. Authorization alone cannot prove an active recording ended.
- The browser regression in `test/trust.test.js` opens a loopback form in Chromium. It checks a date, a select option, a generated upload, Unicode text, motion and the microphone permission state. Native system sheets depend on which controls the OS exposes. See [the agent guide](AGENTS.md#forms-motion-and-permissions) for how to interpret these results.

### Device checks after integration

- [iOS Settings and permission checks](https://github.com/Abelo9996/screenlab/actions/runs/51611803622) verified refusal to boot a second phone, light and dark captures, and agreement between Screenlab and the test app after grant, deny and reset. The denial result explicitly reported enforcement as `not testable here`.
- [Android 14 and Chromium](https://github.com/Abelo9996/screenlab/actions/runs/51611933907) delivered JPEG and H.264 frames through the shared live feed. The Capacitor fixture verified a fixed control after scrolling, a picker option, an editable date, Japanese text and the granted bit after three microphone permission changes. Default font scale and motion were unreadable on the initial capture. The runner verified both motion settings after explicitly applying them.

### System dialogs and app results

- The [Android baseline](https://github.com/Abelo9996/screenlab/actions/runs/51673582441) still offered a microphone prompt after a reported denial. Android returns `granted=false` both when a request is blocked and when it can ask again.
- On the [Android 14 rerun](https://github.com/Abelo9996/screenlab/actions/runs/51674305435), Screenlab tapped the system refusal button and the app reported a refusal. After `permission` with `deny`, the OS reported `USER_FIXED` and the next request returned a refusal without a prompt. The same app selected a generated document through the system picker and verified its contents. No audio was recorded.
- The Android check scrolls a WebView and requires both the footer label and its pixels. The [SwiftShader run](https://github.com/Abelo9996/screenlab/actions/runs/51674305435) and the [host graphics request](https://github.com/Abelo9996/screenlab/actions/runs/51674689546) each showed 36.66% footer pixels. Android reported Mesa llvmpipe in the second run. Both runs used software rendering. A [separate run](https://github.com/Abelo9996/screenlab/actions/runs/51674559378) missed the footer label, so the check now waits for the page's first section before scrolling. That failure alone does not establish clipping. A hardware GPU comparison is still open.
- The [Android launcher freeze](https://github.com/Abelo9996/screenlab/actions/runs/51675327482) blocked input before the first prompt. A [different run](https://github.com/Abelo9996/screenlab/actions/runs/51676489494) reached the third and fourth sections, then showed the home screen. Android logged `DEPENDENCY DIED` for the test app when the Google Play services font provider exited. Neither result verifies an app layout defect.
- The [Android system checks](https://github.com/Abelo9996/screenlab/actions/runs/51676617473) confirmed the focus switch to the permission prompt and the return to the selected app after document selection. Denial blocked another prompt and reset restored it. The long page passed both the label and pixel checks. Initial font scale was readable as 1.0. Default motion remained `unknown` until explicitly set.
- The [iOS system prompt](https://github.com/Abelo9996/screenlab/actions/runs/51674309209) appeared after reset. The [full simulator run](https://github.com/Abelo9996/screenlab/actions/runs/51674870385) repeated this on an iPhone 17 Pro with iOS 26.4.1. Screenlab tapped “Don’t Allow” by label and captured the app's refusal. The simulator's permission record agreed. This covers refusal of a new request. Testing whether revocation interrupts an active recording still requires a physical device.
