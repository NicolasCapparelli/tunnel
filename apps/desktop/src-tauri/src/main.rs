#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#[cfg(windows)]
mod notifications;
mod protocol;
mod server;
mod stream;
use server::*;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager,
};
#[cfg(any(windows, target_os = "linux"))]
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

pub fn show_history(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    let _ = app.emit("tunnel-history", ());
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .args(["--tray"])
                .build(),
        )
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _, event| {
                    if event.state() == ShortcutState::Pressed {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.unminimize();
                            let _ = w.set_focus();
                        }
                        let _ = app.emit("quanta-quick-capture", ());
                    }
                })
                .build(),
        )
        .setup(|app| {
            #[cfg(any(windows, target_os = "linux"))]
            app.deep_link().register_all()?;
            let state = TunnelState::load(app.handle())?;
            app.manage(state.clone());
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = serve(handle.clone(), state.clone()).await {
                    state.inner.lock().await.error = Some(error);
                    let _ = handle.emit("tunnel-changed", ());
                }
            });
            let open = MenuItem::with_id(app, "open", "Open Quanta", true, None::<&str>)?;
            let history =
                MenuItem::with_id(app, "history", "Tunnel history", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Quanta", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &history, &quit])?;
            TrayIconBuilder::with_id("quanta-tray")
                .tooltip("Quanta · Prism & Tunnel")
                .icon(app.default_window_icon().ok_or("Missing app icon")?.clone())
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "quit" => app.exit(0),
                    "history" => show_history(app),
                    _ => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        if let Some(w) = tray.app_handle().get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                })
                .build(app)?;
            if let Err(e) = app.global_shortcut().register("Control+Shift+Space") {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    handle.state::<TunnelState>().inner.lock().await.error =
                        Some(format!("Shortcut unavailable: {e}"));
                });
            }
            if std::env::args().any(|a| a == "--tray") {
                if let Some(w) = app.get_webview_window("main") {
                    w.hide()?;
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            snapshot,
            pairing,
            send_text,
            save_attachment,
            save_all_photos,
            preview_attachment,
            pick_attachments,
            preview_draft,
            copy_attachment,
            unpair,
            clear_history,
            preferences,
            rename_device,
            pick_approved_folder,
            set_approved_paths,
            read_draft_bytes,
            save_quanta_blob_file,
            write_quanta_cache_blob,
            read_quanta_cache_blob,
            get_quanta_secret,
            set_quanta_secret,
            clear_quanta_secret,
            load_quanta_db,
            save_quanta_db,
            set_app_icon,
            authenticate_biometric,
            save_export_file,
            pick_backup_file,
            write_approved_path_file
        ])
        .build(tauri::generate_context!())
        .expect("Quanta failed to build")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen {
                has_visible_windows,
                ..
            } = event
            {
                if !has_visible_windows {
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.show();
                        let _ = w.unminimize();
                        let _ = w.set_focus();
                    }
                }
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}

fn auth_file_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("quanta-auth.json"))
}

#[tauri::command]
async fn set_app_icon(app: tauri::AppHandle, icon_id: String) -> Result<(), String> {
    let bytes: &'static [u8] = match icon_id.as_str() {
        "faceted" => include_bytes!("../icons/variant-faceted.png"),
        "refracted" => include_bytes!("../icons/variant-refracted.png"),
        "core" => include_bytes!("../icons/variant-core.png"),
        _ => include_bytes!("../icons/variant-quantum.png"),
    };
    let rgba = image::load_from_memory(bytes)
        .map_err(|e| e.to_string())?
        .to_rgba8();
    let (w, h) = rgba.dimensions();
    let image = tauri::image::Image::new_owned(rgba.into_raw(), w, h);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_icon(image.clone());
    }
    if let Some(tray) = app.tray_by_id("quanta-tray") {
        let _ = tray.set_icon(Some(image));
    }
    Ok(())
}

#[tauri::command]
async fn authenticate_biometric(reason: String) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        let prompt = reason.replace('\\', "\\\\").replace('"', "\\\"");
        let script = format!(
            r#"import Foundation
import LocalAuthentication
let ctx = LAContext()
var err: NSError?
if ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &err) {{
    let sem = DispatchSemaphore(value: 0)
    var ok = false
    ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "{prompt}") {{ success, _ in
        ok = success
        sem.signal()
    }}
    _ = sem.wait(timeout: .now() + 60)
    exit(ok ? 0 : 1)
}}
exit(2)
"#
        );
        let status = tokio::task::spawn_blocking(move || {
            std::process::Command::new("/usr/bin/swift")
                .args(["-e", &script])
                .status()
        })
        .await
        .map_err(|e| e.to_string())?;
        return match status {
            Ok(s) => Ok(s.success()),
            Err(_) => Ok(false),
        };
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = reason;
        Ok(false)
    }
}

