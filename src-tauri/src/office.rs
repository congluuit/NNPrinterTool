use std::{
    env, fs,
    io::Read,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        Mutex, TryLockError,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

use tauri::{
    AppHandle, Manager,
    ipc::{InvokeBody, Request, Response},
};
use url::Url;

use crate::{printers::ManagementError, quick_print::MAX_BYTES};

const RUNTIME_VERSION: &str = "26.8.3";
const TIME_LIMIT: Duration = Duration::from_secs(75);
const WARMUP_LIMIT: Duration = Duration::from_secs(20);
static CONVERSION: Mutex<()> = Mutex::new(());
static EXTRACTION: Mutex<()> = Mutex::new(());

#[derive(Default)]
pub struct OfficeSession {
    prepared: Mutex<Option<PreparedOffice>>,
    document_requested: AtomicBool,
}

#[derive(Clone, Copy)]
enum ExportMode<'a> {
    Document,
    Warmup(&'a AtomicBool),
}

impl ExportMode<'_> {
    fn check_priority(self) -> Result<(), ManagementError> {
        if let Self::Warmup(document_requested) = self
            && document_requested.load(Ordering::Relaxed)
        {
            return Err(ManagementError::new("officeWarmupCanceled"));
        }
        Ok(())
    }

    fn time_limit(self) -> Duration {
        match self {
            Self::Document => TIME_LIMIT,
            Self::Warmup(_) => WARMUP_LIMIT,
        }
    }
}

struct PreparedOffice {
    converter: PathBuf,
    profile: tempfile::TempDir,
    #[cfg(target_os = "windows")]
    use_extension_cache: bool,
}

fn split_document(payload: &[u8]) -> Result<(&str, &str, &[u8]), ManagementError> {
    let invalid = || ManagementError::new("officeInvalid");
    let end = payload
        .iter()
        .take(5)
        .position(|&byte| byte == 0)
        .ok_or_else(invalid)?;
    let extension = std::str::from_utf8(&payload[..end]).map_err(|_| invalid())?;
    let filter = match extension {
        "doc" | "docx" => "pdf:writer_pdf_Export",
        "xls" | "xlsx" => "pdf:calc_pdf_Export",
        "ppt" | "pptx" => "pdf:impress_pdf_Export",
        _ => return Err(invalid()),
    };
    let document = &payload[end + 1..];
    if document.is_empty() {
        return Err(invalid());
    }
    if document.len() > MAX_BYTES {
        return Err(ManagementError::new("printTooLarge"));
    }
    Ok((extension, filter, document))
}

#[cfg(target_os = "windows")]
const RUNTIME_EXECUTABLE: &str = "LibreOffice/program/soffice.com";
#[cfg(target_os = "macos")]
const RUNTIME_EXECUTABLE: &str = "LibreOffice.app/Contents/MacOS/soffice";

fn runtime_storage(app: &AppHandle) -> Result<PathBuf, ManagementError> {
    app.path()
        .app_local_data_dir()
        .map(|path| path.join("office-runtime"))
        .map_err(|_| ManagementError::new("officeRuntime"))
}

fn runtime_folder() -> String {
    format!("{RUNTIME_VERSION}-{}", env::consts::ARCH)
}

fn bundled_runtime(app: &AppHandle) -> Result<Option<PathBuf>, ManagementError> {
    let error = || ManagementError::new("officeRuntime");
    let archive = app
        .path()
        .resource_dir()
        .map_err(|_| error())?
        .join("office-runtime")
        .join(format!("engine-{RUNTIME_VERSION}.zip"));
    if !archive.is_file() {
        return Ok(None);
    }
    let storage = runtime_storage(app)?;
    let target = storage.join(runtime_folder());
    let executable = target.join(RUNTIME_EXECUTABLE);
    if executable.is_file() {
        return Ok(Some(executable));
    }
    let _extracting = EXTRACTION.lock().map_err(|_| error())?;
    if executable.is_file() {
        return Ok(Some(executable));
    }
    fs::create_dir_all(&storage).map_err(|_| error())?;
    let staging = tempfile::Builder::new()
        .prefix("extract-")
        .tempdir_in(storage)
        .map_err(|_| error())?;
    #[cfg(target_os = "windows")]
    let mut command = {
        use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;
        let windows = env::var_os("SystemRoot").ok_or_else(error)?;
        let mut command = Command::new(PathBuf::from(windows).join("System32/tar.exe"));
        command
            .arg("-xf")
            .arg(&archive)
            .arg("-C")
            .arg(staging.path())
            .creation_flags(CREATE_NO_WINDOW);
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("/usr/bin/ditto");
        command.args(["-x", "-k"]).arg(&archive).arg(staging.path());
        command
    };
    let extracted = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|_| error())?;
    if !extracted.success() || !staging.path().join(RUNTIME_EXECUTABLE).is_file() {
        return Err(error());
    }
    if fs::rename(staging.path(), &target).is_err() && !executable.is_file() {
        return Err(error());
    }
    Ok(Some(executable))
}

