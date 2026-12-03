use std::{
    ffi::{CStr, CString, c_char, c_int, c_void},
    fs,
    process::Command,
    ptr,
};

use super::{Capabilities, Choice, ColorMode, Job, ManagementError, Paper, Sides};
use crate::printers::{CupsDestination, cupsFreeDests, cupsLastErrorString};

#[repr(C)]
struct Media {
    name: [c_char; 128],
    width: c_int,
    height: c_int,
    bottom: c_int,
    left: c_int,
    right: c_int,
    top: c_int,
}

type Handle = *mut c_void;
type Dest = *mut CupsDestination;

#[link(name = "cups")]
unsafe extern "C" {
    fn cupsGetNamedDest(http: Handle, name: *const c_char, instance: *const c_char) -> Dest;
    fn cupsCopyDestInfo(http: Handle, dest: Dest) -> Handle;
    fn cupsFreeDestInfo(info: Handle);
    fn cupsGetDestMediaCount(http: Handle, dest: Dest, info: Handle, flags: u32) -> c_int;
    fn cupsGetDestMediaByIndex(
        http: Handle,
        dest: Dest,
        info: Handle,
        index: c_int,
        flags: u32,
        media: *mut Media,
    ) -> c_int;
    fn cupsGetDestMediaDefault(
        http: Handle,
        dest: Dest,
        info: Handle,
        flags: u32,
        media: *mut Media,
    ) -> c_int;
    fn cupsLocalizeDestMedia(
        http: Handle,
        dest: Dest,
        info: Handle,
        flags: u32,
        media: *mut Media,
    ) -> *const c_char;
    fn cupsFindDestSupported(
        http: Handle,
        dest: Dest,
        info: Handle,
        option: *const c_char,
    ) -> Handle;
    fn cupsLocalizeDestValue(
        http: Handle,
        dest: Dest,
        info: Handle,
        option: *const c_char,
        value: *const c_char,
    ) -> *const c_char;
    fn ippGetCount(attr: Handle) -> c_int;
    fn ippGetRange(attr: Handle, index: c_int, upper: *mut c_int) -> c_int;
    fn ippGetString(attr: Handle, index: c_int, language: *mut *const c_char) -> *const c_char;
    fn ippGetInteger(attr: Handle, index: c_int) -> c_int;
}

struct Destination {
    dest: Dest,
    info: Handle,
}

impl Drop for Destination {
    fn drop(&mut self) {
        if !self.info.is_null() {
            unsafe { cupsFreeDestInfo(self.info) };
        }
        unsafe { cupsFreeDests(1, self.dest) };
    }
}

impl Destination {
    fn open(name: &str) -> Result<Self, ManagementError> {
        let name = CString::new(name).map_err(ManagementError::system)?;
        let dest = unsafe { cupsGetNamedDest(ptr::null_mut(), name.as_ptr(), ptr::null()) };
        if dest.is_null() {
            return Err(ManagementError::new("notFound"));
        }
        let info = unsafe { cupsCopyDestInfo(ptr::null_mut(), dest) };
        let result = Self { dest, info };
        if info.is_null() {
            let detail = owned_string(unsafe { cupsLastErrorString() })
                .unwrap_or_else(|| "CUPS printer capabilities are unavailable".into());
            Err(ManagementError::system(detail))
        } else {
            Ok(result)
        }
    }

    fn attribute(&self, option: &CStr) -> Handle {
        unsafe { cupsFindDestSupported(ptr::null_mut(), self.dest, self.info, option.as_ptr()) }
    }

    fn choices(&self, option: &CStr, numeric: bool) -> Vec<Choice> {
        let attr = self.attribute(option);
        if attr.is_null() {
            return Vec::new();
        }
        (0..unsafe { ippGetCount(attr) })
            .filter_map(|index| {
                let id = if numeric {
                    unsafe { ippGetInteger(attr, index) }.to_string()
                } else {
                    owned_string(unsafe { ippGetString(attr, index, ptr::null_mut()) })?
                };
                let value = CString::new(id.as_str()).ok()?;
                let localized = unsafe {
                    cupsLocalizeDestValue(
                        ptr::null_mut(),
                        self.dest,
                        self.info,
                        option.as_ptr(),
                        value.as_ptr(),
                    )
                };
                Some(Choice {
                    label: owned_string(localized).unwrap_or_else(|| id.clone()),
                    id,
                })
            })
            .collect()
    }

    fn paper(&self, index: Option<c_int>) -> Option<Paper> {
        let http = ptr::null_mut();
        let mut media: Media = unsafe { std::mem::zeroed() };
        let found = unsafe {
            match index {
                Some(index) => {
                    cupsGetDestMediaByIndex(http, self.dest, self.info, index, 0, &mut media)
                }
                None => cupsGetDestMediaDefault(http, self.dest, self.info, 0, &mut media),
            }
        };
        if found == 0 || media.width <= 0 || media.height <= 0 {
            return None;
        }
        let id = owned_string(media.name.as_ptr())?;
        let label = owned_string(unsafe {
            cupsLocalizeDestMedia(http, self.dest, self.info, 0, &mut media)
        })
        .unwrap_or_else(|| id.clone());
        Some(Paper {
            id,
            label,
            width_mm: f64::from(media.width) / 100.0,
            height_mm: f64::from(media.height) / 100.0,
            margins_mm: Some(
                [media.top, media.right, media.bottom, media.left]
                    .map(|margin| f64::from(margin) / 100.0),
            ),
        })
    }
}

