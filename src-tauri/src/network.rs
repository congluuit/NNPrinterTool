use std::{
    collections::HashMap,
    net::IpAddr,
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use mdns_sd::{ResolvedService, ServiceDaemon, ServiceEvent};
use serde::Serialize;

const IPP: &str = "_ipp._tcp.local.";
const IPPS: &str = "_ipps._tcp.local.";
const DISCOVERY_WINDOW: Duration = Duration::from_secs(4);
static DISCOVERY: Mutex<()> = Mutex::new(());

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkPrinter {
    name: String,
    model: Option<String>,
    host: String,
    ip_address: Option<String>,
    port: u16,
    resource: Option<String>,
    url: Option<String>,
    #[serde(skip)]
    secure: bool,
}

#[derive(Serialize)]
pub struct DiscoveryResult {
    platform: &'static str,
    printers: Vec<NetworkPrinter>,
}

#[tauri::command]
pub async fn discover_network_printers() -> Result<DiscoveryResult, String> {
    let printers = tauri::async_runtime::spawn_blocking(discover)
        .await
        .map_err(|error| error.to_string())??;
    Ok(DiscoveryResult {
        platform: crate::setup::PLATFORM,
        printers,
    })
}

fn discover() -> Result<Vec<NetworkPrinter>, String> {
    let _scan = DISCOVERY.try_lock().map_err(|error| error.to_string())?;
    let daemon = ServiceDaemon::new().map_err(|error| error.to_string())?;
    let result = browse(&daemon);
    if let Ok(stopping) = daemon.shutdown() {
        let _ = stopping.recv_timeout(Duration::from_secs(1));
    }
    result
}

fn browse(daemon: &ServiceDaemon) -> Result<Vec<NetworkPrinter>, String> {
    let ipp = daemon.browse(IPP).map_err(|error| error.to_string())?;
    let ipps = daemon.browse(IPPS).map_err(|error| error.to_string())?;
    let until = Instant::now() + DISCOVERY_WINDOW;
    let mut found = HashMap::new();

    loop {
        for event in ipp.try_iter().take(128).chain(ipps.try_iter().take(128)) {
            remember(event, &mut found);
        }
        let time_left = until.saturating_duration_since(Instant::now());
        if time_left.is_zero() {
            break;
        }
        thread::sleep(time_left.min(Duration::from_millis(60)));
    }

    Ok(unique_printers(found.into_values()))
}

fn remember(event: ServiceEvent, found: &mut HashMap<String, NetworkPrinter>) {
    match event {
        ServiceEvent::ServiceResolved(service) => {
            let key = service.get_fullname().to_ascii_lowercase();
            if let Some(printer) = from_service(&service) {
                found.insert(key, printer);
            } else {
                found.remove(&key);
            }
        }
        ServiceEvent::ServiceRemoved(_, name) => {
            found.remove(&name.to_ascii_lowercase());
        }
        _ => {}
    }
}

fn from_service(service: &ResolvedService) -> Option<NetworkPrinter> {
    let secure = match service.ty_domain.as_str() {
        kind if kind.eq_ignore_ascii_case(IPP) => false,
        kind if kind.eq_ignore_ascii_case(IPPS) => true,
        _ => return None,
    };
    let mut addresses = service
        .get_addresses()
        .iter()
        .map(|scoped| scoped.to_ip_addr())
        .filter(|ip| !ip.is_loopback() && !ip.is_unspecified() && !ip.is_multicast())
        .peekable();
    if addresses.peek().is_none() || service.get_port() == 0 {
        return None;
    }
    let ip_address = addresses
        .filter_map(|ip| match ip {
            IpAddr::V4(ip) if !ip.is_broadcast() => Some(ip),
            _ => None,
        })
        .min()
        .map(|ip| ip.to_string());
    let host = local_host(service.get_hostname())?;
    let name = display_text(&mdns_sd::instance_name_unescaped(service.get_fullname()))?;
    let model = service.get_property_val_str("ty").and_then(display_text);
    let resource = service.get_property_val_str("rp").and_then(resource_path);
    let url = resource
        .as_deref()
        .and_then(|path| printer_url(&host, service.get_port(), path, secure));
    Some(NetworkPrinter {
        name,
        model,
        host,
        ip_address,
        port: service.get_port(),
        resource,
        url,
        secure,
    })
}

fn local_host(host: &str) -> Option<String> {
    let url::Host::Domain(host) = url::Host::parse(host.trim_end_matches('.')).ok()? else {
        return None;
    };
    (host.ends_with(".local") && host.len() > ".local".len()).then_some(host)
}

fn display_text(value: &str) -> Option<String> {
    let value: String = value
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(160)
        .collect();
    (!value.is_empty()).then_some(value)
}

fn resource_path(path: &str) -> Option<String> {
    let path = path.trim().trim_start_matches('/');
    if path.is_empty()
        || path.len() > 768
        || path.contains('\\')
        || path.chars().any(char::is_control)
        || path.split('/').any(|segment| {
            matches!(
                segment.to_ascii_lowercase().as_str(),
                "." | ".." | "%2e" | "%2e%2e" | "%2e." | ".%2e"
            )
        })
    {
        return None;
    }
    Some(path.to_owned())
}

fn printer_url(host: &str, port: u16, path: &str, secure: bool) -> Option<String> {
    let scheme = if secure { "ipps" } else { "ipp" };
    let mut uri = url::Url::parse(&format!("{scheme}://{host}:{port}")).ok()?;
    uri.set_path(&format!("/{path}"));
    Some(uri.into())
}

fn unique_printers(entries: impl Iterator<Item = NetworkPrinter>) -> Vec<NetworkPrinter> {
    let mut printers = HashMap::new();
    for entry in entries {
        let key = (
            entry.name.to_lowercase(),
            entry.host.clone(),
            entry.resource.clone(),
        );
        match printers.entry(key) {
            std::collections::hash_map::Entry::Vacant(slot) => {
                slot.insert(entry);
            }
            std::collections::hash_map::Entry::Occupied(mut slot)
                if entry.secure && !slot.get().secure && entry.url.is_some() =>
            {
                slot.insert(entry);
            }
            _ => {}
        }
    }
    let mut printers: Vec<_> = printers.into_values().collect();
    printers.sort_by_cached_key(|printer| {
        (
            printer.name.to_lowercase(),
            printer.host.clone(),
            printer.resource.clone(),
        )
    });
    printers
}

#[cfg(test)]
mod tests {
    use super::*;

    fn advertisement(kind: &str, host: &str, address: &str, resource: &str) -> ResolvedService {
        mdns_sd::ServiceInfo::new(
            kind,
            "Văn phòng. 01",
            host,
            address,
            631,
            &[("rp", resource), ("ty", "Office Laser")][..],
        )
        .unwrap()
        .as_resolved_service()
    }

    #[test]
    fn local_bonjour_metadata_produces_an_escaped_url() {
        let service = advertisement(IPP, "print.local.", "192.168.1.20", "/queues/Front Office");
        let printer = from_service(&service).unwrap();
        assert_eq!(printer.name, "Văn phòng. 01");
        assert_eq!(printer.model.as_deref(), Some("Office Laser"));
        assert_eq!(printer.ip_address.as_deref(), Some("192.168.1.20"));
        assert_eq!(
            printer.url.as_deref(),
            Some("ipp://print.local:631/queues/Front%20Office")
        );
    }

    #[test]
    fn discovery_ignores_off_domain_and_loopback_destinations() {
        assert!(
            from_service(&advertisement(
                IPP,
                "print.example.com.",
                "192.168.1.20",
                "ipp/print"
            ))
            .is_none()
        );
        assert!(
            from_service(&advertisement(
                IPP,
                "print.local.",
                "127.0.0.1",
                "ipp/print"
            ))
            .is_none()
        );
        assert!(resource_path("printer/../other").is_none());
        assert!(resource_path("printer\\other").is_none());
    }

    #[test]
    fn secure_aliases_merge_but_separate_queues_remain() {
        let entries = [
            from_service(&advertisement(
                IPP,
                "print.local.",
                "192.168.1.20",
                "ipp/mono",
            ))
            .unwrap(),
            from_service(&advertisement(
                IPPS,
                "print.local.",
                "192.168.1.20",
                "ipp/mono",
            ))
            .unwrap(),
            from_service(&advertisement(
                IPP,
                "print.local.",
                "192.168.1.20",
                "ipp/color",
            ))
            .unwrap(),
        ];
        let printers = unique_printers(entries.into_iter());
        assert_eq!(printers.len(), 2);
        assert_eq!(
            printers[0].url.as_deref(),
            Some("ipp://print.local:631/ipp/color")
        );
        assert_eq!(
            printers[1].url.as_deref(),
            Some("ipps://print.local:631/ipp/mono")
        );
    }
}