fn installed_libreoffice() -> Option<PathBuf> {
    let configured = env::var_os("NNPRINTERTOOL_LIBREOFFICE").map(PathBuf::from);
    #[cfg(target_os = "windows")]
    let candidates = [
        "ProgramW6432",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "LOCALAPPDATA",
    ]
    .into_iter()
    .filter_map(|name| {
        let mut root = PathBuf::from(env::var_os(name)?);
        if name == "LOCALAPPDATA" {
            root.push("Programs");
        }
        Some(root.join("LibreOffice").join("program"))
    })
    .flat_map(|program| [program.join("soffice.com"), program.join("soffice.exe")]);
    #[cfg(target_os = "macos")]
    let candidates = [
        Some(PathBuf::from("/Applications")),
        env::var_os("HOME").map(|home| PathBuf::from(home).join("Applications")),
    ]
    .into_iter()
    .flatten()
    .map(|apps| apps.join("LibreOffice.app/Contents/MacOS/soffice"));
    configured
        .into_iter()
        .chain(candidates)
        .find(|path| path.is_absolute() && path.is_file())
}

fn stop_converter(child: &mut Child) {
    #[cfg(target_os = "windows")]
    if let Some(windows) = env::var_os("SystemRoot") {
        use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;
        let _ = Command::new(PathBuf::from(windows).join("System32/taskkill.exe"))
            .args(["/F", "/T", "/PID", &child.id().to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn wait_for_conversion(
    mut child: Child,
    output: &Path,
    mode: ExportMode<'_>,
) -> Result<(), ManagementError> {
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(_)) => return Err(ManagementError::new("officeConvert")),
            Ok(None) => {}
            Err(error) => {
                stop_converter(&mut child);
                return Err(ManagementError::system(error));
            }
        }
        if let Err(canceled) = mode.check_priority() {
            stop_converter(&mut child);
            return Err(canceled);
        }
        if output
            .metadata()
            .is_ok_and(|file| file.len() > MAX_BYTES as u64)
        {
            stop_converter(&mut child);
            return Err(ManagementError::new("printTooLarge"));
        }
        if start.elapsed() >= mode.time_limit() {
            stop_converter(&mut child);
            return Err(ManagementError::new("officeTimeout"));
        }
        thread::sleep(Duration::from_millis(75));
    }
}

#[cfg(target_os = "windows")]
fn reuse_extension_cache(app: &AppHandle, command: &mut Command) -> Option<fs::File> {
    let cache = runtime_storage(app)
        .ok()?
        .join(runtime_folder())
        .join("extension-cache");
    fs::create_dir_all(&cache).ok()?;
    let lock = fs::File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(cache.join("cache.lock"))
        .ok()?;
    lock.try_lock().ok()?;
    let bundled = Url::from_file_path(cache.join("bundled")).ok()?;
    let shared = Url::from_file_path(cache.join("shared")).ok()?;
    // Keep the conversion profile temporary while reusing the runtime's extension registry.
    command
        .arg(format!("-env:BUNDLED_EXTENSIONS_USER={bundled}"))
        .arg(format!("-env:SHARED_EXTENSIONS_USER={shared}"));
    Some(lock)
}

impl PreparedOffice {
    fn new(app: &AppHandle, mode: ExportMode<'_>) -> Result<Self, ManagementError> {
        mode.check_priority()?;
        let bundled = bundled_runtime(app)?;
        #[cfg(target_os = "windows")]
        let is_bundled = bundled.is_some();
        let converter = bundled
            .or_else(installed_libreoffice)
            .ok_or_else(|| ManagementError::new("officeMissing"))?;
        Ok(Self {
            converter,
            profile: tempfile::Builder::new()
                .prefix("nnprintertool-office-")
                .tempdir()
                .map_err(ManagementError::system)?,
            #[cfg(target_os = "windows")]
            use_extension_cache: is_bundled && matches!(mode, ExportMode::Document),
        })
    }
}

fn export_pdf(
    _app: &AppHandle,
    office: &PreparedOffice,
    extension: &str,
    filter: &str,
    document: &[u8],
    mode: ExportMode<'_>,
) -> Result<Vec<u8>, ManagementError> {
    mode.check_priority()?;
    let workspace = tempfile::tempdir().map_err(ManagementError::system)?;
    let profile = office.profile.path();
    let user = profile.join("user");
    let input = workspace.path().join(format!("input.{extension}"));
    let output = workspace.path().join("input.pdf");
    let profile_url =
        Url::from_directory_path(profile).map_err(|()| ManagementError::new("officeConvert"))?;
    fs::create_dir_all(&user).map_err(ManagementError::system)?;
    fs::write(
        user.join("registrymodifications.xcu"),
        include_bytes!("office-profile.xcu"),
    )
    .map_err(ManagementError::system)?;
    fs::write(&input, document).map_err(ManagementError::system)?;

    let mut command = Command::new(&office.converter);
    command
        .arg(format!("-env:UserInstallation={profile_url}"))
        .args([
            "--headless",
            "--nologo",
            "--nodefault",
            "--norestore",
            "--convert-to",
            filter,
            "--outdir",
        ])
        .arg(workspace.path())
        .arg(&input)
        .current_dir(workspace.path())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    command
        .env("SAL_DISABLE_DEFAULTPRINTER", "1")
        .env("SAL_DISABLE_PRINTERLIST", "1")
        .creation_flags(windows_sys::Win32::System::Threading::CREATE_NO_WINDOW);
    #[cfg(target_os = "windows")]
    let _extension_cache_lock = if office.use_extension_cache {
        reuse_extension_cache(_app, &mut command)
    } else {
        None
    };
    mode.check_priority()?;
    let child = command
        .spawn()
        .map_err(|_| ManagementError::new("officeConvert"))?;
    wait_for_conversion(child, &output, mode)?;

    let mut pdf = Vec::new();
    fs::File::open(output)
        .map_err(|_| ManagementError::new("officeConvert"))?
        .take(MAX_BYTES as u64 + 1)
        .read_to_end(&mut pdf)
        .map_err(ManagementError::system)?;
    if pdf.len() > MAX_BYTES {
        return Err(ManagementError::new("printTooLarge"));
    }
    if !pdf.starts_with(b"%PDF-") {
        return Err(ManagementError::new("officeConvert"));
    }
    Ok(pdf)
}

pub fn warm_up(app: AppHandle) {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<OfficeSession>();
        let mode = ExportMode::Warmup(&state.document_requested);
        if let Ok(office) = PreparedOffice::new(&app, mode)
            && export_pdf(
                &app,
                &office,
                "txt",
                "pdf:writer_pdf_Export",
                b"NNPrinterTool\n",
                mode,
            )
            .is_ok()
            && let Ok(mut prepared) = state.prepared.lock()
            && mode.check_priority().is_ok()
        {
            *prepared = Some(office);
        }
    });
}

