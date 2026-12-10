# iOSAndroidEmulator

A local, browser-based workbench for building and testing **Kotlin Multiplatform (KMP)** apps on Windows. It brings an Android runtime, an iOS-style web shell, Gradle builds, and platform logs together in one interface.

> **Platform note:** Android runs as a Redroid 16 container using `redroid/redroid:16.0.0-latest` by default. The iOS pane is a browser-based shell for Compose Multiplatform Wasm/JS builds; it is not an Apple simulator and cannot run native `.ipa` or `.app` binaries on Windows.

## At a glance

- **Android 16:** Redroid in Docker, ADB install and launch for APKs, and an interactive browser stream over WebRTC.
- **iOS-style shell:** A simulated iPhone/iPad home screen for Compose Multiplatform `wasmJs`/`js` browser builds, including app icons, safe areas, touch interaction, and console logs.
- **Gradle runner:** Build a dropped KMP project for Android, the iOS Wasm shell, or both, then deploy the results.
- **Unified diagnostics:** Review Docker/WSL/ADB checks, Android logcat, Wasm console output, and Gradle output.

## Illustrations

### Application architecture

```mermaid
flowchart LR
    Browser["Browser workbench<br/>React + Vite"]
    Api["Local API<br/>Fastify :4100"]
    Shared["Shared TypeScript<br/>contracts"]
    Docker["Docker Desktop / WSL2"]
    Redroid["Redroid 16<br/>Android runtime"]
    ADB["ADB<br/>install, launch, input"]
    RTC["WebRTC bridge<br/>H.264 video + input"]
    IOS["iOS-style shell<br/>Wasm/JS apps"]
    Gradle["KMP Gradle project"]

    Browser <-->|"HTTP + WebSocket"| Api
    Browser -->|"WebRTC video / input"| RTC
    Api --> Shared
    Browser --> Shared
    Api --> ADB
    ADB --> Redroid
    Docker --> Redroid
    RTC --> Redroid
    Browser --> IOS
    Api -->|"build + deploy"| Gradle
    Gradle -->|"APK"| ADB
    Gradle -->|"Wasm distribution"| IOS
```

### Typical build-and-test loop

```mermaid
flowchart TD
    Project["Drop a KMP project"] --> Targets{"Choose targets"}
    Targets --> AndroidBuild["Gradle: assembleDebug"]
    Targets --> WasmBuild["Gradle: wasmJsBrowserDistribution"]
    AndroidBuild --> Apk["Install APK with ADB"]
    Apk --> AndroidRun["Inspect Android in browser"]
    WasmBuild --> WasmInstall["Deploy browser bundle"]
    WasmInstall --> IosRun["Test in iOS-style shell"]
    AndroidRun --> Logs["Review unified logs"]
    IosRun --> Logs
```

    ### Emulator views

    The workbench can show Android and iOS side by side, or expand either emulator to fill the workspace.

    **Side-by-side Android and iOS**

    ![Android and iOS emulators displayed side by side](docs/images/workbench-split-view.png)

    **Android focused view**

    ![Android emulator expanded to fill the workspace](docs/images/android-focused-view.png)

    **iPhone focused view**

    ![iOS-style iPhone shell expanded to fill the workspace](docs/images/ios-focused-view.png)

## Requirements

- Windows 11 (the included launcher and Redroid setup are Windows-oriented)
- Node.js 20 or newer and npm
- Docker Desktop with its WSL2 backend for Android
- Android SDK Platform-Tools (`adb.exe`)
- A WSL2 kernel/runtime with Binder and compatible netfilter support; Android 16 also needs `/dev/ashmem`
- Chrome or Edge with WebRTC support
- For building KMP projects: a suitable JDK, Android SDK, and a working Gradle wrapper in the project

Run the preflight script to inspect the local WSL2, Docker, ADB, Binder, and ashmem setup:

```powershell
.\scripts\setup-redroid-wsl.ps1
```

The script reports prerequisites; it does not install or configure a custom WSL2 kernel. Redroid depends on host-kernel features, so a Docker image alone cannot supply missing Binder, ashmem, or netfilter support. If ashmem is not built into the Docker Desktop WSL2 kernel, the app can load a local kernel-matched module from `data/ashmem/ashmem_linux.ko` before starting Android 16.

## Quick start

### Recommended: Windows launcher

```powershell
.\scripts\start.ps1
```

The launcher checks Node.js, starts the Compose Redroid service (default image: `redroid/redroid:16.0.0-latest`) when Docker is available, builds the shared TypeScript package, and starts the API and web workbench. `REDROID_IMAGE` can override the default.

