# Attach a test device

The optional native bridge runs [agent-device](https://github.com/callstack/agent-device) locally. Use dedicated, disposable test environments with the app installed. Never use personal devices or production accounts.

Run `node bin/screenlab.js devices` to check the host before connecting. Use `--json` for machine-readable device IDs, connection states and setup hints. This reads the simulator list and runs `adb devices`, which can start the local ADB server. It never boots a simulator or opens an app. A connected transport alone cannot confirm app availability or control. Keep device IDs out of public issue reports.

- For iOS use a macOS host with Xcode, its command line tools and a booted Simulator. Find its UDID with `xcrun simctl list devices booted`.
- For Android use the Android SDK, an emulator and an authorized ADB connection. Find the serial with `adb devices`.

Substitute your own identifiers in these examples.

```sh
npm start -- --native ios:SIMULATOR_UDID:org.example.test
npm start -- --native android:EMULATOR_SERIAL:org.example.test
```

Supply both flags to connect both platforms. Add a web URL as the first argument after `--` to compare with a website. Native targets are named `ios` and `android`. Provide the flags again when importing a journey on another host.

## Verify the connection

1. Confirm the named test app opens. Compare the visible screen with its capture and inspect the interactive accessibility tree.
2. Select one native target, click a known label, then expect a unique label on the next screen. Check the screenshot as well as the assertion.
3. Verify a coordinate tap on a harmless control. iOS captures request one pixel per logical point. Android uses display pixels.
4. Replay on disposable data and confirm the same state. Record OS, driver, target and outcome before claiming support.

A launch or replay can terminate and relaunch the test app. Screenlab closes its driver session when the lab closes. It does not build, install or reset the app. Device setup, driver permissions and OS compatibility remain host responsibilities. Native keyboard commands and CSS width scans are unavailable.
