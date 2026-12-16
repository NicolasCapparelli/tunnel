# Retained implementation entries

## 2026-11-01 — Windows release build command

No runtime change. Confirmed root `npm run build` dispatches the Windows native release with `--no-bundle`, replacing `target/release/tunnel-desktop.exe`. Explained that Windows Search needs a Start Menu shortcut pointing at that stable executable; subsequent builds update the same target. Quit Tunnel from its tray before rebuilding to release the executable lock. No build or app launch performed; no tests apply to this command lookup. Human check: build, then launch through the shortcut; expect the latest local source. Existing H12–H15 remain pending; no new product scope selected.
