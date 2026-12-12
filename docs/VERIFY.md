# Reproduce the web demo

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
