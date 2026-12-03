use serde::{Deserialize, Serialize};
use tauri_plugin_clipboard_manager::ClipboardExt;

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PrinterIssue {
    Jam,
    Paper,
    Cover,
    Ink,
    InkLow,
    OutputFull,
    Offline,
    Paused,
    Error,
}

impl PrinterIssue {
    fn search_terms(self, vietnamese: bool) -> &'static str {
        match (self, vietnamese) {
            (Self::Jam, true) => "cách gỡ kẹt giấy máy in",
            (Self::Paper, true) => "máy in báo hết giấy hoặc lỗi nạp giấy",
            (Self::Cover, true) => "máy in báo nắp mở cách sửa",
            (Self::Ink, true) => "máy in báo hết mực cách thay mực",
            (Self::InkLow, true) => "máy in báo sắp hết mực cách kiểm tra",
            (Self::OutputFull, true) => "máy in báo khay giấy ra đầy",
            (Self::Offline, true) => "máy in ngoại tuyến cách kết nối lại",
            (Self::Paused, true) => "máy in bị tạm dừng cách tiếp tục in",
            (Self::Error, true) => "cách khắc phục lỗi máy in không in được",
            (Self::Jam, false) => "printer paper jam how to clear",
            (Self::Paper, false) => "printer out of paper or feed error fix",
            (Self::Cover, false) => "printer cover open error fix",
            (Self::Ink, false) => "printer out of ink or toner how to replace",
            (Self::InkLow, false) => "printer low ink or toner check",
            (Self::OutputFull, false) => "printer output tray full fix",
            (Self::Offline, false) => "printer offline how to reconnect",
            (Self::Paused, false) => "printer paused how to resume",
            (Self::Error, false) => "printer not printing troubleshooting",
        }
    }
}

#[tauri::command]
pub async fn search_printer_help(
    language: String,
    model: String,
    issue: PrinterIssue,
) -> Result<(), String> {
    let target = search_url(&language, &model, issue)
        .ok_or_else(|| "The printer model or queue name is required.".to_string())?;
    crate::setup::open_target(target.to_string()).await
}

#[tauri::command]
pub fn copy_text(app: tauri::AppHandle, text: String) -> Result<(), String> {
    app.clipboard()
        .write_text(text)
        .map_err(|error| error.to_string())
}

fn search_url(language: &str, model: &str, issue: PrinterIssue) -> Option<url::Url> {
    let vietnamese = language == "vi";
    let model: String = model
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(160)
        .collect();
    if model.trim().is_empty() {
        return None;
    }
    let terms = issue.search_terms(vietnamese);
    let query = format!("{model} {terms}");
    let mut url =
        url::Url::parse("https://www.google.com/search").expect("valid Google search endpoint");
    url.query_pairs_mut()
        .append_pair("hl", if vietnamese { "vi" } else { "en" })
        .append_pair("q", query.trim());
    Some(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_localizes_and_keeps_model_inside_the_query() {
        let vi = search_url("vi", "HP Máy in &hl=en", PrinterIssue::Jam).unwrap();
        let en = search_url("en", "Canon LBP 2900", PrinterIssue::Offline).unwrap();
        assert_eq!(vi.host_str(), Some("www.google.com"));
        assert_eq!(vi.query_pairs().next().unwrap().1, "vi");
        assert_eq!(
            vi.query_pairs().nth(1).unwrap().1,
            "HP Máy in &hl=en cách gỡ kẹt giấy máy in"
        );
        assert_eq!(
            en.query_pairs().nth(1).unwrap().1,
            "Canon LBP 2900 printer offline how to reconnect"
        );
        assert!(search_url("vi", "\n\t", PrinterIssue::Jam).is_none());
    }
}
