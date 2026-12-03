use serde::{Deserialize, Serialize};

use crate::printers::{self, ManagementError};

#[derive(Clone, Copy, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum JobStatus {
    Waiting,
    Printing,
    Held,
    Error,
}

#[derive(Serialize)]
pub struct PrintJob {
    pub id: u32,
    pub submitted: String,
    pub title: String,
    pub status: JobStatus,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum JobAction {
    Resume,
    Cancel,
}

pub fn verify_job(
    jobs: &[PrintJob],
    job_id: u32,
    submitted: &str,
    title: &str,
    action: JobAction,
) -> Result<(), ManagementError> {
    let job = jobs
        .iter()
        .find(|job| job.id == job_id && job.submitted == submitted && job.title == title)
        .ok_or_else(|| ManagementError::new("jobNotFound"))?;
    if matches!(action, JobAction::Resume) && job.status != JobStatus::Held {
        return Err(ManagementError::new("jobNotHeld"));
    }
    Ok(())
}

#[tauri::command]
pub async fn list_print_jobs(id: String) -> Result<Vec<PrintJob>, ManagementError> {
    tauri::async_runtime::spawn_blocking(move || printers::list_jobs(&id))
        .await
        .map_err(ManagementError::system)?
}

#[tauri::command]
pub async fn manage_print_job(
    id: String,
    job_id: u32,
    submitted: String,
    title: String,
    action: JobAction,
) -> Result<(), ManagementError> {
    tauri::async_runtime::spawn_blocking(move || {
        printers::manage_job(&id, job_id, &submitted, &title, action)
    })
    .await
    .map_err(ManagementError::system)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn job_actions_reject_stale_or_ineligible_jobs() {
        let jobs = [PrintJob {
            id: 15,
            submitted: "2026-12-03".to_string(),
            title: "Sample".to_string(),
            status: JobStatus::Waiting,
        }];
        assert!(verify_job(&jobs, 15, "2026-12-03", "Sample", JobAction::Cancel).is_ok());
        assert!(verify_job(&jobs, 15, "2026-12-01", "Sample", JobAction::Cancel).is_err());
        assert!(verify_job(&jobs, 15, "2026-12-03", "Different", JobAction::Cancel).is_err());
        assert!(verify_job(&jobs, 15, "2026-12-03", "Sample", JobAction::Resume).is_err());
    }
}
