# Working on Tunnel

- Leave manual and visual testing to the user unless they explicitly authorize it for the task. Do not launch an emulator, inspect screenshots, or interactively exercise the app without that authorization.
- Automated unit tests, typechecks, and compilation/build checks are allowed. Keep verification proportional to the change and avoid repeated checks without a new reason.
- Use the vendored Aurora core and the appropriate web/native adapter. Preserve one shared core instance and the stable theme contract.
- Windows and Android are the first targets. macOS follows; remote-device tunneling remains future scope. Singularity now uses Cloudflare Access and Entanglement realtime sync, alongside the existing text/images/files transfer flow.

Before project work, read the project-root `continuity/agent/instructions.md`, `continuity/status.md`, and complete `continuity/agent/map.md`; reuse unchanged loaded context and follow relevant routes into source. Before ending every user-facing turn, update the implementation log and capture changed planning intent; follow the contract's UI design reading rules. Before every otherwise-authorized commit and every handoff, review changes, update affected Continuity documentation alongside implementation, and review status and changed links. Unaffected documents need no ceremonial edit. Follow all applicable repository instructions.

Keep tool output focused: select source symbols/ranges before reading, redirect verbose builds to logs, and wait on the actual build session with bounded waits. When inspecting a running log, read only new lines since the last offset and actionable failures; avoid unchanged polling or rerunning passing checks without a source change or unresolved failure.

Singularity is implemented in the Windows and Android app shells: Cloudflare Access Managed OAuth with PKCE, platform token storage, per-account local SQLite, realtime Entanglement sync, searchable raw quanta and structured spaces/entries. The user must still deploy/configure Cloudflare and verify the OAuth/CORS paths on their account and devices. Keep manual/visual checks with the user.

## Post-major-turn build delivery (Android Dispatch & macOS executable)

Every time a major turn from an agent that changes the app is complete, before concluding the turn:

1. **Dispatch the latest Android build:** When the change is worth distinguishing from the prior phone build, bump `expo.version` and `expo.android.versionCode` in `apps/mobile/app.json` (and matching `version` in `apps/desktop/src-tauri/tauri.conf.json`). Build the latest signed ARM64 release APK and publish it to Dispatch via `npm run dispatch -- --notes "Short summary\n- Change 1\n- Change 2"` (use `--skip-build` only when `npm run build:android:apk` already succeeded for the final code in the same turn). Never dispatch a stale, failed, or unsigned APK; if the build or Dispatch daemon fails, fix it or state plainly that no new build was dispatched.
2. **Update the macOS executable to the latest build (on macOS):** Rebuild the desktop release (`npm run build:desktop`, or pass `--build` to `mac:install`) and run `npm run mac:install` so `/Applications/Quanta.app` (with the latest binary, app logo, ad-hoc signature, LaunchServices registration, and Dock pin) and the `quanta` terminal executable (`/opt/homebrew/bin/quanta`) are always updated to the latest build. Do not interactively launch or visually test the app without explicit user authorization.
