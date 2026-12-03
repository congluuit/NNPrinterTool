use std::{
    ffi::{CStr, CString, c_char, c_int, c_long, c_void},
    process::Command,
    ptr, slice,
};

use super::{InstalledPrinter, ManagementError, cupsLastError};
use crate::jobs::{JobAction, JobStatus, PrintJob, verify_job};

#[repr(C)]
struct CupsJob {
    id: c_int,
    dest: *const c_char,
    title: *const c_char,
    user: *const c_char,
    format: *const c_char,
    state: c_int,
    size: c_int,
    priority: c_int,
    completed_time: c_long,
    creation_time: c_long,
    processing_time: c_long,
}

#[link(name = "cups")]
unsafe extern "C" {
    fn cupsGetJobs2(
        http: *mut c_void,
        jobs: *mut *mut CupsJob,
        name: *const c_char,
        my_jobs: c_int,
        which_jobs: c_int,
    ) -> c_int;
    fn cupsFreeJobs(count: c_int, jobs: *mut CupsJob);
    fn cupsCancelJob2(http: *mut c_void, name: *const c_char, id: c_int, purge: c_int) -> c_int;
}

pub fn list_jobs(printer: &InstalledPrinter) -> Result<Vec<PrintJob>, ManagementError> {
    const ACTIVE: c_int = 0;
    let name = CString::new(printer.id.as_str()).map_err(ManagementError::system)?;
    let mut records = ptr::null_mut();
    let count = unsafe { cupsGetJobs2(ptr::null_mut(), &mut records, name.as_ptr(), 1, ACTIVE) };
    if count <= 0 {
        let status = unsafe { cupsLastError() };
        return if count < 0 || status >= 0x0400 {
            Err(cups_error(status))
        } else {
            Ok(Vec::new())
        };
    }

    // CUPS owns the job records and strings until cupsFreeJobs.
    let jobs = unsafe { slice::from_raw_parts(records, count as usize) }
        .iter()
        .filter_map(|job| {
            let status = match job.state {
                3 => JobStatus::Waiting,
                4 => JobStatus::Held,
                5 => JobStatus::Printing,
                6 => JobStatus::Error,
                _ => return None,
            };
            let title = if job.title.is_null() {
                String::new()
            } else {
                unsafe { CStr::from_ptr(job.title) }
                    .to_string_lossy()
                    .into_owned()
            };
            Some(PrintJob {
                id: u32::try_from(job.id).ok()?,
                submitted: job.creation_time.to_string(),
                title,
                status,
            })
        })
        .collect();
    unsafe { cupsFreeJobs(count, records) };
    Ok(jobs)
}

pub fn manage_job(
    printer: &InstalledPrinter,
    id: u32,
    submitted: &str,
    title: &str,
    action: JobAction,
) -> Result<(), ManagementError> {
    verify_job(&list_jobs(printer)?, id, submitted, title, action)?;
    match action {
        JobAction::Cancel => {
            let name = CString::new(printer.id.as_str()).map_err(ManagementError::system)?;
            let id = c_int::try_from(id).map_err(ManagementError::system)?;
            let status = unsafe { cupsCancelJob2(ptr::null_mut(), name.as_ptr(), id, 0) };
            if (0..=0x00ff).contains(&status) {
                Ok(())
            } else {
                Err(cups_error(status))
            }
        }
        JobAction::Resume => {
            let output = Command::new("/usr/bin/lp")
                .args(["-i", &format!("{}-{id}", printer.id), "-H", "resume"])
                .output()
                .map_err(ManagementError::system)?;
            if output.status.success() {
                Ok(())
            } else {
                let detail = String::from_utf8_lossy(&output.stderr);
                Err(ManagementError::system(if detail.trim().is_empty() {
                    output.status.to_string()
                } else {
                    detail.trim().to_owned()
                }))
            }
        }
    }
}

fn cups_error(status: c_int) -> ManagementError {
    match status {
        0x0401..=0x0403 => ManagementError::new("permissionDenied"),
        0x0406 => ManagementError::new("jobNotFound"),
        _ => ManagementError::system(format!("CUPS status 0x{status:04x}")),
    }
}
