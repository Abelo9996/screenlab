# Run a journey in CI

Use a clean checkout with Node 22.12 or newer. Install the Playwright engine on the host once.

```sh
npm ci
npx playwright-core install chromium
node bin/screenlab.js run --journey docs/playwright.json --out .screenlab/results --strict
```

The example talks to the public Playwright website. For a deterministic regression check, start your own application and use a journey exported from the dashboard. Set `--engine firefox` or `--engine webkit` after installing that engine to run a different browser. The [browser workflow](../.github/workflows/browsers.yml) runs a local copy of Screenlab’s replay in all three engines.

## Test a native build

Provision a disposable emulator or simulator and install the app before starting the lab. Pass the corresponding `--native` flags on each invocation. The [native workflow](../.github/workflows/platforms.yml) uses built-in Settings for an independent smoke test. It never needs private app code. It can be run manually under **Actions → Platform smoke tests**.

For an app with a common Sign in control on the web and in both native builds, use steps like these. Replace labels with actual accessible names. Select a screen by ID for platform-specific interactions.

```json
{
  "url": "http://localhost:3000",
  "screens": [{"id": "web", "width": 1280, "height": 800}],
  "steps": [
    {"action": "click", "text": "Sign in"},
    {"action": "expect", "text": "Email"},
    {"action": "expect", "text": "Forgot password?", "target": "web"}
  ]
}
```

## Collect evidence

- Publish `.screenlab/results/junit.xml` to your CI test reporter, including on test failures. Each action produces a test case per selected target. A skipped step is distinct from a failure. A width scan adds one case per sampled width.
- Exit 1 indicates an error. Exit 2 indicates horizontal overflow under `--strict` without an interaction error. The normal threshold tolerates one CSS pixel.
- JUnit omits field values and detailed driver errors. Keep target names non-sensitive. Review report.json, journey.json and final PNGs locally before sharing. They may contain test input, device IDs and app content.
