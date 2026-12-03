use std::{
    collections::HashSet,
    ffi::OsStr,
    fmt::Write,
    mem::MaybeUninit,
    os::windows::{ffi::OsStrExt, process::CommandExt},
    path::PathBuf,
    process::{Command, Output},
    ptr,
};

use windows_sys::Win32::{
    Foundation::{
        CloseHandle, ERROR_ACCESS_DENIED, ERROR_CANCELLED, ERROR_INSUFFICIENT_BUFFER,
        ERROR_INVALID_DATA, ERROR_INVALID_PRINTER_NAME, ERROR_PRINTER_ALREADY_EXISTS, GetLastError,
        WAIT_OBJECT_0,
    },
    Graphics::Printing::{
        ClosePrinter, EnumPortsW, GetPrinterW, OpenPrinterW, PORT_INFO_2W, PORT_TYPE_NET_ATTACHED,
        PRINTER_ACCESS_ADMINISTER, PRINTER_ATTRIBUTE_WORK_OFFLINE, PRINTER_DEFAULTSW,
        PRINTER_HANDLE, PRINTER_INFO_2W, PRINTER_STATUS_PRINTING, SetPrinterW,
    },
    Storage::Xps::{DC_COLORDEVICE, DeviceCapabilitiesW},
    System::{
        Com::{COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoInitializeEx, CoUninitialize},
        Threading::{CREATE_NO_WINDOW, GetExitCodeProcess, INFINITE, WaitForSingleObject},
    },
    UI::{
        Shell::{SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, ShellExecuteExW},
        WindowsAndMessaging::SW_HIDE,
    },
};
use winsafe::{EnumPrinters2, EnumPrinters4, GetDefaultPrinter, SetDefaultPrinter, WString, co};

use super::{InstalledPrinter, ManagementError, PrinterActivity, validate_name};
use crate::diagnostics::PrinterIssue;

#[path = "windows_jobs.rs"]
mod jobs;
pub use jobs::{list_jobs, manage_job};

