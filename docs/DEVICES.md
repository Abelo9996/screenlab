# Attach a test device

[Start from your project](START.md) or attach a running build below. iOS control uses [AXe](https://github.com/cameroncooke/AXe). The Android bridge and experimental iOS XCTest option run [agent-device](https://github.com/callstack/agent-device) locally. Use dedicated, disposable test environments with the app installed. Never use personal devices or production accounts.

Run `node bin/screenlab.js devices` to check the host before connecting. Use `--json` for machine-readable device IDs, connection states and setup hints. This reads the simulator list and runs `adb devices`, which can start the local ADB server. It never boots a simulator or opens an app. A connected transport alone cannot confirm app availability or control. Keep device IDs out of public issue reports.

- For iOS use a macOS host with Xcode, its command line tools and a booted Simulator. Find its UDID with `xcrun simctl list devices booted`.
- For Android use the Android SDK, an emulator and an authorized ADB connection. Find the serial with `adb devices`. `screenlab doctor` looks for the SDK in `ANDROID_HOME`, `~/Library/Android/sdk` and the Homebrew `android-commandlinetools` root, and lists numbered install steps for anything missing. `screenlab setup android` prints those steps; add `--yes` to run them and boot an emulator named Screenlab. The download is several GB. `screenlab stop` shuts down an emulator or simulator the lab booted unless you pass `--keep-device`.

## Browser setup

Run `npm run ui` and choose **iOS Simulator · Android Emulator**. The picker lists booted simulators and authorized Android transports. Select a dedicated device and enter the installed app’s identifier. Add a web URL for a combined session, or leave it blank. Select **Open selected targets**. Changing targets replaces the current session, so export your journey first.

Device selection is available from the local dashboard. MCP clients can interact with targets you have connected. Imported journeys never choose devices for you.

**iOS mode** selects Interactive when AXe is installed. Choose a booted simulator, then **List installed apps**. Taps use points. Click and expect use exact accessibility labels or an identifier in `selector`. Fill taps the field and types at the cursor. Clear existing text yourself. Input depends on the simulated keyboard layout.

Without AXe the default is live preview. Screenlab launches the app with Xcode’s simctl and captures the visible simulator display, including other apps if you switch. Use Live view and change the app in Simulator. This mode has no automation tree, skips group interactions and rejects direct taps. The separate XCTest option is experimental.

## Terminal setup

Substitute your own identifiers in these examples.

```sh
npm start -- --native ios-preview:SIMULATOR_UDID:org.example.test
# For interactive control instead
npm start -- --native ios-axe:SIMULATOR_UDID:org.example.test
npm start -- --native android:EMULATOR_SERIAL:org.example.test
```

Supply one iOS flag and the Android flag to connect both platforms. Add a web URL as the first argument after `--` to compare with a website. Native targets are named `ios` and `android`. Provide the flags again when importing a journey on another host.

## Verify an interactive connection

1. Confirm the named test app opens. Compare the visible screen with its capture and inspect the interactive accessibility tree.
2. Select one native target, click a known label, then expect a unique label on the next screen. Check the screenshot as well as the assertion.
3. Verify a coordinate tap on a harmless control. AXe reports logical point dimensions separately from PNG resolution. Android uses display pixels.
4. Replay on disposable data and confirm the same state. Record OS, driver, target and outcome before claiming support.

A launch or replay can terminate and relaunch the test app. Screenlab closes its driver session when the lab closes. Attaching an existing device from the browser does not build, install or reset its app. Device setup, driver permissions and OS compatibility remain host responsibilities. Native keyboard commands and CSS width scans are unavailable.
