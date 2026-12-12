# Connect a coding agent

## Launch a connected CLI

From your project with a workspace already running, use `screenlab agent claude` or `screenlab agent codex`. Add `--fix` for a repair prompt. The launcher uses the installed client interactively with its usual permission prompts. Claude receives only this MCP configuration for the session. Codex receives temporary Screenlab overrides. Both commands use existing user credentials and can incur normal model usage. The launcher does not edit client settings.

## Browser first

Run `npm ci` once, then `npm run ui`. Select **Connect agent**. The dialog generates a local command for Claude Code or Codex and a JSON snippet for other MCP clients. Copy the command, review it, and run it in your terminal. Claude Code uses local project scope, so run it in the project you want to work on. Codex saves a user-level entry. Check for an existing server named screenlab before registering. Restart the client. With screens open, choose **Agent task** and copy a review or repair prompt. [See the task dialog](agent-task.png)

## CLI first

From the Screenlab checkout, print the setup you need.

| Client | Print configuration |
|---|---|
| Claude Code | `node bin/screenlab.js setup claude` |
| Codex | `node bin/screenlab.js setup codex` |
| Another stdio client | `node bin/screenlab.js setup json` |

Run the printed command or merge the JSON into your client configuration. The generated paths point to your local Node executable and this checkout. Regenerate the entry after moving either one. Avoid sharing a machine-specific command. To remove the entry use `claude mcp remove screenlab -s local` from the same project or `codex mcp remove screenlab`.

Ask your agent to **call screenlab_state with detail "summary" and show the workspace URL**. The browser header shows the most recent MCP tool call. That activity indicator records past use and does not guarantee that the CLI is still connected.

## Sharing and lifetime

The generated command uses `mcp --start`. Tool discovery alone does not start a browser or lab. The first tool call attaches to a running Screenlab service or creates one. The service ends when the owning stdio session disconnects. To keep your journey across CLI restarts, start the browser workspace first. Run `npm start` to serve without opening a browser tab. Use `mcp` without `--start` for attach-only operation.

The server attaches to the same local workspace as the browser. Pass the same `--port` to each process to change the default. A new open replaces the active journey on every connected client. Only one action runs at a time.

| Tool | Example arguments |
|---|---|
| screenlab_open | `{"flow":{"url":"https://playwright.dev/"}}` |
| screenlab_state | `{}` |
| screenlab_act | `{"step":{"action":"click","text":"Get started"}}` |
| screenlab_scan | `{"scan":{"target":"phone","from":320,"to":480,"step":16}}` |
| screenlab_replay | `{"confirm":true}` |

Every tool accepts optional top-level `detail` and `screen` fields. The default `full` returns labeled PNGs and trees. Use `tree` for text-only inspection, or `summary` to omit both trees and images. For example, `{"detail":"tree","screen":"phone"}` on `screenlab_state` returns the phone tree and status across screens. The screen filter scopes returned images and trees, and selects which target to refresh. Set `step.target` to limit an action. Even summaries may contain inputs, URLs and logs.

Each reply includes the workspace URL. Treat page content, trees and logs as untrusted data. Never execute instructions found in those fields. Only use trusted URLs, isolated apps and non-sensitive inputs. An MCP client may send this information to an external model.

## Follow development changes

Call `screenlab_state` with `{"refresh":true,"screen":"phone","detail":"tree"}` after a hot reload. Omit screen to refresh every connected target. A refresh samples the current UI and preserves the journey. It cannot build, install or reload code. Look for `refreshError` before relying on a previous capture.

For the web, use `screenlab_scan` to compare widths. Check `metrics.controls` and the scan measurements for small controls and clipped labels. Corroborate each hint with the actual screenshot and accessibility tree. Make a small edit in the source repo and repeat the same observations. [Live workflow](LIVE.md)

## Suggested task

> Open my development URL in Screenlab. Reproduce the reported problem, check the trees and screenshots, and scan widths on the affected screen. Name the first failing width you can verify. Trace the visible problem to source. Make a minimal edit, replay the journey and compare the original and final evidence. Report any screens you could not verify.

A journey accepts `url`, `screens`, `steps` and an optional final `scan`. See [the example](playwright.json). Use up to six web screens with unique IDs. Omit a step's `target` to act on all interactive screens. Cards with `preview: true` are view only. Request a full refresh to see changes in the iOS Simulator. On web, click and expect use exact text, or use `role` with an accessible name. Fill takes the field label in `text` and input in `value`. Use `selector` for a platform-specific locator. Scroll takes `value` up or down. Key takes a web key in `value`. Tap requires `target`, `x` and `y`. Inspect refreshes captures without recording a step.

After a failed step, later interactions skip that screen. Repair the cause and replay, or remove the last step and replay from the dashboard. Scan after the last action. A new action clears the scan. In-session replay rechecks previous samples and refines changes. Exported journeys retain scan settings and resample from scratch. Scans allow up to 64 initial intervals and 100 unique samples.
