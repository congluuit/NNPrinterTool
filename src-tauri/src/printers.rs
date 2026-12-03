use nusb::MaybeFuture;
use serde::Serialize;
use std::sync::Mutex;

use crate::diagnostics::PrinterIssue;
use crate::jobs::{JobAction, PrintJob};
use crate::setup::{DriverSupport, PLATFORM, driver_support};

#[cfg(target_os = "macos")]
#[path = "printers/macos.rs"]
mod platform;
#[cfg(target_os = "windows")]
#[path = "printers/windows.rs"]
mod platform;

#[cfg(target_os = "macos")]
pub(crate) use platform::{CupsDestination, cupsFreeDests, cupsLastErrorString};

const USB_PRINT_CLASS: u8 = 0x07;

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
enum PrinterActivity {
    Connected,
    Printing,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPrinter {
    pub(crate) id: String,
    name: String,
    is_default: bool,
    can_rename: bool,
    model: Option<String>,
    color: Option<bool>,
    network: bool,
    activity: Option<PrinterActivity>,
    #[cfg(target_os = "windows")]
    system_virtual: bool,
    issues: Vec<PrinterIssue>,
    #[serde(skip)]
    issues_available: bool,
    #[cfg(target_os = "macos")]
    #[serde(skip)]
    uri: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagementError {
    code: &'static str,
    detail: Option<String>,
}

impl ManagementError {
    pub(crate) fn new(code: &'static str) -> Self {
        Self { code, detail: None }
    }

    pub(crate) fn system(detail: impl ToString) -> Self {
        Self {
            code: "system",
            detail: Some(detail.to_string()),
        }
    }
}

static MANAGE: Mutex<()> = Mutex::new(());

pub fn rename_printer(id: &str, name: &str) -> Result<String, ManagementError> {
    let _guard = MANAGE.lock().map_err(ManagementError::system)?;
    let name = validate_name(name)?;
    let printer = find_installed(id)?;
    if !printer.can_rename {
        return Err(ManagementError::new("unsupported"));
    }
    if printer.name == name {
        return Ok(printer.id);
    }
    platform::rename(&printer, name)
}

pub fn set_default_printer(id: &str) -> Result<(), ManagementError> {
    let _guard = MANAGE.lock().map_err(ManagementError::system)?;
    platform::set_default(&find_installed(id)?)
}

pub fn print_test_page(id: &str) -> Result<(), ManagementError> {
    let _guard = MANAGE.lock().map_err(ManagementError::system)?;
    platform::print_test_page(&find_installed(id)?)
}

pub fn list_jobs(id: &str) -> Result<Vec<PrintJob>, ManagementError> {
    platform::list_jobs(&find_installed(id)?)
}

pub fn manage_job(
    id: &str,
    job_id: u32,
    submitted: &str,
    title: &str,
    action: JobAction,
) -> Result<(), ManagementError> {
    let _guard = MANAGE.lock().map_err(ManagementError::system)?;
    platform::manage_job(&find_installed(id)?, job_id, submitted, title, action)
}

pub(crate) fn find_installed(id: &str) -> Result<InstalledPrinter, ManagementError> {
    platform::installed_printers()
        .map_err(ManagementError::system)?
        .into_iter()
        .find(|printer| printer.id == id)
        .ok_or_else(|| ManagementError::new("notFound"))
}

pub fn observed_issues() -> Result<Vec<crate::notifications::Observation>, String> {
    let printers = platform::installed_printers()?;
    Ok(printers
        .into_iter()
        .map(|printer| crate::notifications::Observation {
            id: printer.id,
            name: printer.name,
            issues: printer.issues_available.then_some(printer.issues),
        })
        .collect())
}

fn validate_name(name: &str) -> Result<&str, ManagementError> {
    let name = name.trim();
    #[cfg(target_os = "windows")]
    let invalid = name.encode_utf16().count() > 259 || name.contains([',', '\\']);
    #[cfg(target_os = "macos")]
    let invalid = name.len() > 127;
    if name.is_empty() || invalid || name.chars().any(char::is_control) {
        return Err(ManagementError::new("invalidName"));
    }
    Ok(name)
}

#[cfg(target_os = "windows")]
pub use platform::run_rename_helper;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UsbPrinter {
    name: Option<String>,
    vendor_id: u16,
    product_id: u16,
    driver_support: Option<DriverSupport>,
}

#[derive(Serialize)]
#[serde(tag = "status", content = "value", rename_all = "camelCase")]
enum ScanResult<T> {
    Ready(T),
    Error(String),
}

impl<T> From<Result<T, String>> for ScanResult<T> {
    fn from(result: Result<T, String>) -> Self {
        match result {
            Ok(value) => Self::Ready(value),
            Err(error) => Self::Error(error),
        }
    }
}

#[derive(Serialize)]
pub struct Snapshot {
    platform: &'static str,
    installed: ScanResult<Vec<InstalledPrinter>>,
    usb: ScanResult<Vec<UsbPrinter>>,
}

pub fn scan() -> Snapshot {
    let usb = usb_printers();
    let installed = platform::installed_printers().map(|mut printers| {
        printers.sort_by_cached_key(|printer| printer.name.to_lowercase());
        printers
    });
    Snapshot {
        platform: PLATFORM,
        installed: installed.into(),
        usb: usb.into(),
    }
}

fn usb_printers() -> Result<Vec<UsbPrinter>, String> {
    let mut printers: Vec<_> = nusb::list_devices()
        .wait()
        .map_err(|error| error.to_string())?
        .filter(is_usb_printer)
        .map(|device| {
            let name = device
                .product_string()
                .map(str::trim)
                .filter(|name| !name.is_empty());
            UsbPrinter {
                name: name.map(str::to_owned),
                vendor_id: device.vendor_id(),
                product_id: device.product_id(),
                driver_support: driver_support(device.vendor_id(), name),
            }
        })
        .collect();

    printers.sort_by_cached_key(|printer| {
        (
            printer.name.as_deref().map(str::to_lowercase),
            printer.vendor_id,
            printer.product_id,
        )
    });
    Ok(printers)
}

fn is_usb_printer(device: &nusb::DeviceInfo) -> bool {
    #[cfg(target_os = "windows")]
    // Windows may omit interface metadata when a driver owns the entire device.
    if device
        .driver()
        .is_some_and(|driver| driver.eq_ignore_ascii_case("usbprint"))
    {
        return true;
    }

    device.class() == USB_PRINT_CLASS
        || device
            .interfaces()
            .any(|interface| interface.class() == USB_PRINT_CLASS)
}