Open the address printed by Vite (normally [http://localhost:5173](http://localhost:5173)).

### Manual start

From the project root:

```powershell
npm install
npm run build
npm run dev
```

The development command starts both the Fastify API (`4100`) and Vite (`5173`). Vite proxies `/api`, `/ios-apps`, and `/ws` to the API.

To run the API in production mode after building:

```powershell
npm start
```

The production server serves the built web UI when `packages/web/dist` exists.

## Using the workbench

Use the **‹ Android** and **iPhone ›** buttons in the top toolbar to focus one emulator in the full workspace. Click the selected button again to return to the side-by-side view. Focus mode enlarges the selected device frame.

### Android

1. Start Docker Desktop and wait for its engine to become ready.
2. Start **Redroid 16** from the Android pane. After a fresh boot, the workbench wakes the display and opens the Android home screen automatically. On Windows, the app loads `data/ashmem/ashmem_linux.ko` first if the kernel does not already expose `/dev/ashmem`. If you start with `docker compose up -d redroid`, load the module yourself beforehand.
3. Wait for the environment status to show the ADB device as `device` (not `offline`).
4. Drop an `.apk` onto the Android pane. The workbench uploads it, runs `adb install -r -d`, and tries to launch its main activity.
5. Use the Android pane to view the stream and send touch, keyboard, navigation, and rotation input.

Check ADB from PowerShell:

```powershell
adb connect 127.0.0.1:5555
adb devices -l
```

The default Redroid ADB endpoint is `127.0.0.1:5555`. The Android pane mirrors the applied Redroid display profile and reconnects its stream after a display reconfiguration. Its device frame is scaled to the selected profile's approximate diagonal; Android resolution changes affect pixel detail/aspect ratio, not the physical size of the simulated phone.
The workbench does not automatically select a connected physical phone. Redroid must be online before APK uploads target it; this prevents an APK from being silently installed on the wrong device. To deliberately select another ADB device, use `POST /api/android/select` with its serial.

The Android device picker includes Google Pixel 11, Pixel 11 Pro, Pixel 11 Pro XL, and Pixel 11 Pro Fold cover/unfolded previews. The Redroid display controls also include those Pixel profiles, which change the guest display when applied and restarted.

### iOS-style Wasm shell

The iOS pane provides an iPhone/iPad-style home screen for browser-rendered apps. Install an app by dropping either:

- A `.zip` containing a Compose Multiplatform Wasm/JS browser distribution (for example, `wasmJsBrowserDistribution`), or
- A built distribution folder containing its web entry point.

The built-in KMP showcase app demonstrates the shell. Native Apple `.ipa` and `.app` packages are not supported: they require macOS, Xcode, and Apple runtime tooling.

The iOS-style shell includes iPhone 18 Pro, iPhone 18 Pro Max, and foldable iPhone Duo cover/unfolded preview profiles. Choose a model in the iOS pane to resize that browser preview. iOS profiles are independent of Redroid's Android-only display settings. These device shapes and dimensions are approximate browser previews, not official device specifications or native iOS simulators.

### KMP Gradle runner

Drop a KMP project folder onto a pane or use the **KMP Gradle Runner**. The runner expects the project’s Gradle wrapper (`gradlew.bat` on Windows), detects common module names such as `composeApp`, `shared`, or `app`, and supports Android, Wasm, or both targets.

Default tasks:

| Target | Gradle task |
| --- | --- |
| Android | `:<module>:assembleDebug` |
| iOS-style browser shell | `:<module>:wasmJsBrowserDistribution` |

Build tasks can be specified in the runner. Android output is installed when a device is connected; a discovered Wasm distribution is deployed to the iOS-style shell.

## Configuration

Redroid defaults can be set with environment variables before starting the application. In **Setup & Diagnostics → Redroid 16 Docker Controls**, choose a phone/tablet profile and a resolution from Low through 8K, or enter custom width, height, and DPI values. Resolution presets preserve the selected device aspect ratio and approximate its physical diagonal through DPI; 8K uses a 7680-pixel long edge. 8K and other high resolutions require substantially more host memory and graphics performance and may not stream smoothly on every system. Click **Apply & Restart** to recreate Redroid with the new boot settings; Android restarts, while installed apps and data remain in the Docker-managed volume. Browser-saved settings are stored in the ignored `data/redroid-config.json` file and take precedence over the environment variable defaults on later starts.

| Variable | Default | Description |
| --- | --- | --- |
| `REDROID_IMAGE` | `redroid/redroid:16.0.0-latest` | Redroid Docker image |
| `REDROID_ADB_PORT` | `5555` | Host port forwarded to the container’s ADB port |
| `REDROID_WIDTH` | `720` | Android display width |
| `REDROID_HEIGHT` | `1600` | Android display height |
| `REDROID_DPI` | `320` | Android display density |
| `REDROID_GPU_MODE` | `guest` | Redroid GPU mode (`guest`, `host`, or `auto`) |
| `REDROID_ARM_TRANSLATION` | `false` | Enable the service’s ARM ABI translation options |

The Compose service persists Android state in the Docker-managed `kmp-redroid-data` volume. This keeps Android's Linux filesystem semantics intact on Windows. If you change the ADB port, use the same port when connecting ADB.

## API and live connections

The local API exposes the workbench’s main operations:

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | API health check |
| `GET /api/env` | Docker, WSL, ADB, Redroid, and device status |
| `POST /api/env/redroid/start` | Start or reuse the Redroid container |
| `POST /api/env/redroid/stop` | Stop Redroid |
| `POST /api/android/select` | Explicitly select an ADB device by serial |
| `POST /api/android/install` | Upload and install an APK |
| `GET /api/ios/apps` | List installed shell apps |
| `POST /api/ios/install-zip` | Install a zipped browser app |
| `GET /ws/events` | Stream environment, log, and Gradle events |
| `GET /ws/webrtc` | WebRTC signaling for the Android display |

These endpoints are intended for local development, not as a public or production service.

## Project layout

```text
packages/
  server/       Fastify API, ADB, Redroid, Gradle, iOS registry, WebRTC
  shared/       Shared API and UI TypeScript types
  web/          React workbench and Vite configuration
scripts/
  start.ps1             Windows launcher
  setup-redroid-wsl.ps1 WSL2/Docker/ADB preflight checks
docker-compose.yml      Redroid service configuration
data/                   Uploads, iOS shell apps, and legacy Android data backup
```

`data/` contains uploads and user-provided app content. It is local and should not be committed or published. Android runtime state lives in the Docker-managed volume; if the workbench replaces an older Windows bind-mounted container, its existing `data/redroid` directory is left untouched as a backup and is not automatically migrated.

## Troubleshooting

### The Android device appears as `offline`

Wait for Android to finish booting, then check `adb devices -l`. If it remains offline, inspect the Redroid container and host-kernel prerequisites. A container marked “running” does not guarantee that Android or ADB has completed startup.

On Windows, **Start Redroid** loads available filter, raw, NAT, and mangle modules in the Docker Desktop WSL kernel. If it loads any modules while the container is already running, it restarts the container so Android networking can initialize with them. If Android is booted but ADB shell checks fail, startup resets and reconnects Redroid's ADB transport once.

### Android 16 does not boot because ashmem is missing

Check that `/dev/ashmem` exists in the Docker Desktop WSL2 kernel. If it does not, place an `ashmem_linux.ko` built for that exact kernel at `data/ashmem/ashmem_linux.ko`; **Start Redroid** loads it before starting the container and restarts an already-running container if the module was newly loaded. Kernel modules must match both the kernel release and symbol versions. Do not use a module built for another WSL kernel. The local module is ignored by Git and is not included in the repository. It remains loaded until WSL or Docker Desktop restarts; starting Redroid loads it again when the file is present.

### `iptables-restore: unable to initialize table 'filter'`

This indicates that Android’s networking service cannot access the expected legacy netfilter tables from the host kernel. Check that the Docker/WSL2 kernel provides the required netfilter support and modules. On Windows, use **Start Redroid** to load available kernel modules and restart the guest. If the required modules are absent from the kernel, use a WSL2 kernel/modules image that includes them. This is a host-kernel configuration issue; changing the Android app or APK will not add kernel features.

### APK install hangs or reports missing `/data/user/0` directories

Android app installation requires a Linux-compatible `/data` filesystem. The workbench uses the Docker-managed `kmp-redroid-data` volume for this. When replacing an older Windows bind mount, **Start Redroid** keeps the old `data/redroid` directory as a backup and starts a fresh Android data volume; previous apps and settings are not automatically migrated.

### APK upload or install fails

- Confirm the API responds at [http://localhost:4100/api/health](http://localhost:4100/api/health).
- Confirm the workbench is using the Vite URL and that the API process is still running.
- Check that `adb devices -l` reports the target as `device`.
- The workbench waits for Android boot and Package Manager readiness before installing. If ADB reports that the device is still booting, the install is retried briefly; keep the upload open while Android starts.
- Review the APK and Android logs in the workbench. Install errors include ADB output and report when the install command times out (after up to 180 seconds for large APKs).
- Ensure the APK is compatible with the Android version and ABI exposed by the Redroid image.

### Docker reports a container-name conflict

The workbench uses the fixed container name `kmp-redroid-android16` and reuses an existing container where possible. If Docker Compose and the workbench are both managing different containers with the same name, stop the duplicate manager and check `docker ps -a`; do not remove the container if you need its persisted state.

### WebRTC video does not appear

Make sure Redroid is booted and ADB is connected, then reconnect the Android stream. Use a current Chrome or Edge browser. The browser and network path must permit local WebRTC traffic.

## Development and validation

```powershell
npm run typecheck
npm run build
```

The repository is an npm workspace containing the shared types, server, and web application. There is no separate automated test command currently defined in the workspace scripts.

## Security and data handling

- Redroid runs as a privileged Docker container with a Docker-managed data volume; treat it as a local development environment.
- Keep the API, Vite server, and ADB port bound to trusted local interfaces. Do not expose them directly to the internet.
- Uploaded APKs, installed iOS-shell apps, and the legacy Android data backup are stored under `data/` and are excluded from source control. Live Android state is stored in the `kmp-redroid-data` Docker volume.
- Do not upload apps or project files that you do not have permission to use.
