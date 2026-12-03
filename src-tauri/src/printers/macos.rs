use std::{
    collections::HashMap,
    ffi::{CStr, CString, c_char, c_int, c_void},
    io::Write,
    process::{Command, Stdio},
    ptr, slice,
};

use core_foundation::{
    base::TCFType,
    string::{CFString, CFStringRef},
};

use super::{InstalledPrinter, ManagementError, PrinterActivity};
use crate::diagnostics::PrinterIssue;

#[path = "macos_jobs.rs"]
mod jobs;
pub use jobs::{list_jobs, manage_job};

#[repr(C)]
pub(crate) struct CupsDestination {
    name: *const c_char,
    instance: *const c_char,
    is_default: c_int,
    num_options: c_int,
    options: *const c_void,
}

impl CupsDestination {
    fn option(&self, name: &CStr) -> Option<&CStr> {
        let value = unsafe { cupsGetOption(name.as_ptr(), self.num_options, self.options) };
        (!value.is_null()).then(|| unsafe { CStr::from_ptr(value) })
    }

    fn is_installed_queue(&self) -> bool {
        const CUPS_PRINTER_DISCOVERED: u32 = 0x1000000;

        if !self.instance.is_null() || self.option(c"printer-is-temporary") == Some(c"true") {
            return false;
        }

        let printer_type = self
            .option(c"printer-type")
            .and_then(|value| value.to_str().ok()?.parse::<u32>().ok());
        !printer_type.is_some_and(|flags| flags & CUPS_PRINTER_DISCOVERED != 0)
    }
}

#[link(name = "cups")]
unsafe extern "C" {
    fn cupsGetDests2(http: *mut c_void, dests: *mut *mut CupsDestination) -> c_int;
    pub(crate) fn cupsFreeDests(count: c_int, dests: *mut CupsDestination);
    fn cupsGetOption(name: *const c_char, count: c_int, options: *const c_void) -> *const c_char;
    fn cupsLastError() -> c_int;
    pub(crate) fn cupsLastErrorString() -> *const c_char;
    fn cupsUser() -> *const c_char;
    fn cupsDoRequest(
        http: *mut c_void,
        request: *mut c_void,
        resource: *const c_char,
    ) -> *mut c_void;
    fn ippNewRequest(operation: c_int) -> *mut c_void;
    fn ippAddString(
        request: *mut c_void,
        group: c_int,
        tag: c_int,
        name: *const c_char,
        language: *const c_char,
        value: *const c_char,
    ) -> *mut c_void;
    fn ippGetStatusCode(response: *mut c_void) -> c_int;
    fn ippDelete(message: *mut c_void);
}

#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn PMPrinterCreateFromPrinterID(id: CFStringRef) -> *mut c_void;
    fn PMPrinterSetDefault(printer: *mut c_void) -> i32;
    fn PMRelease(object: *mut c_void) -> i32;
}

struct Destinations {
    ptr: *mut CupsDestination,
    count: c_int,
}

impl Drop for Destinations {
    fn drop(&mut self) {
        if !self.ptr.is_null() {
            unsafe { cupsFreeDests(self.count, self.ptr) };
        }
    }
}

