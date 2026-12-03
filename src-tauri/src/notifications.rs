use std::{
    collections::HashMap,
    sync::mpsc::{self, Receiver, RecvTimeoutError, Sender},
    thread,
    time::Duration,
};

use serde::Deserialize;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_notification::NotificationExt;

use crate::{diagnostics::PrinterIssue, printers};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    Vi,
    En,
}

#[derive(Clone, Copy)]
struct Preferences {
    enabled: bool,
    language: Language,
}

pub struct Monitor(Sender<Preferences>);

pub struct Observation {
    pub id: String,
    pub name: String,
    pub issues: Option<Vec<PrinterIssue>>,
}

#[tauri::command]
pub fn configure_printer_alerts(
    enabled: bool,
    language: Language,
    monitor: State<'_, Monitor>,
) -> Result<(), String> {
    monitor
        .0
        .send(Preferences { enabled, language })
        .map_err(|error| error.to_string())
}

pub fn start(app: AppHandle) -> std::io::Result<()> {
    let (sender, receiver) = mpsc::channel();
    app.manage(Monitor(sender));
    thread::Builder::new()
        .name("printer-alerts".to_owned())
        .spawn(move || monitor(app, receiver))?;
    Ok(())
}

fn monitor(app: AppHandle, receiver: Receiver<Preferences>) {
    const CHECK_INTERVAL: Duration = Duration::from_secs(15);
    while let Ok(mut preferences) = receiver.recv() {
        let mut tracker = IssueTracker::default();
        while preferences.enabled {
            let observations = printers::observed_issues();
            for changed in receiver.try_iter() {
                if !changed.enabled {
                    tracker = IssueTracker::default();
                }
                preferences = changed;
            }
            if !preferences.enabled {
                break;
            }

            if let Ok(observations) = observations {
                let alerts = tracker.changes(observations);
                if let Some(body) = alert_body(&alerts, preferences.language) {
                    let title = match preferences.language {
                        Language::Vi => "NNPrinterTool · Lỗi máy in",
                        Language::En => "NNPrinterTool · Printer issues",
                    };
                    let _ = app.notification().builder().title(title).body(body).show();
                }
            }

            match receiver.recv_timeout(CHECK_INTERVAL) {
                Ok(changed) => preferences = changed,
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
    }
}

#[derive(Default)]
struct IssueTracker(HashMap<String, Vec<PrinterIssue>>);

impl IssueTracker {
    fn changes(&mut self, observations: Vec<Observation>) -> Vec<(String, Vec<PrinterIssue>)> {
        let mut next = HashMap::with_capacity(observations.len());
        let mut alerts = Vec::new();
        for observation in observations {
            let previous = self.0.remove(&observation.id);
            if let Some(issues) = observation.issues {
                if let Some(previous) = previous {
                    let added: Vec<_> = issues
                        .iter()
                        .copied()
                        .filter(|issue| !previous.contains(issue))
                        .collect();
                    if !added.is_empty() {
                        alerts.push((observation.name, added));
                    }
                }
                next.insert(observation.id, issues);
            } else if let Some(previous) = previous {
                // A driver that temporarily omits status has not reported a recovery.
                next.insert(observation.id, previous);
            }
        }
        self.0 = next;
        alerts.sort_by(|left, right| left.0.cmp(&right.0));
        alerts
    }
}

fn alert_body(alerts: &[(String, Vec<PrinterIssue>)], language: Language) -> Option<String> {
    if alerts.is_empty() {
        return None;
    }
    let mut lines: Vec<_> = alerts
        .iter()
        .take(3)
        .map(|(name, issues)| {
            let labels: Vec<_> = issues
                .iter()
                .map(|issue| issue_label(*issue, language))
                .collect();
            format!("{name}: {}", labels.join(", "))
        })
        .collect();
    if alerts.len() > 3 {
        let remaining = alerts.len() - 3;
        lines.push(match language {
            Language::Vi => format!("Và {remaining} máy in khác"),
            Language::En => format!("And {remaining} more printers"),
        });
    }
    Some(lines.join("\n"))
}

fn issue_label(issue: PrinterIssue, language: Language) -> &'static str {
    let (vi, en) = match issue {
        PrinterIssue::Jam => ("Kẹt giấy", "Paper jam"),
        PrinterIssue::Paper => ("Lỗi nạp giấy", "Paper feed problem"),
        PrinterIssue::Cover => ("Nắp máy đang mở", "Cover open"),
        PrinterIssue::Ink => ("Hết mực", "Out of ink or toner"),
        PrinterIssue::InkLow => ("Sắp hết mực", "Low ink or toner"),
        PrinterIssue::OutputFull => ("Khay giấy ra đã đầy", "Output tray full"),
        PrinterIssue::Offline => ("Máy in ngoại tuyến", "Printer offline"),
        PrinterIssue::Paused => ("Đang tạm dừng in", "Printing paused"),
        PrinterIssue::Error => ("Máy in báo lỗi", "Printer error"),
    };
    match language {
        Language::Vi => vi,
        Language::En => en,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn report(issues: Option<Vec<PrinterIssue>>) -> Vec<Observation> {
        vec![Observation {
            id: "office".into(),
            name: "Office".into(),
            issues,
        }]
    }

    #[test]
    fn alerts_only_on_new_issues_and_again_after_recovery() {
        let mut tracker = IssueTracker::default();
        let jam = || report(Some(vec![PrinterIssue::Jam]));
        assert!(tracker.changes(jam()).is_empty());
        assert!(tracker.changes(report(None)).is_empty());
        assert!(tracker.changes(jam()).is_empty());
        assert!(tracker.changes(report(Some(vec![]))).is_empty());
        let alerts = tracker.changes(jam());
        assert_eq!(
            alert_body(&alerts, Language::Vi).as_deref(),
            Some("Office: Kẹt giấy")
        );
        assert_eq!(
            alert_body(&alerts, Language::En).as_deref(),
            Some("Office: Paper jam")
        );
        assert!(tracker.changes(jam()).is_empty());
    }

    #[test]
    fn an_added_issue_does_not_repeat_an_ongoing_one() {
        let mut tracker = IssueTracker::default();
        tracker.changes(report(Some(vec![PrinterIssue::Jam])));
        let alerts = tracker.changes(report(Some(vec![PrinterIssue::Jam, PrinterIssue::Ink])));
        assert_eq!(
            alerts,
            vec![("Office".to_string(), vec![PrinterIssue::Ink])]
        );
    }
}