pub fn discard_profile(app: &AppHandle) {
    let state = app.state::<OfficeSession>();
    state.document_requested.store(true, Ordering::Relaxed);
    if let Ok(mut prepared) = state.prepared.lock() {
        prepared.take();
    }
}

fn convert(app: &AppHandle, payload: &[u8]) -> Result<Vec<u8>, ManagementError> {
    let (extension, filter, document) = split_document(payload)?;
    let _guard = CONVERSION.try_lock().map_err(|error| match error {
        TryLockError::WouldBlock => ManagementError::new("officeBusy"),
        TryLockError::Poisoned(_) => ManagementError::system("Office converter lock poisoned"),
    })?;
    let state = app.state::<OfficeSession>();
    let prepared = state
        .prepared
        .lock()
        .map_err(ManagementError::system)?
        .take();
    let office = match prepared {
        Some(office) => office,
        None => PreparedOffice::new(app, ExportMode::Document)?,
    };
    let pdf = export_pdf(
        app,
        &office,
        extension,
        filter,
        document,
        ExportMode::Document,
    )?;
    *state.prepared.lock().map_err(ManagementError::system)? = Some(office);
    Ok(pdf)
}

#[tauri::command]
pub async fn convert_office_document(
    app: AppHandle,
    request: Request<'_>,
) -> Result<Response, ManagementError> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(ManagementError::new("officeInvalid"));
    };
    split_document(bytes)?;
    app.state::<OfficeSession>()
        .document_requested
        .store(true, Ordering::Relaxed);
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || convert(&app, &bytes).map(Response::new))
        .await
        .map_err(ManagementError::system)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn office_requests_select_only_known_formats() {
        for (extension, filter) in [
            ("doc", "writer"),
            ("docx", "writer"),
            ("xls", "calc"),
            ("xlsx", "calc"),
            ("ppt", "impress"),
            ("pptx", "impress"),
        ] {
            let data = format!("{extension}\0content");
            let decoded = split_document(data.as_bytes()).unwrap();
            assert_eq!(
                decoded,
                (
                    extension,
                    format!("pdf:{filter}_pdf_Export").as_str(),
                    b"content".as_slice()
                )
            );
        }
        for unsafe_frame in [
            b"doc\0".as_slice(),
            b"pdf\0x",
            b"docm\0x",
            b"../../doc\0x",
            b"xls",
        ] {
            assert!(split_document(unsafe_frame).is_err());
        }
    }
}