const RENAME_ARGUMENT: &str = "--rename-printer";
const PRINT_TEST_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
try {
    $printer = Get-CimInstance -ClassName Win32_Printer |
        Where-Object { $_.Name -ieq $env:NNPRINTERTOOL_TEST_QUEUE } |
        Select-Object -First 1
    if ($null -eq $printer) {
        [Console]::WriteLine('missing')
    } else {
        $result = Invoke-CimMethod -InputObject $printer -MethodName PrintTestPage
        [Console]::WriteLine([string]$result.ReturnValue)
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
"#;

pub fn installed_printers() -> Result<Vec<InstalledPrinter>, String> {
    let printers = EnumPrinters4(co::PRINTER_ENUM::LOCAL | co::PRINTER_ENUM::CONNECTIONS)
        .map_err(|error| error.to_string())?;
    let default = GetDefaultPrinter().ok();
    let local = EnumPrinters2(co::PRINTER_ENUM::LOCAL).unwrap_or_default();
    let network_ports = network_ports();
    let status: std::collections::HashMap<_, _> = local
        .iter()
        .filter_map(|printer| {
            let name = printer.pPrinterName()?;
            let driver = printer.pDriverName();
            let system_virtual = driver.as_deref().is_some_and(is_system_virtual);
            let model = driver.filter(|driver| {
                let driver = driver.to_ascii_lowercase();
                !driver.contains("class driver")
                    && !driver.starts_with("microsoft")
                    && !driver.starts_with("generic")
            });
            let flags = printer.Status.raw();
            let work_offline = printer.Attributes.raw() & PRINTER_ATTRIBUTE_WORK_OFFLINE != 0;
            let port = printer.pPortName();
            let network = port.as_deref().is_some_and(|ports| {
                ports.split(',').any(|port| {
                    let port = port.trim().to_ascii_lowercase();
                    network_ports.contains(&port) || is_network_port(&port, "", 0)
                })
            });
            let color = if !work_offline {
                port.as_deref().and_then(|port| queue_color(&name, port))
            } else {
                None
            };
            let activity = if flags & PRINTER_STATUS_PRINTING != 0 {
                PrinterActivity::Printing
            } else {
                PrinterActivity::Connected
            };
            Some((
                name,
                (
                    model,
                    reported_issues(flags, work_offline),
                    color,
                    system_virtual,
                    network,
                    Some(activity),
                ),
            ))
        })
        .collect();

    Ok(printers
        .iter()
        .filter_map(|printer| {
            let name = printer.pPrinterName()?;
            let available = status.get(&name);
            let (model, issues, color, virtual_driver, network_port, activity) =
                available.cloned().unwrap_or_default();
            let shared = printer.Attributes.raw() & co::PRINTER_ATTRIBUTE_4::NETWORK.raw() != 0;
            Some(InstalledPrinter {
                system_virtual: virtual_driver || is_system_virtual(&name),
                id: name.clone(),
                is_default: default.as_ref() == Some(&name),
                name,
                can_rename: !shared,
                model,
                color,
                network: shared || network_port,
                activity,
                issues,
                issues_available: available.is_some(),
            })
        })
        .collect())
}

fn network_ports() -> HashSet<String> {
    let mut needed = 0;
    let mut returned = 0;
    unsafe {
        EnumPortsW(
            ptr::null(),
            2,
            ptr::null_mut(),
            0,
            &mut needed,
            &mut returned,
        )
    };
    if needed == 0 {
        return HashSet::new();
    }
    let mut storage = vec![
        MaybeUninit::<PORT_INFO_2W>::uninit();
        (needed as usize).div_ceil(size_of::<PORT_INFO_2W>())
    ];
    if unsafe {
        EnumPortsW(
            ptr::null(),
            2,
            storage.as_mut_ptr().cast(),
            needed,
            &mut needed,
            &mut returned,
        )
    } == 0
        || returned as usize > storage.len()
    {
        return HashSet::new();
    }

    // Winspool initializes the returned entries and keeps their strings in the same buffer.
    storage[..returned as usize]
        .iter()
        .filter_map(|port| {
            let port = unsafe { port.assume_init_ref() };
            if port.pPortName.is_null() {
                return None;
            }
            let name = unsafe { WString::from_wchars_nullt(port.pPortName) }
                .to_string()
                .to_ascii_lowercase();
            let monitor = if port.pMonitorName.is_null() {
                String::new()
            } else {
                unsafe { WString::from_wchars_nullt(port.pMonitorName) }.to_string()
            };
            is_network_port(&name, &monitor, port.fPortType).then_some(name)
        })
        .collect()
}

fn is_network_port(name: &str, monitor: &str, flags: u32) -> bool {
    let monitor = monitor.to_ascii_lowercase();
    flags & PORT_TYPE_NET_ATTACHED != 0
        || ["tcp/ip", "wsd", "epsonnet", "network", "internet port"]
            .iter()
            .any(|kind| monitor.contains(kind))
        || ["wsd-", "ip_", "ipp", "http://", "https://", "\\\\"]
            .iter()
            .any(|prefix| name.starts_with(prefix))
        || name.parse::<std::net::IpAddr>().is_ok()
}

fn is_system_virtual(name: &str) -> bool {
    matches!(
        name.trim().to_ascii_lowercase().as_str(),
        "fax"
            | "microsoft fax"
            | "microsoft shared fax driver"
            | "microsoft print to pdf"
            | "microsoft xps document writer"
            | "microsoft xps document writer v4"
            | "onenote"
            | "send to onenote"
            | "send to microsoft onenote driver"
            | "onenote for windows 10"
            | "onenote for windows 11"
            | "onenote (desktop)"
    )
}

fn queue_color(name: &str, port: &str) -> Option<bool> {
    let name: Vec<u16> = name.encode_utf16().chain([0]).collect();
    let port: Vec<u16> = port.encode_utf16().chain([0]).collect();
    match unsafe {
        DeviceCapabilitiesW(
            name.as_ptr(),
            port.as_ptr(),
            DC_COLORDEVICE,
            ptr::null_mut(),
            ptr::null(),
        )
    } {
        0 => Some(false),
        1 => Some(true),
        _ => None,
    }
}

fn reported_issues(flags: u32, work_offline: bool) -> Vec<PrinterIssue> {
    use PrinterIssue::*;
    use windows_sys::Win32::Graphics::Printing::*;

    let specific = [
        (PRINTER_STATUS_PAPER_JAM, Jam),
        (
            PRINTER_STATUS_PAPER_OUT | PRINTER_STATUS_PAPER_PROBLEM | PRINTER_STATUS_MANUAL_FEED,
            Paper,
        ),
        (PRINTER_STATUS_DOOR_OPEN, Cover),
        (PRINTER_STATUS_NO_TONER, Ink),
        (PRINTER_STATUS_OUTPUT_BIN_FULL, OutputFull),
        (
            PRINTER_STATUS_OFFLINE | PRINTER_STATUS_NOT_AVAILABLE,
            Offline,
        ),
        (PRINTER_STATUS_PAUSED, Paused),
    ];
    let mut issues: Vec<_> = specific
        .into_iter()
        .filter(|(mask, issue)| flags & mask != 0 || (*issue == Offline && work_offline))
        .map(|(_, issue)| issue)
        .collect();
    if issues.is_empty()
        && flags
            & (PRINTER_STATUS_ERROR
                | PRINTER_STATUS_USER_INTERVENTION
                | PRINTER_STATUS_OUT_OF_MEMORY
                | PRINTER_STATUS_PAGE_PUNT)
            != 0
    {
        issues.push(Error);
    }
    if flags & PRINTER_STATUS_TONER_LOW != 0 && !issues.contains(&Ink) {
        issues.push(InkLow);
    }
    issues
}

pub fn set_default(printer: &InstalledPrinter) -> Result<(), ManagementError> {
    SetDefaultPrinter(Some(&printer.id)).map_err(|error| windows_error(error.raw()))
}

pub fn print_test_page(printer: &InstalledPrinter) -> Result<(), ManagementError> {
    let windows = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .ok_or_else(|| ManagementError::system("Windows system directory unavailable"))?;
    let output = Command::new(windows.join(r"System32\WindowsPowerShell\v1.0\powershell.exe"))
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            PRINT_TEST_SCRIPT,
        ])
        .env("NNPRINTERTOOL_TEST_QUEUE", &printer.id)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(ManagementError::system)?;
    test_page_result(output)
}

