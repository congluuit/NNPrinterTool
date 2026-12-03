mod diagnostics;
mod jobs;
mod network;
mod notifications;
mod office;
mod printers;
mod quick_print;
mod setup;
mod updates;

#[tauri::command]
async fn scan_printers() -> Result<printers::Snapshot, String> {
    tauri::async_runtime::spawn_blocking(printers::scan)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn rename_printer(id: String, name: String) -> Result<String, printers::ManagementError> {
    tauri::async_runtime::spawn_blocking(move || printers::rename_printer(&id, &name))
        .await
        .map_err(printers::ManagementError::system)?
}

#[tauri::command]
async fn set_default_printer(id: String) -> Result<(), printers::ManagementError> {
    tauri::async_runtime::spawn_blocking(move || printers::set_default_printer(&id))
        .await
        .map_err(printers::ManagementError::system)?
}

#[tauri::command]
async fn print_test_page(id: String) -> Result<(), printers::ManagementError> {
    tauri::async_runtime::spawn_blocking(move || printers::print_test_page(&id))
        .await
        .map_err(printers::ManagementError::system)?
}

#[cfg(target_os = "windows")]
pub use printers::run_rename_helper;

pub fn run() {
    let context = tauri::generate_context!();
    let builder = tauri::Builder::default();
    let builder = if context.config().plugins.0.contains_key("updater") {
        builder.plugin(tauri_plugin_updater::Builder::new().build())
    } else {
        builder
    };
    builder
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            notifications::start(app.handle().clone())?;
            office::warm_up(app.handle().clone());
            Ok(())
        })
        .manage(updates::PendingUpdate::default())
        .manage(office::OfficeSession::default())
        .invoke_handler(tauri::generate_handler![
            scan_printers,
            rename_printer,
            set_default_printer,
            print_test_page,
            quick_print::quick_print_capabilities,
            quick_print::submit_quick_print,
            office::convert_office_document,
            jobs::list_print_jobs,
            jobs::manage_print_job,
            notifications::configure_printer_alerts,
            diagnostics::search_printer_help,
            diagnostics::copy_text,
            network::discover_network_printers,
            updates::check_for_update,
            updates::updater_enabled,
            updates::install_update,
            setup::open_printer_settings,
            setup::open_driver_support,
        ])
        .build(context)
        .expect("failed to start NNPrinterTool")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                office::discard_profile(app);
            }
        });
}