pub fn installed_printers() -> Result<Vec<InstalledPrinter>, String> {
    const IPP_CLIENT_ERROR: c_int = 0x0400;
    const IPP_NOT_FOUND: c_int = 0x0406;

    let mut ptr = ptr::null_mut();
    let count = unsafe { cupsGetDests2(ptr::null_mut(), &mut ptr) };
    let destinations = Destinations { ptr, count };
    if count <= 0 {
        let status = unsafe { cupsLastError() };
        if count < 0 || (status >= IPP_CLIENT_ERROR && status != IPP_NOT_FOUND) {
            let detail = unsafe { cupsLastErrorString() };
            return Err(if detail.is_null() {
                format!("CUPS status 0x{status:04x}")
            } else {
                unsafe { CStr::from_ptr(detail) }
                    .to_string_lossy()
                    .into_owned()
            });
        }
        return Ok(Vec::new());
    }

    // CUPS owns the array and its strings until Destinations frees them.
    let entries = unsafe { slice::from_raw_parts(destinations.ptr, count as usize) };
    let default_queue = entries
        .iter()
        .find(|entry| entry.is_default != 0)
        .map(|entry| unsafe { CStr::from_ptr(entry.name) });
    let device_uris = if entries
        .iter()
        .any(|entry| entry.is_installed_queue() && entry.option(c"device-uri").is_none())
    {
        list_device_uris()
    } else {
        HashMap::new()
    };

    Ok(entries
        .iter()
        .filter(|entry| entry.is_installed_queue())
        .map(|entry| {
            let queue_name = unsafe { CStr::from_ptr(entry.name) };
            let id = queue_name.to_string_lossy().into_owned();
            let display_name = entry
                .option(c"printer-info")
                .filter(|description| !description.is_empty())
                .unwrap_or(queue_name);
            let uri = entry
                .option(c"printer-uri-supported")
                .and_then(|uri| uri.to_str().ok())
                .map(str::to_owned);
            let device_uri = entry
                .option(c"device-uri")
                .and_then(|value| value.to_str().ok())
                .or_else(|| device_uris.get(&id).map(String::as_str));
            let state = entry.option(c"printer-state");
            InstalledPrinter {
                id,
                name: display_name.to_string_lossy().into_owned(),
                is_default: default_queue == Some(queue_name),
                can_rename: uri.is_some(),
                uri,
                network: device_uri.is_some_and(is_network_device),
                activity: match state {
                    Some(value) if value == c"3" => Some(PrinterActivity::Connected),
                    Some(value) if value == c"4" => Some(PrinterActivity::Printing),
                    _ => None,
                },
                color: entry
                    .option(c"color-supported")
                    .and_then(|value| match value.to_bytes() {
                        b"true" => Some(true),
                        b"false" => Some(false),
                        _ => None,
                    })
                    .or_else(|| {
                        let flags = entry
                            .option(c"printer-type")?
                            .to_str()
                            .ok()?
                            .parse::<u32>()
                            .ok()?;
                        if flags & 0x0008 != 0 {
                            Some(true)
                        } else if flags & 0x0004 != 0 {
                            Some(false)
                        } else {
                            None
                        }
                    }),
                model: entry
                    .option(c"printer-make-and-model")
                    .and_then(|model| model.to_str().ok())
                    .map(str::trim)
                    .filter(|model| !model.is_empty())
                    .map(str::to_owned),
                issues: reported_issues(
                    entry
                        .option(c"printer-state-reasons")
                        .and_then(|reasons| reasons.to_str().ok())
                        .unwrap_or_default(),
                    state == Some(c"5"),
                ),
                issues_available: state.is_some()
                    || entry.option(c"printer-state-reasons").is_some(),
            }
        })
        .collect())
}

fn list_device_uris() -> HashMap<String, String> {
    let Ok(output) = Command::new("/usr/bin/lpstat")
        .arg("-v")
        .env("LC_ALL", "C")
        .output()
    else {
        return HashMap::new();
    };
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| {
            let (queue, uri) = line.strip_prefix("device for ")?.split_once(": ")?;
            Some((queue.to_owned(), uri.to_owned()))
        })
        .collect()
}

fn is_network_device(uri: &str) -> bool {
    let (scheme, location) = uri.split_once(':').unwrap_or_default();
    matches!(
        scheme,
        "dnssd" | "ipp" | "ipps" | "http" | "https" | "lpd" | "socket" | "smb"
    ) || location.starts_with("/net/")
}

fn reported_issues(reasons: &str, stopped: bool) -> Vec<PrinterIssue> {
    use PrinterIssue::*;

    let mut issues = Vec::new();
    let mut unrecognized_error = false;
    for reason in reasons
        .split(|c: char| c == ',' || c.is_ascii_whitespace())
        .filter(|word| !word.is_empty())
    {
        let base = ["-error", "-warning", "-report"]
            .iter()
            .find_map(|suffix| reason.strip_suffix(suffix))
            .unwrap_or(reason);
        let issue = match base {
            "media-jam" => Jam,
            "media-empty"
            | "media-needed"
            | "media-path-cannot-duplex-media"
            | "input-tray-missing" => Paper,
            "door-open" | "cover-open" | "interlock-open" => Cover,
            "toner-empty" | "marker-supply-empty" => Ink,
            "toner-low" | "marker-supply-low" => InkLow,
            "output-area-full" => OutputFull,
            "offline" | "timed-out" | "shutdown" => Offline,
            "paused" => Paused,
            _ => {
                unrecognized_error |= reason.ends_with("-error");
                continue;
            }
        };
        if !issues.contains(&issue) {
            issues.push(issue);
        }
    }
    if issues.contains(&Ink) {
        issues.retain(|issue| *issue != InkLow);
    }
    if issues.iter().all(|issue| *issue == InkLow) && (stopped || unrecognized_error) {
        issues.insert(0, Error);
    }
    issues
}