fn test_page_result(output: Output) -> Result<(), ManagementError> {
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr);
        return Err(ManagementError::system(if detail.trim().is_empty() {
            output.status.to_string()
        } else {
            detail.trim().to_owned()
        }));
    }
    match String::from_utf8_lossy(&output.stdout).trim() {
        "0" => Ok(()),
        "missing" => Err(ManagementError::new("notFound")),
        "5" => Err(ManagementError::new("permissionDenied")),
        code => Err(ManagementError::system(format!("PrintTestPage: {code}"))),
    }
}

pub fn rename(printer: &InstalledPrinter, name: &str) -> Result<String, ManagementError> {
    match rename_local_queue(&printer.id, name) {
        Err(ERROR_ACCESS_DENIED) => elevate_rename(&printer.id, name)?,
        Err(error) => return Err(windows_error(error)),
        Ok(()) => {}
    }
    Ok(name.to_owned())
}

struct PrinterHandle(PRINTER_HANDLE);

impl Drop for PrinterHandle {
    fn drop(&mut self) {
        unsafe { ClosePrinter(self.0) };
    }
}

fn rename_local_queue(id: &str, name: &str) -> Result<(), u32> {
    let handle = open_printer(id, PRINTER_ACCESS_ADMINISTER)?;
    let mut new_name = wide(name);
    let mut needed = 0;
    if unsafe { GetPrinterW(handle.0, 2, ptr::null_mut(), 0, &mut needed) } == 0 {
        let error = unsafe { GetLastError() };
        if error != ERROR_INSUFFICIENT_BUFFER {
            return Err(error);
        }
    }
    if (needed as usize) < size_of::<PRINTER_INFO_2W>() {
        return Err(ERROR_INVALID_DATA);
    }
    let storage_len = (needed as usize).div_ceil(size_of::<PRINTER_INFO_2W>());
    let mut storage = vec![MaybeUninit::<PRINTER_INFO_2W>::uninit(); storage_len];
    let raw = storage.as_mut_ptr().cast::<u8>();
    if unsafe { GetPrinterW(handle.0, 2, raw, needed, &mut needed) } == 0 {
        return Err(unsafe { GetLastError() });
    }

    // Winspool returns a structure whose strings borrow the backing buffer.
    let info = unsafe { &mut *raw.cast::<PRINTER_INFO_2W>() };
    info.pPrinterName = new_name.as_mut_ptr();
    info.pSecurityDescriptor = ptr::null_mut();
    if unsafe { SetPrinterW(handle.0, 2, raw, 0) } == 0 {
        return Err(unsafe { GetLastError() });
    }
    Ok(())
}

