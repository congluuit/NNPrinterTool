#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "windows")]
    if let Some(code) = nnprintertool_lib::run_rename_helper() {
        std::process::exit(code);
    }
    nnprintertool_lib::run()
}
