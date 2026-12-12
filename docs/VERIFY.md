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

The GIF uses four captures of the live workspace during the click journey. Timing is condensed. The heading assertion is an extra check in the JSON journey.

## Local regression suite

Run `npm test`. The integration test connects a real MCP client, a browser dashboard and a local fixture. It reveals a receipt, finds overflow from 350 through 405 px, checks the suspected element and repeats the same interaction after a CSS change. This fixture isolates a known failure for tests. It provides no evidence of a defect in Playwright.

The manual Actions workflow covers Ubuntu, Windows and macOS. Run it before considering release. Native command tests use an injected driver and check the installed CLI version. They do not boot devices.