#[tauri::command]
async fn save_export_file(name: String, bytes: Vec<u8>) -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(move || {
        let clean = name.replace(['/', '\\', '\0'], "_");
        let Some(dest) = rfd::FileDialog::new().set_file_name(&clean).save_file() else {
            return Ok(None);
        };
        std::fs::write(&dest, &bytes).map_err(|e| e.to_string())?;
        Ok(Some(dest.to_string_lossy().to_string()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn pick_backup_file() -> Result<Option<Vec<u8>>, String> {
    tokio::task::spawn_blocking(move || {
        let Some(src) = rfd::FileDialog::new()
            .add_filter("Quanta Backup", &["json", "zip"])
            .pick_file()
        else {
            return Ok(None);
        };
        let data = std::fs::read(&src).map_err(|e| e.to_string())?;
        Ok(Some(data))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn write_approved_path_file(
    state: tauri::State<'_, TunnelState>,
    alias: String,
    name: String,
    bytes: Vec<u8>,
) -> Result<Option<String>, String> {
    let dir_str = {
        let inner = state.inner.lock().await;
        inner.approved_path_for(&alias)
    };
    let Some(dir) = dir_str else {
        return Ok(None);
    };
    tokio::task::spawn_blocking(move || {
        let folder = std::path::PathBuf::from(&dir);
        std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        let base_name = std::path::Path::new(&name)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("quanta-file");
        let stem = std::path::Path::new(base_name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("quanta-file");
        let ext = std::path::Path::new(base_name)
            .extension()
            .and_then(|s| s.to_str());
        for i in 0..1000u32 {
            let candidate_name = if i == 0 {
                base_name.to_string()
            } else if let Some(e) = ext {
                format!("{stem} ({i}).{e}")
            } else {
                format!("{stem} ({i})")
            };
            let dest = folder.join(candidate_name);
            match std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&dest)
            {
                Ok(mut f) => {
                    use std::io::Write;
                    f.write_all(&bytes).map_err(|e| e.to_string())?;
                    return Ok(Some(dest.to_string_lossy().to_string()));
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(e.to_string()),
            }
        }
        Err("Could not allocate unique filename in approved folder.".into())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_quanta_secret(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let path = auth_file_path(&app)?;
    tokio::task::spawn_blocking(move || {
        // Unsigned local macOS builds rotate CDHash on rebuild, breaking Keychain ACLs;
        // store auth in an owner-only (0600) app-data file alongside tunnel.json.
        match std::fs::read_to_string(&path) {
            Ok(value) if !value.trim().is_empty() => return Ok(Some(value)),
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
        #[cfg(windows)]
        {
            let entry = keyring::Entry::new("Quanta", "server-auth").map_err(|e| e.to_string())?;
            match entry.get_password() {
                Ok(value) => return Ok(Some(value)),
                Err(keyring::Error::NoEntry) => {}
                Err(error) => return Err(error.to_string()),
            }
        }
        Ok(None)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn set_quanta_secret(app: tauri::AppHandle, value: String) -> Result<(), String> {
    let path = auth_file_path(&app)?;
    tokio::task::spawn_blocking(move || {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::write(&path, &value).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
        }
        #[cfg(windows)]
        {
            let _ = keyring::Entry::new("Quanta", "server-auth")
                .and_then(|entry| entry.set_password(&value));
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn clear_quanta_secret(app: tauri::AppHandle) -> Result<(), String> {
    let path = auth_file_path(&app)?;
    tokio::task::spawn_blocking(move || {
        match std::fs::remove_file(&path) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
        #[cfg(windows)]
        {
            if let Ok(entry) = keyring::Entry::new("Quanta", "server-auth") {
                let _ = entry.delete_credential();
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn quanta_db_path(app: &tauri::AppHandle, account_key: &str) -> Result<std::path::PathBuf, String> {
    if account_key.len() != 64 || !account_key.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid Quanta account key.".into());
    }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join(format!("quanta-{account_key}.sqlite")))
}

#[tauri::command]
async fn load_quanta_db(
    app: tauri::AppHandle,
    account_key: String,
) -> Result<Option<Vec<u8>>, String> {
    let target = quanta_db_path(&app, &account_key)?;
    tokio::task::spawn_blocking(move || match std::fs::read(&target) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            match std::fs::read(target.with_extension("sqlite.bak")) {
                Ok(bytes) => Ok(Some(bytes)),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
                Err(error) => Err(error.to_string()),
            }
        }
        Err(error) => Err(error.to_string()),
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn save_quanta_db(
    app: tauri::AppHandle,
    account_key: String,
    bytes: Vec<u8>,
) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let target = quanta_db_path(&app, &account_key)?;
    let temp = dir.join(format!("quanta-{account_key}.sqlite.tmp"));
    let backup = dir.join(format!("quanta-{account_key}.sqlite.bak"));
    tokio::task::spawn_blocking(move || {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        std::fs::write(&temp, bytes).map_err(|e| e.to_string())?;
        if target.exists() {
            let _ = std::fs::remove_file(&backup);
            std::fs::rename(&target, &backup).map_err(|e| e.to_string())?;
        }
        if let Err(error) = std::fs::rename(&temp, &target) {
            if backup.exists() {
                let _ = std::fs::rename(&backup, &target);
            }
            return Err(error.to_string());
        }
        let _ = std::fs::remove_file(backup);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}
