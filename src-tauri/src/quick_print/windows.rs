use std::{
    fs,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::Command,
};

use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

use super::{Capabilities, Job, ManagementError};

fn run(id: &str, staging: Option<&Path>) -> Result<Vec<u8>, ManagementError> {
    let windows = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .ok_or_else(|| ManagementError::system("Windows system directory unavailable"))?;
    let mut command = Command::new(windows.join(r"System32\WindowsPowerShell\v1.0\powershell.exe"));
    command
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            include_str!("windows.ps1"),
        ])
        .env("NNPRINT_QUEUE", id)
        .env_remove("NNPRINT_STAGING")
        .creation_flags(CREATE_NO_WINDOW);
    if let Some(staging) = staging {
        command.env("NNPRINT_STAGING", staging);
    }
    let result = command.output().map_err(ManagementError::system)?;
    if !result.status.success() {
        return Err(ManagementError::system(
            String::from_utf8_lossy(&result.stderr).trim(),
        ));
    }
    Ok(result.stdout)
}

pub(super) fn capabilities(id: &str) -> Result<Capabilities, ManagementError> {
    serde_json::from_slice(&run(id, None)?).map_err(ManagementError::system)
}

pub(super) fn submit(id: &str, job: &Job, mut data: &[u8]) -> Result<(), ManagementError> {
    let staging = tempfile::tempdir().map_err(ManagementError::system)?;
    let meta = serde_json::to_vec(job).map_err(ManagementError::system)?;
    fs::write(staging.path().join("job.json"), meta).map_err(ManagementError::system)?;
    for (index, length) in job.payloads.iter().copied().enumerate() {
        let (page, rest) = data.split_at(length);
        if !page.starts_with(&[0xff, 0xd8]) {
            return Err(ManagementError::new("invalidPrintJob"));
        }
        fs::write(staging.path().join(format!("{index}.jpg")), page)
            .map_err(ManagementError::system)?;
        data = rest;
    }
    run(id, Some(staging.path())).map(|_| ())
}
