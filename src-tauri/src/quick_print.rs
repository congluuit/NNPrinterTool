use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request};

use crate::printers::{ManagementError, find_installed};

#[cfg(target_os = "windows")]
#[path = "quick_print/windows.rs"]
mod platform;
#[cfg(target_os = "macos")]
#[path = "quick_print/macos.rs"]
mod platform;

pub(crate) const MAX_BYTES: usize = 96 * 1024 * 1024;
const MAX_PAGES: usize = 150;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Capabilities {
    pub color: Option<bool>,
    pub duplex: Vec<Sides>,
    pub papers: Vec<Paper>,
    pub default_paper: Option<String>,
    pub trays: Vec<Choice>,
    pub qualities: Vec<Choice>,
    #[serde(default)]
    pub media_types: Vec<Choice>,
    pub max_copies: u16,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Paper {
    pub id: String,
    pub label: String,
    pub width_mm: f64,
    pub height_mm: f64,
    pub margins_mm: Option<[f64; 4]>,
}

#[derive(Deserialize, Serialize)]
pub(crate) struct Choice {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Sides {
    Default,
    Simplex,
    LongEdge,
    ShortEdge,
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ColorMode {
    Default,
    Color,
    Mono,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Job {
    id: String,
    title: String,
    paper: String,
    landscape: bool,
    copies: u16,
    collate: bool,
    color: ColorMode,
    sides: Sides,
    tray: String,
    quality: String,
    #[serde(default)]
    media_type: String,
    payloads: Vec<usize>,
}

struct Payload<'a> {
    job: Job,
    data: &'a [u8],
}

fn parse_payload(bytes: &[u8]) -> Result<Payload<'_>, ManagementError> {
    let invalid = || ManagementError::new("invalidPrintJob");
    if bytes.len() > MAX_BYTES {
        return Err(ManagementError::new("printTooLarge"));
    }
    let prefix: [u8; 4] = bytes
        .get(..4)
        .ok_or_else(invalid)?
        .try_into()
        .map_err(|_| invalid())?;
    let header_len = u32::from_le_bytes(prefix) as usize;
    if header_len > 16 * 1024 {
        return Err(invalid());
    }
    let header = bytes.get(4..4 + header_len).ok_or_else(invalid)?;
    let mut job: Job = serde_json::from_slice(header).map_err(|_| invalid())?;
    job.title = job
        .title
        .chars()
        .filter(|c| !c.is_control())
        .take(180)
        .collect();
    if job.title.trim().is_empty() {
        job.title = "NNPrinterTool".into();
    }
    let data = &bytes[4 + header_len..];
    if job.id.is_empty()
        || !(1..=999).contains(&job.copies)
        || !(1..=MAX_PAGES).contains(&job.payloads.len())
        || job.payloads.contains(&0)
        || job
            .payloads
            .iter()
            .try_fold(0usize, |total, len| total.checked_add(*len))
            != Some(data.len())
    {
        return Err(invalid());
    }
    Ok(Payload { job, data })
}

#[tauri::command]
pub async fn quick_print_capabilities(id: String) -> Result<Capabilities, ManagementError> {
    tauri::async_runtime::spawn_blocking(move || {
        let printer = find_installed(&id)?;
        platform::capabilities(&printer.id)
    })
    .await
    .map_err(ManagementError::system)?
}

#[tauri::command]
pub async fn submit_quick_print(request: Request<'_>) -> Result<(), ManagementError> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(ManagementError::new("invalidPrintJob"));
    };
    if bytes.len() > MAX_BYTES {
        return Err(ManagementError::new("printTooLarge"));
    }
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let payload = parse_payload(&bytes)?;
        let printer = find_installed(&payload.job.id)?;
        platform::submit(&printer.id, &payload.job, payload.data)
    })
    .await
    .map_err(ManagementError::system)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_payload_length_before_parsing_pages() {
        let header = serde_json::json!({
            "id": "Queue", "title": "\nTest", "paper": "9", "landscape": false,
            "copies": 1, "collate": false, "color": "mono", "sides": "longEdge",
            "tray": "", "quality": "", "payloads": [2, 1]
        })
        .to_string();
        let mut frame = (header.len() as u32).to_le_bytes().to_vec();
        frame.extend_from_slice(header.as_bytes());
        frame.extend_from_slice(b"abc");
        let decoded = parse_payload(&frame).ok().unwrap();
        assert_eq!(decoded.job.title, "Test");
        assert_eq!(decoded.data, b"abc");
        frame.pop();
        assert!(parse_payload(&frame).is_err());
    }
}
