use std::sync::Mutex;

use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
pub struct PendingUpdate(Mutex<Option<Update>>);

#[tauri::command]
pub fn updater_enabled(app: AppHandle) -> bool {
    app.config().plugins.0.contains_key("updater")
}

#[tauri::command]
pub async fn check_for_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<Option<String>, String> {
    if !app.config().plugins.0.contains_key("updater") {
        return Ok(None);
    }

    let update = app
        .updater_builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|error| error.to_string())?
        .check()
        .await
        .map_err(|error| error.to_string())?;
    let version = update.as_ref().map(|update| update.version.clone());
    *pending.0.lock().map_err(|error| error.to_string())? = update;
    Ok(version)
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<(), String> {
    let update = pending
        .0
        .lock()
        .map_err(|error| error.to_string())?
        .take()
        .ok_or_else(|| "No update is available to install".to_string())?;

    if let Err(error) = update.download_and_install(|_, _| {}, || {}).await {
        let mut saved = pending.0.lock().map_err(|error| error.to_string())?;
        if saved.is_none() {
            *saved = Some(update);
        }
        return Err(error.to_string());
    }
    app.restart();
}
