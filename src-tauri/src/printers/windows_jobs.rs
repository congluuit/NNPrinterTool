use std::{mem::MaybeUninit, ptr, slice};

use windows_sys::Win32::{
    Foundation::{ERROR_INSUFFICIENT_BUFFER, GetLastError},
    Graphics::Printing::{
        EnumJobsW, JOB_CONTROL_DELETE, JOB_CONTROL_RESUME, JOB_INFO_1W, JOB_STATUS_COMPLETE,
        JOB_STATUS_DELETED, JOB_STATUS_DELETING, JOB_STATUS_ERROR, JOB_STATUS_OFFLINE,
        JOB_STATUS_PAPEROUT, JOB_STATUS_PAUSED, JOB_STATUS_PRINTED, JOB_STATUS_PRINTING,
        JOB_STATUS_USER_INTERVENTION, PRINTER_ACCESS_USE, SetJobW,
    },
};

use super::{InstalledPrinter, ManagementError, PrinterHandle, open_printer, windows_error};
use crate::jobs::{JobAction, JobStatus, PrintJob, verify_job};

pub fn list_jobs(printer: &InstalledPrinter) -> Result<Vec<PrintJob>, ManagementError> {
    let handle = open_printer(&printer.id, PRINTER_ACCESS_USE).map_err(windows_error)?;
    read_jobs(&handle)
}

pub fn manage_job(
    printer: &InstalledPrinter,
    id: u32,
    submitted: &str,
    title: &str,
    action: JobAction,
) -> Result<(), ManagementError> {
    let handle = open_printer(&printer.id, PRINTER_ACCESS_USE).map_err(windows_error)?;
    verify_job(&read_jobs(&handle)?, id, submitted, title, action)?;
    let command = match action {
        JobAction::Resume => JOB_CONTROL_RESUME,
        JobAction::Cancel => JOB_CONTROL_DELETE,
    };
    if unsafe { SetJobW(handle.0, id, 0, ptr::null(), command) } == 0 {
        return Err(windows_error(unsafe { GetLastError() }));
    }
    Ok(())
}

fn read_jobs(handle: &PrinterHandle) -> Result<Vec<PrintJob>, ManagementError> {
    let (mut needed, mut returned) = (0, 0);
    let success = unsafe {
        EnumJobsW(
            handle.0,
            0,
            u32::MAX,
            1,
            ptr::null_mut(),
            0,
            &mut needed,
            &mut returned,
        )
    };
    if success != 0 {
        return Ok(Vec::new());
    }
    let error = unsafe { GetLastError() };
    if error != ERROR_INSUFFICIENT_BUFFER {
        return Err(windows_error(error));
    }
    for _ in 0..3 {
        let units = (needed as usize).div_ceil(size_of::<JOB_INFO_1W>());
        let mut buffer = vec![MaybeUninit::<JOB_INFO_1W>::uninit(); units];
        let data = buffer.as_mut_ptr().cast::<u8>();
        let success = unsafe {
            EnumJobsW(
                handle.0,
                0,
                u32::MAX,
                1,
                data,
                needed,
                &mut needed,
                &mut returned,
            )
        };
        if success != 0 {
            if returned as usize > units {
                return Err(ManagementError::system(
                    "Winspool returned an invalid job count",
                ));
            }
            // The string pointers remain valid while the Winspool buffer is alive.
            let records =
                unsafe { slice::from_raw_parts(data.cast::<JOB_INFO_1W>(), returned as usize) };
            return Ok(records.iter().filter_map(active_job).collect());
        }
        let error = unsafe { GetLastError() };
        if error != ERROR_INSUFFICIENT_BUFFER {
            return Err(windows_error(error));
        }
    }
    Err(windows_error(ERROR_INSUFFICIENT_BUFFER))
}

fn active_job(job: &JOB_INFO_1W) -> Option<PrintJob> {
    let flags = job.Status;
    if flags & (JOB_STATUS_PRINTED | JOB_STATUS_COMPLETE | JOB_STATUS_DELETING | JOB_STATUS_DELETED)
        != 0
    {
        return None;
    }
    let status = if flags & JOB_STATUS_PAUSED != 0 {
        JobStatus::Held
    } else if flags
        & (JOB_STATUS_ERROR
            | JOB_STATUS_OFFLINE
            | JOB_STATUS_PAPEROUT
            | JOB_STATUS_USER_INTERVENTION)
        != 0
    {
        JobStatus::Error
    } else if flags & JOB_STATUS_PRINTING != 0 {
        JobStatus::Printing
    } else {
        JobStatus::Waiting
    };
    let title = if job.pDocument.is_null() {
        String::new()
    } else {
        let len = (0..)
            .take_while(|index| unsafe { *job.pDocument.add(*index) } != 0)
            .count();
        String::from_utf16_lossy(unsafe { slice::from_raw_parts(job.pDocument, len) })
    };
    let time = job.Submitted;
    let submitted = format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        time.wYear,
        time.wMonth,
        time.wDay,
        time.wHour,
        time.wMinute,
        time.wSecond,
        time.wMilliseconds
    );
    Some(PrintJob {
        id: job.JobId,
        submitted,
        title,
        status,
    })
}
