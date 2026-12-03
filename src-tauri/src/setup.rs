use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SupportPage {
    Hp,
    HpM211dw,
    Epson,
    EpsonL3250,
    Brother,
    Canon,
}

#[derive(Serialize)]
pub struct DriverSupport {
    page: SupportPage,
    brand: &'static str,
    model: Option<&'static str>,
}

impl SupportPage {
    fn url(self) -> &'static str {
        match self {
            Self::Hp => "https://support.hp.com/vn-en/drivers/printers",
            Self::HpM211dw => {
                "https://support.hp.com/ph-en/drivers/hp-laserjet-m207-m212-printer-series/34362805"
            }
            Self::Epson => "https://www.epson.com.vn/Support/Printers/sh/s1",
            Self::EpsonL3250 => {
                "https://www.epson.com.vn/Ink-Tank-Printers/L-Series/Epson-EcoTank-L3250/s/SPT_C11CJ67503"
            }
            Self::Brother => "https://support.brother.com/g/b/countrytop.aspx?c=vn&lang=en",
            Self::Canon => "https://vn.canon/en/support",
        }
    }
}

pub fn driver_support(vendor_id: u16, name: Option<&str>) -> Option<DriverSupport> {
    use SupportPage::*;

    let name = name
        .unwrap_or_default()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase();
    let (page, brand, model) = match (vendor_id, name.as_str()) {
        (
            0x03f0,
            "hp laserjet m211dw" | "hp laserjet pro m211dw" | "hp laserjet m211dw printer",
        ) => (HpM211dw, "HP", Some("HP LaserJet M211dw")),
        (0x03f0, _) => (Hp, "HP", None),
        (
            0x04b8,
            "epson l3250" | "epson l3250 series" | "epson ecotank l3250" | "l3250 series" | "l3250",
        ) => (EpsonL3250, "Epson", Some("Epson EcoTank L3250")),
        (0x04b8, _) => (Epson, "Epson", None),
        (0x04f9, _) => (Brother, "Brother", None),
        (0x04a9, _) => (Canon, "Canon", None),
        _ => return None,
    };
    Some(DriverSupport { page, brand, model })
}

#[cfg(target_os = "windows")]
pub const PLATFORM: &str = "windows";
#[cfg(target_os = "macos")]
pub const PLATFORM: &str = "macos";

#[cfg(target_os = "windows")]
fn printer_settings_target() -> &'static str {
    "ms-settings:printers"
}

#[cfg(target_os = "macos")]
fn printer_settings_target() -> &'static str {
    if std::path::Path::new("/System/Applications/System Settings.app").exists() {
        "x-apple.systempreferences:com.apple.Print-Scan-Settings.extension"
    } else {
        "/System/Library/PreferencePanes/PrintAndFax.prefPane"
    }
}

#[tauri::command]
pub async fn open_printer_settings() -> Result<(), String> {
    open_target(printer_settings_target()).await
}

#[tauri::command]
pub async fn open_driver_support(page: SupportPage) -> Result<(), String> {
    open_target(page.url()).await
}

pub(crate) async fn open_target(
    target: impl AsRef<std::ffi::OsStr> + Send + 'static,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || open::that(target))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_model_names_open_their_own_download_pages() {
        let hp = driver_support(0x03f0, Some("  HP LaserJet  M211dw ")).unwrap();
        assert_eq!(hp.page, SupportPage::HpM211dw);
        assert_eq!(hp.model, Some("HP LaserJet M211dw"));
        let epson = driver_support(0x04b8, Some("EPSON L3250 Series")).unwrap();
        assert_eq!(epson.page, SupportPage::EpsonL3250);
    }

    #[test]
    fn ambiguous_names_use_the_manufacturers_search_page() {
        for name in [
            None,
            Some("HP LaserJet M207-M212"),
            Some("HP LaserJet M211d"),
        ] {
            let support = driver_support(0x03f0, name).unwrap();
            assert_eq!(support.page, SupportPage::Hp);
            assert_eq!(support.model, None);
        }
        assert_eq!(
            driver_support(0x04b8, Some("L3251")).unwrap().page,
            SupportPage::Epson
        );
    }

    #[test]
    fn a_model_string_alone_cannot_supply_a_driver_link() {
        assert!(driver_support(0xffff, Some("HP LaserJet M211dw")).is_none());
        let support = driver_support(0x04a9, Some("https://example.com/driver")).unwrap();
        assert_eq!(support.page.url(), "https://vn.canon/en/support");
    }
}