fn open_printer(id: &str, access: u32) -> Result<PrinterHandle, u32> {
    let name = wide(id);
    let defaults = PRINTER_DEFAULTSW {
        DesiredAccess: access,
        ..Default::default()
    };
    let mut handle = PRINTER_HANDLE::default();
    if unsafe { OpenPrinterW(name.as_ptr(), &mut handle, &defaults) } == 0 {
        return Err(unsafe { GetLastError() });
    }
    Ok(PrinterHandle(handle))
}

fn elevate_rename(id: &str, name: &str) -> Result<(), ManagementError> {
    let executable = std::env::current_exe().map_err(ManagementError::system)?;
    let executable: Vec<u16> = executable
        .as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect();
    let parameters = wide(&format!(
        "{RENAME_ARGUMENT} {} {}",
        encode(id),
        encode(name)
    ));
    let verb = wide("runas");
    let mut launch = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC,
        lpVerb: verb.as_ptr(),
        lpFile: executable.as_ptr(),
        lpParameters: parameters.as_ptr(),
        nShow: SW_HIDE,
        ..Default::default()
    };
    let launch_result = unsafe {
        let com = CoInitializeEx(
            ptr::null(),
            (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
        );
        let result = if ShellExecuteExW(&mut launch) == 0 {
            Err(GetLastError())
        } else {
            Ok(())
        };
        if com >= 0 {
            CoUninitialize();
        }
        result
    };
    launch_result.map_err(windows_error)?;
    if launch.hProcess.is_null() {
        return Err(ManagementError::system(
            "No printer management process returned",
        ));
    }
    let mut code = 0;
    let result = if unsafe { WaitForSingleObject(launch.hProcess, INFINITE) } != WAIT_OBJECT_0
        || unsafe { GetExitCodeProcess(launch.hProcess, &mut code) } == 0
    {
        Err(windows_error(unsafe { GetLastError() }))
    } else if code == 0 {
        Ok(())
    } else {
        Err(windows_error(code))
    };
    unsafe { CloseHandle(launch.hProcess) };
    result
}

pub fn run_rename_helper() -> Option<i32> {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(OsStr::new(RENAME_ARGUMENT)) {
        return None;
    }
    let id = args.next().and_then(|value| decode(value.to_str()?));
    let name = args.next().and_then(|value| decode(value.to_str()?));
    let (Some(id), Some(name), None) = (id, name, args.next()) else {
        return Some(ERROR_INVALID_PRINTER_NAME as i32);
    };
    let Ok(name) = validate_name(&name) else {
        return Some(ERROR_INVALID_PRINTER_NAME as i32);
    };
    if id.is_empty() || id.contains([',', '\\']) || id.chars().any(char::is_control) {
        return Some(ERROR_INVALID_PRINTER_NAME as i32);
    }
    Some(rename_local_queue(&id, name).err().unwrap_or(0) as i32)
}

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(Some(0)).collect()
}

