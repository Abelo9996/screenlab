# Screenlab

Visual testing for coding agents. Replay one task at 3 screen sizes with Playwright and MCP. Inspect screenshots and accessibility trees locally.

[![A Screenlab agent clicks Get started at three widths and verifies Installation on each screen. Open the interactive replay.](docs/replay.gif)](https://abelo9996.github.io/screenlab/)

```sh
npm ci && npm run ui -- https://playwright.dev/
```

[All 3 screens reached Installation](docs/VERIFY.md) · [Scrub the replay](https://abelo9996.github.io/screenlab/) · [Watch in HD](https://abelo9996.github.io/screenlab/screenlab.mp4)

## Watch your agent work

Run the command from the repository with Node 22.12+ and Chrome, Edge or Playwright Chromium. The [browser workspace](http://127.0.0.1:4179) opens automatically. Run `npm run ui` without a URL for the [start screen](docs/welcome.png). No account or API key required. If a browser is missing, run `npx playwright-core install chromium`.

1. **Pin baseline**. Choose **Click**, enter `Get started` and run it on all screens. Click a capture to tap one screen. Choose **Focus** to enlarge it and target its controls.
2. **Compare** the two states. Inspect the accessibility tree, console errors and possible sources of horizontal overflow.
3. **Scan widths** on your own development site. When overflow appears or disappears between samples, Screenlab narrows the transition to adjacent pixels.
4. Edit your source, then **Replay**. The lab starts fresh web contexts, repeats the journey and checks the sampled widths again. Export the journey to run it later.

[See the dashboard in action](docs/demo.gif) · [Inspect the full-size workspace](docs/workspace.png)

## Keep the preview in your terminal

Run `npm run view` in another terminal while the workspace is open. Press a number to focus one screen, **0** for all screens or **q** to leave. You can also embed a panel in your own Node CLI or run just the browser UI.

<details>
<summary>See the browser and terminal side by side</summary>

![Screenlab’s terminal follows a phone and then all three screens as the browser opens the Playwright guide.](docs/terminal.gif)

[Embed Screenlab in a CLI](docs/TERMINAL.md)
</details>

## Give an agent the same view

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

Each output directory contains PNGs for available captures, a journey file and a JSON report. Use a different directory for each run. Exit code 1 signals an error and 2 signals overflow under `--strict`.

## Native previews · experimental

Run `node bin/screenlab.js devices` to list simulator states and Android connections. Add `--json` for automation.

[Connect an iOS Simulator or Android emulator](docs/DEVICES.md) with an explicit test app. The browser displays screenshots from the attached device. The host runs the emulator. Native adapters have contract tests only.

## Limits

- Web previews use browser viewport sizes. They cannot prove native keyboard, safe area or OS behavior. [Web integration tests passed on Linux, macOS and Windows](https://github.com/Abelo9996/screenlab/actions/workflows/test.yml).
- “Fits” means the document has at most 1 CSS pixel of horizontal overflow. It can still have clipped content, overlaps or broken controls. Sampling can miss narrow ranges. Scanning resizes a running page, which can change state.
- Use trusted test apps and data. Replays repeat side effects. Native relaunches preserve app data. The loopback service trusts local processes. Screenshots, logs and journeys may contain secrets. Review them before sharing or sending them to an agent.

[Why this problem](docs/EVIDENCE.md) · [Tests and verification](docs/VERIFY.md)