fn owned_string(value: *const c_char) -> Option<String> {
    (!value.is_null()).then(|| {
        unsafe { CStr::from_ptr(value) }
            .to_string_lossy()
            .into_owned()
    })
}

pub(super) fn capabilities(id: &str) -> Result<Capabilities, ManagementError> {
    let dest = Destination::open(id)?;
    let modes = dest.choices(c"print-color-mode", false);
    let sides = dest.choices(c"sides", false);
    let count = unsafe { cupsGetDestMediaCount(ptr::null_mut(), dest.dest, dest.info, 0) };
    let copies = dest.attribute(c"copies");
    let mut max = 1;
    if !copies.is_null() {
        unsafe { ippGetRange(copies, 0, &mut max) };
    }
    Ok(Capabilities {
        color: if modes.iter().any(|mode| mode.id == "color") {
            Some(true)
        } else {
            modes
                .iter()
                .any(|mode| mode.id == "monochrome")
                .then_some(false)
        },
        duplex: sides
            .iter()
            .filter_map(|side| match side.id.as_str() {
                "two-sided-long-edge" => Some(Sides::LongEdge),
                "two-sided-short-edge" => Some(Sides::ShortEdge),
                _ => None,
            })
            .collect(),
        papers: (0..count).filter_map(|i| dest.paper(Some(i))).collect(),
        default_paper: dest.paper(None).map(|paper| paper.id),
        trays: dest.choices(c"media-source", false),
        qualities: dest.choices(c"print-quality", true),
        media_types: dest.choices(c"media-type", false),
        max_copies: max.clamp(1, 999) as u16,
    })
}

pub(super) fn submit(id: &str, job: &Job, data: &[u8]) -> Result<(), ManagementError> {
    if job.payloads.len() != 1 || !data.starts_with(b"%PDF-") {
        return Err(ManagementError::new("invalidPrintJob"));
    }
    let caps = capabilities(id)?;
    if job.copies > caps.max_copies
        || (!job.paper.is_empty() && !caps.papers.iter().any(|paper| paper.id == job.paper))
        || (!matches!(job.sides, Sides::Default | Sides::Simplex)
            && !caps.duplex.contains(&job.sides))
        || (job.color == ColorMode::Color && caps.color == Some(false))
        || (!job.tray.is_empty() && !caps.trays.iter().any(|tray| tray.id == job.tray))
        || (!job.media_type.is_empty()
            && !caps
                .media_types
                .iter()
                .any(|media| media.id == job.media_type))
        || (!job.quality.is_empty()
            && !caps
                .qualities
                .iter()
                .any(|quality| quality.id == job.quality))
    {
        return Err(ManagementError::new("unsupportedPrintOption"));
    }
    let staging = tempfile::tempdir().map_err(ManagementError::system)?;
    let file = staging.path().join("job.pdf");
    fs::write(&file, data).map_err(ManagementError::system)?;
    let mut command = Command::new("/usr/bin/lp");
    command.args([
        "-d",
        id,
        "-n",
        &job.copies.to_string(),
        "-t",
        &job.title,
        "-o",
        "print-scaling=none",
        "-o",
        "number-up=1",
        "-o",
        "outputorder=normal",
    ]);
    if !job.paper.is_empty() {
        command.args(["-o", &format!("media={}", job.paper)]);
    }
    match job.sides {
        Sides::Default => {}
        Sides::Simplex => {
            command.args(["-o", "sides=one-sided"]);
        }
        Sides::LongEdge => {
            command.args(["-o", "sides=two-sided-long-edge"]);
        }
        Sides::ShortEdge => {
            command.args(["-o", "sides=two-sided-short-edge"]);
        }
    }
    match job.color {
        ColorMode::Default => {}
        ColorMode::Mono => {
            command.args(["-o", "print-color-mode=monochrome"]);
        }
        ColorMode::Color => {
            command.args(["-o", "print-color-mode=color"]);
        }
    }
    for (option, value) in [
        ("media-source", &job.tray),
        ("print-quality", &job.quality),
        ("media-type", &job.media_type),
    ] {
        if !value.is_empty() {
            command.args(["-o", &format!("{option}={value}")]);
        }
    }
    if job.copies > 1 {
        command.args([
            "-o",
            if job.collate {
                "Collate=True"
            } else {
                "Collate=False"
            },
        ]);
    }
    let output = command
        .arg(file)
        .output()
        .map_err(ManagementError::system)?;
    if output.status.success() {
        Ok(())
    } else {
        Err(ManagementError::system(
            String::from_utf8_lossy(&output.stderr).trim(),
        ))
    }
}