fn encode(value: &str) -> String {
    value.bytes().fold(
        String::with_capacity(value.len() * 2),
        |mut output, byte| {
            write!(output, "{byte:02x}").expect("writing to String cannot fail");
            output
        },
    )
}

fn decode(value: &str) -> Option<String> {
    if !value.len().is_multiple_of(2) || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    let bytes = (0..value.len())
        .step_by(2)
        .map(|index| u8::from_str_radix(&value[index..index + 2], 16))
        .collect::<Result<Vec<_>, _>>()
        .ok()?;
    String::from_utf8(bytes).ok()
}

fn windows_error(code: u32) -> ManagementError {
    match code {
        ERROR_ACCESS_DENIED => ManagementError::new("permissionDenied"),
        ERROR_CANCELLED => ManagementError::new("cancelled"),
        ERROR_INVALID_PRINTER_NAME => ManagementError::new("notFound"),
        ERROR_PRINTER_ALREADY_EXISTS => ManagementError::new("duplicate"),
        _ => ManagementError::system(std::io::Error::from_raw_os_error(code as i32)),
    }
}

#[cfg(test)]
mod tests {
    use super::{
        decode, encode, is_network_port, reported_issues, test_page_result, validate_name,
    };
    use crate::diagnostics::PrinterIssue;
    use std::{
        os::windows::process::ExitStatusExt,
        process::{ExitStatus, Output},
    };
    use windows_sys::Win32::Graphics::Printing::{
        PRINTER_STATUS_ERROR, PRINTER_STATUS_PAPER_JAM, PRINTER_STATUS_TONER_LOW,
    };

    #[test]
    fn elevated_arguments_preserve_unicode_and_cannot_split_into_flags() {
        let name = "Máy in \"phòng khách\" & co";
        let encoded = encode(name);
        assert!(encoded.bytes().all(|byte| byte.is_ascii_hexdigit()));
        assert_eq!(decode(&encoded).as_deref(), Some(name));
        assert!(decode("ff").is_none());
        assert!(decode("123").is_none());
        assert!(decode("de ad").is_none());
    }

    #[test]
    fn windows_rename_rejects_delimiters_and_control_characters() {
        for name in [" ", "Phòng,in", "a\\b", "a\nb", "a\0b"] {
            assert!(validate_name(name).is_err(), "{name:?}");
        }
        assert_eq!(validate_name(" Máy in tầng 2 ").unwrap(), "Máy in tầng 2");
    }

    #[test]
    fn spooler_flags_preserve_specific_issues_and_offline_state() {
        let flags = PRINTER_STATUS_PAPER_JAM | PRINTER_STATUS_TONER_LOW | PRINTER_STATUS_ERROR;
        assert_eq!(
            reported_issues(flags, true),
            [
                PrinterIssue::Jam,
                PrinterIssue::Offline,
                PrinterIssue::InkLow
            ]
        );
        assert_eq!(
            reported_issues(PRINTER_STATUS_ERROR, false),
            [PrinterIssue::Error]
        );
        assert!(reported_issues(0, false).is_empty());
    }

    #[test]
    fn network_ports_include_vendor_monitors_and_shared_paths() {
        assert!(is_network_port(
            "ep1615a1:l3250 series",
            "EpsonNet Print Port",
            0
        ));
        assert!(is_network_port("wsd-printer", "", 0));
        assert!(is_network_port(r"\\server\printer", "Local Port", 0));
        assert!(!is_network_port("usb012", "Dynamic Print Monitor", 0));
    }

    #[test]
    fn wmi_test_page_requires_an_explicit_success_code() {
        let result = |code, stdout: &str| {
            test_page_result(Output {
                status: ExitStatus::from_raw(code),
                stdout: stdout.as_bytes().to_vec(),
                stderr: Vec::new(),
            })
        };
        assert!(result(0, "0\r\n").is_ok());
        assert_eq!(result(0, "5").unwrap_err().code, "permissionDenied");
        assert_eq!(result(0, "missing").unwrap_err().code, "notFound");
        assert!(result(0, "").is_err());
        assert!(result(1, "0").is_err());
    }
}
