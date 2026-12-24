# From a project folder to a live workspace

Install once in a Screenlab checkout with Node 22.12 or newer.

```sh
npm ci
npm link
```

Run `screenlab doctor` in a trusted project folder. It reads local metadata and checks tools. It does not start the project. Install your project's normal dependencies first. Use development builds and test accounts. Project builds run your project's own scripts with your local permissions.

## Choose a starting point

| Project | Command | How it starts |
|---|---|---|
| Vite, Next.js, React or Node | `screenlab dev web` | Runs the first available npm script among dev, web and start. Watches for a loopback URL in the server output. |
| Already running site | `screenlab ui http://localhost:3000` | Attaches to an existing server. |
| Xcode project | `screenlab dev ios` | Uses one workspace or project at the current folder's top level, Debug configuration and a matching scheme. Pass `--scheme Name` for a different scheme. |
| Android Gradle project | `screenlab dev android` | Runs the wrapper's app module debug assembly. Requires one debug APK. |
| React Native | `screenlab dev ios` or `screenlab dev android` | Uses the standard ios or android folder and starts Metro. Prepare pods and SDKs first. |
| Expo | `screenlab dev ios` or `screenlab dev android` | Uses run:ios or run:android for projects with static identifiers in app.json. Starts the bundler separately. Expo may generate native files. Start in a clean checkout. |
| Flutter | `screenlab dev web`, `screenlab dev ios` or `screenlab dev android` | Starts the web server or installs a debug build. For native hot reload use your usual Flutter session on the same device and attach through the browser. |

These are conventional layouts. Custom build systems, signing, product flavors, monorepos, complex schemes and dynamic manifests can require a manual build. Screenlab does not provision SDKs, accept licenses or change signing settings. Native build automation is experimental. The [verification record](VERIFY.md) lists the combinations tested.

## Capacitor

Run `screenlab doctor` at the project root. It reads a literal appId from capacitor.config.json, .ts or .js without executing project code. For a first build, build the web assets and run `npx cap sync ios` or `npx cap sync android` yourself. Use `screenlab dev ios` for the standard ios/App project or `screenlab dev android` for the Android wrapper.

### One workspace for iOS, Android and web

With both Capacitor platforms synced and your dev server already running, use its actual loopback URL.

```sh
screenlab dev ios android web --live-url http://127.0.0.1:5173
```

The native builds start sequentially to reduce peak load. Each simulator can still cause a CPU spike during boot. Omit a platform to reduce load. Without a URL, adding web starts the detected web script. For a prebuilt Simulator app, add `--install ./build/App.app`. Android still builds from its synced project. To use one web viewport, pass a `--journey` file containing `{"screens":[{"id":"phone","width":390,"height":844}]}`.

For iOS hot reload, start your own dev server and use its trusted loopback URL. Choose one command.

```sh
screenlab dev ios --live-url http://127.0.0.1:5173
screenlab dev ios --install ./build/App.app --live-url http://127.0.0.1:5173
```

Screenlab changes server.url in a temporary copy of the simulator app and deletes that copy after installation. The installed app continues to load that URL until you reinstall without the flag. Only point it at code you trust because the page can use native plugins.

For Android hot reload, use the same flag from the project root after `npx cap sync android`:

```sh
screenlab dev android --live-url http://127.0.0.1:5173
```

Screenlab builds the debug APK with a temporary Gradle init script. It overlays a debug-only capacitor.config.json with server.url and a manifest that allows cleartext HTTP. Both live in a temporary folder that is deleted after the build, so tracked files never change. It then runs `adb reverse` so 127.0.0.1 inside the emulator reaches your dev server. Rebuild without the flag to go back to bundled assets. Serve pages with `Cache-Control: no-cache`, as Vite and most dev servers do. Otherwise the WebView can keep an old page across relaunches and a replay compares stale code.

On a sparse iOS tree, AXe 2.2.0 can expose visible WebKit controls. Look for rows with `web:true`. Try click, expect or fill with a unique exact label. Fill types at the cursor. Static page text, custom controls and covered fields may be missing. Use the screenshot, tap and type, or open the URL separately in a web screen. That browser has separate cookies and storage.

## Native prerequisites and fallback

Use a Mac with Xcode, its command line tools and an installed iOS Simulator runtime. For input and streaming install [AXe](https://github.com/cameroncooke/AXe) with `brew install cameroncooke/axe/axe`. For Android, use Android Studio's SDK Manager to install Platform Tools, Build Tools, Emulator, Command-line Tools and a Google APIs system image matching your CPU. Set ANDROID_HOME for a custom SDK path. AVD creation expects a Pixel 6 hardware profile. You can instead create an AVD named Screenlab in Device Manager.

```sh
screenlab boot ios
screenlab boot android
```

Each command creates or reuses a dedicated virtual device named Screenlab and prints its identifier. Run just the one you need. You can do the same in the browser with **Start dedicated device**. Devices remain available between sessions. Shut them down in Simulator or Android Studio when done.

To skip project detection, use a simulator .app directory or an Android APK. A physical-device iOS archive cannot run in Simulator.

```sh
screenlab dev ios --install ./build/Example.app
screenlab dev android --install ./build/example.apk --app org.example.app
```

For an app already installed on the dedicated device use `--app org.example.app` alone. For **another running emulator**, open `screenlab`, choose the device picker and select that exact device. Click **List installed apps** or enter the identifier. Android suggestions show third-party packages on emulators only. Keep your normal build tools running for hot updates.

## Work alongside an agent

Open a screen, click **Pin baseline** and turn on **Live view**. From another terminal in your project run one command.

```sh
screenlab agent codex
screenlab agent claude --fix
```

These start your installed CLI with temporary MCP settings and a prompt. No stored client configuration changes. Without `--fix` the prompt requests a review. With it, the prompt asks the agent to make a focused change and verify it. The prompts are instructions, not enforced permissions. Review tool requests and edits. Client credentials and usage costs are yours. Connected agents can receive screenshots, logs, inputs and app text. Close unrelated screens first. The CLI uses port 4179 by default. If your workspace printed another port, add `--port NUMBER`.

Screens are live as soon as they open. Click a title to focus one screen, then use **Appearance** for themes and rotation. **Tools** has steps, width checks, before and after, and saved pictures. [Details and privacy](LIVE.md)

## Troubleshooting

- If the web server prints no local URL, start it separately and use `screenlab ui URL`. Install Chrome or run `npx playwright-core install chromium` in the Screenlab checkout.
- If a build succeeds but the UI is unchanged, check the bundler, rebuild or relaunch. A refresh captures the visible screen without rebuilding anything.
- If iOS control fails, try `--preview` or choose Live preview. Confirm Xcode and the installed AXe version with `screenlab doctor`.
- Run `screenlab stop` on the same port, or use Ctrl+C. Dedicated iOS and Android devices booted by this dev session shut down too. The Android driver uses a private daemon directory. Use `screenlab stop --keep-device` to leave it running. Pre-existing devices stay running. To also shut down the selected pre-existing Android AVD named Screenlab, use `screenlab stop --shutdown-android` while the workspace is running.
