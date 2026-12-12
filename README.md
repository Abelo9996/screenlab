# Screenlab

Visual testing workspace for coding agents. Compare 3 web sizes, inspect iOS and Android, and replay failures with Playwright. Local by default.

![One Get started click opens the Playwright installation guide on phone, tablet and laptop. The phone comparison shows both pages.](docs/demo.gif)

```sh
npm ci && npm start -- https://playwright.dev/
```

[One click reached Installation at all 3 widths](docs/playwright.json) in the recorded run. [Still image](docs/workspace.png) · [Reproduce it](docs/VERIFY.md)

## Watch your agent work

From this private checkout, use Node 22.12+ and Chrome, Edge or Playwright Chromium. Open [the workspace](http://127.0.0.1:4179). No account or API key required. If a browser is missing, run `npx playwright-core install chromium`.

1. **Pin baseline**. Choose **Click**, enter `Get started` and run it on all screens. Click a capture directly to tap one screen.
2. **Compare** the two states. Inspect the accessibility tree, console errors and possible sources of horizontal overflow.
3. **Scan widths** on your own development site. When overflow appears or disappears between samples, Screenlab narrows the transition to adjacent pixels.
4. Edit your source, then **Replay**. The lab starts fresh web contexts, repeats the journey and checks the sampled widths again. Export the journey to run it later.

## Keep the preview in your terminal

Run `npm run view` in another terminal while the workspace is open. Press a number to focus one screen, **0** for all screens or **q** to leave. You can also embed a panel in your own Node CLI or run just the browser UI.

[Watch the browser and terminal together](docs/terminal.gif) · [Embed Screenlab in a CLI](docs/TERMINAL.md)

## Give an agent the same view

Keep the workspace running. Start `node bin/screenlab.js mcp` as a stdio MCP server from this directory. The dashboard follows actions from the agent. [Tool inputs and connection guide](docs/AGENTS.md)

Or use the CLI from another terminal.

```sh
node bin/screenlab.js send '{"op":"scan","scan":{"target":"phone"}}' --out .screenlab/before
node bin/screenlab.js send '{"op":"replay"}' --out .screenlab/after --strict
```

Each output directory contains PNGs for available captures, a journey file and a JSON report. Use a different directory for each run. Exit code 1 signals an error and 2 signals overflow under `--strict`.

## Native previews · experimental

[Connect an iOS Simulator or Android emulator](docs/DEVICES.md) with an explicit test app. The browser displays screenshots from the attached device. The host runs the emulator. Native adapters have contract tests only.

## Limits

- Web previews use browser viewport sizes. They cannot prove native keyboard, safe area or OS behavior. Chrome on macOS is verified locally. Linux and Windows checks are pending.
- “Fits” means the document has at most 1 CSS pixel of horizontal overflow. It can still have clipped content, overlaps or broken controls. Sampling can miss narrow ranges. Scanning resizes a running page, which can change state.
- Use trusted test apps and data. Replays repeat side effects. Native relaunches preserve app data. The loopback service trusts local processes. Screenshots, logs and journeys may contain secrets. Review them before sharing or sending them to an agent.

[Why this problem](docs/EVIDENCE.md) · [Tests and verification](docs/VERIFY.md)