pub fn set_default(printer: &InstalledPrinter) -> Result<(), ManagementError> {
    let id = CFString::new(&printer.id);
    let printer = unsafe { PMPrinterCreateFromPrinterID(id.as_concrete_TypeRef()) };
    if printer.is_null() {
        return Err(ManagementError::new("notFound"));
    }
    let status = unsafe { PMPrinterSetDefault(printer) };
    unsafe { PMRelease(printer) };
    if status == 0 {
        Ok(())
    } else {
        Err(ManagementError::system(format!("PrintCore error {status}")))
    }
}

pub fn print_test_page(printer: &InstalledPrinter) -> Result<(), ManagementError> {
    let mut child = Command::new("/usr/bin/lp")
        .args([
            "-d",
            &printer.id,
            "-n",
            "1",
            "-t",
            "NNPrinterTool print test",
            "-",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(ManagementError::system)?;
    let written = child
        .stdin
        .take()
        .expect("lp input was piped")
        .write_all(include_bytes!("../../assets/test-page.pdf"));
    let output = child.wait_with_output().map_err(ManagementError::system)?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr);
        return Err(ManagementError::system(if detail.trim().is_empty() {
            output.status.to_string()
        } else {
            detail.trim().to_owned()
        }));
    }
    written.map_err(ManagementError::system)
}

pub fn rename(printer: &InstalledPrinter, name: &str) -> Result<String, ManagementError> {
    const SET_PRINTER_ATTRIBUTES: c_int = 0x0013;
    const OPERATION: c_int = 0x01;
    const PRINTER: c_int = 0x04;
    const TEXT: c_int = 0x41;
    const NAME: c_int = 0x42;
    const URI: c_int = 0x45;

    let uri = printer
        .uri
        .as_deref()
        .ok_or_else(|| ManagementError::new("unsupported"))?;
    let uri = CString::new(uri).map_err(ManagementError::system)?;
    let name = CString::new(name).map_err(ManagementError::system)?;
    let request = unsafe { ippNewRequest(SET_PRINTER_ATTRIBUTES) };
    if request.is_null() {
        return Err(ManagementError::system("Could not allocate an IPP request"));
    }
    let response = unsafe {
        let language = ptr::null();
        let target = ippAddString(
            request,
            OPERATION,
            URI,
            c"printer-uri".as_ptr(),
            language,
            uri.as_ptr(),
        );
        let user = ippAddString(
            request,
            OPERATION,
            NAME,
            c"requesting-user-name".as_ptr(),
            language,
            cupsUser(),
        );
        let description = ippAddString(
            request,
            PRINTER,
            TEXT,
            c"printer-info".as_ptr(),
            language,
            name.as_ptr(),
        );
        if target.is_null() || user.is_null() || description.is_null() {
            ippDelete(request);
            return Err(ManagementError::system(
                "Could not create the printer rename request",
            ));
        }
        // cupsDoRequest takes ownership of the request, including on failure.
        cupsDoRequest(ptr::null_mut(), request, c"/admin/".as_ptr())
    };
    let status = if response.is_null() {
        unsafe { cupsLastError() }
    } else {
        let status = unsafe { ippGetStatusCode(response) };
        unsafe { ippDelete(response) };
        status
    };

    match status {
        0..=0x00ff if !response.is_null() => Ok(printer.id.clone()),
        0x0401..=0x0403 => Err(ManagementError::new("permissionDenied")),
        0x0406 => Err(ManagementError::new("notFound")),
        _ => Err(ManagementError::system(format!(
            "CUPS status 0x{status:04x}"
        ))),
    }
}
