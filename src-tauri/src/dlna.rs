use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;

const SSDP_TARGET: &str = "239.255.255.250:1900";
const SSDP_STS: &[&str] = &[
    "urn:schemas-upnp-org:device:MediaRenderer:1",
    "urn:schemas-upnp-org:device:MediaRenderer:2",
    "urn:schemas-upnp-org:device:MediaRenderer:3",
    "urn:schemas-upnp-org:service:AVTransport:1",
    "urn:dial-multiscreen-org:service:dial:1",
    "ssdp:all",
];

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
pub enum DlnaVendor {
    Samsung,
    LgWebos,
    SonyBravia,
    Panasonic,
    HisenseVidaa,
    Other,
}

fn classify_vendor(name: &str, model: &str, manufacturer: &str) -> DlnaVendor {
    let n = name.to_lowercase();
    let mo = model.to_lowercase();
    let mf = manufacturer.to_lowercase();
    if mf.contains("samsung") || n.contains("samsung") || mo.contains("samsung") {
        return DlnaVendor::Samsung;
    }
    if mf.contains("lg") || mo.contains("webos") || n.contains("[lg]") || n.starts_with("lg ") || mo.starts_with("lg ") {
        return DlnaVendor::LgWebos;
    }
    if mf.contains("sony")
        || n.contains("bravia")
        || mo.contains("bravia")
        || mo.starts_with("kdl-")
        || mo.starts_with("kd-")
        || mo.starts_with("xbr-")
    {
        return DlnaVendor::SonyBravia;
    }
    if mf.contains("panasonic") || n.contains("viera") || mo.contains("viera") {
        return DlnaVendor::Panasonic;
    }
    if mf.contains("hisense") || mo.contains("vidaa") || n.contains("vidaa") || n.contains("hisense") {
        return DlnaVendor::HisenseVidaa;
    }
    DlnaVendor::Other
}

fn vendor_cache() -> &'static Mutex<HashMap<String, DlnaVendor>> {
    static CACHE: OnceLock<Mutex<HashMap<String, DlnaVendor>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn remember_vendor(control_url: &str, vendor: DlnaVendor) {
    if let Ok(mut map) = vendor_cache().lock() {
        map.insert(control_url.to_string(), vendor);
    }
}

fn recall_vendor(control_url: &str) -> DlnaVendor {
    vendor_cache()
        .lock()
        .ok()
        .and_then(|m| m.get(control_url).copied())
        .unwrap_or(DlnaVendor::Other)
}

// RenderingControl control URL (volume), keyed by the AVTransport control URL
// that the rest of the pipeline carries around.
fn rendering_cache() -> &'static Mutex<HashMap<String, String>> {
    static CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn remember_rendering_url(avtransport_url: &str, rendering_url: String) {
    if let Ok(mut map) = rendering_cache().lock() {
        map.insert(avtransport_url.to_string(), rendering_url);
    }
}

fn recall_rendering_url(avtransport_url: &str) -> Option<String> {
    rendering_cache()
        .lock()
        .ok()
        .and_then(|m| m.get(avtransport_url).cloned())
}

fn build_m_search(st: &str) -> Vec<u8> {
    format!(
        "M-SEARCH * HTTP/1.1\r\n\
HOST: 239.255.255.250:1900\r\n\
MAN: \"ssdp:discover\"\r\n\
MX: 1\r\n\
ST: {st}\r\n\
USER-AGENT: Harbor/1.0 UPnP/1.0\r\n\r\n"
    )
    .into_bytes()
}

#[derive(Debug, Clone, Serialize)]
pub struct DlnaDevice {
    pub id: String,
    pub name: String,
    pub model: Option<String>,
    pub manufacturer: Option<String>,
    pub vendor: DlnaVendor,
    pub host: String,
    pub control_url: String,
}

pub async fn discover(timeout_ms: u64) -> Vec<DlnaDevice> {
    let locations = tokio::task::spawn_blocking(move || ssdp_search(timeout_ms))
        .await
        .unwrap_or_default();
    let mut by_device: HashMap<String, Vec<String>> = HashMap::new();
    let mut hint_by_device: HashMap<String, String> = HashMap::new();
    for (id, location, hint) in locations {
        by_device.entry(id.clone()).or_default().push(location);
        if !hint.is_empty() {
            hint_by_device.entry(id).or_default().push_str(&hint);
        }
    }
    let mut handles = Vec::new();
    for (id, candidate_locations) in by_device {
        let host = candidate_locations
            .first()
            .and_then(|loc| host_from_url(loc))
            .map(|h| h.split(':').next().unwrap_or("").to_string())
            .unwrap_or_default();
        let hint = hint_by_device.get(&id).cloned().unwrap_or_default();
        let samsung_fallbacks = samsung_dlna_fallback_urls(&host);
        // Samsung-looking devices probe fallbacks up front (alongside their real
        // locations); everything else only falls back if all real locations fail.
        let eager_fallback = should_try_samsung_fallback(&hint, false);
        handles.push(tokio::spawn(resolve_device(
            id,
            candidate_locations,
            if eager_fallback { samsung_fallbacks.clone() } else { Vec::new() },
            if eager_fallback { Vec::new() } else { samsung_fallbacks },
        )));
    }
    let mut out = Vec::new();
    for h in handles {
        if let Ok(Some(device)) = h.await {
            eprintln!(
                "[harbor::dlna] resolved {} ({}) → {}",
                device.name, device.id, device.control_url
            );
            out.push(device);
        }
    }
    out
}

async fn resolve_device(
    id: String,
    mut candidate_locations: Vec<String>,
    eager_fallbacks: Vec<String>,
    lazy_fallbacks: Vec<String>,
) -> Option<DlnaDevice> {
    // Eager fallbacks (Samsung-looking devices) are probed alongside the real
    // SSDP locations from the first round.
    for fallback in eager_fallbacks {
        if !candidate_locations.contains(&fallback) {
            candidate_locations.push(fallback);
        }
    }
    if let Some(device) = probe_locations(&id, &candidate_locations).await {
        return Some(device);
    }
    // All real locations failed: last-resort Samsung fallback probe for a TV
    // that under-advertised over SSDP (e.g. dropped its description location).
    if !lazy_fallbacks.is_empty() && should_try_samsung_fallback("", true) {
        return probe_locations(&id, &lazy_fallbacks).await;
    }
    None
}

async fn probe_locations(id: &str, candidate_locations: &[String]) -> Option<DlnaDevice> {
    let mut attempts = Vec::new();
    for loc in candidate_locations {
        let loc = loc.clone();
        attempts.push(tokio::spawn(async move {
            let result = fetch_device(&loc).await;
            (loc, result)
        }));
    }
    let mut results = Vec::new();
    for h in attempts {
        if let Ok(pair) = h.await {
            results.push(pair);
        }
    }
    for (location, result) in &results {
        match result {
            Ok((name, model, manufacturer, control)) => {
                let host = host_from_url(location).unwrap_or_else(|| location.clone());
                let vendor = classify_vendor(
                    name,
                    model.as_deref().unwrap_or(""),
                    manufacturer.as_deref().unwrap_or(""),
                );
                remember_vendor(control, vendor);
                eprintln!(
                    "[harbor::dlna] classified {} as {:?} (manufacturer={:?} model={:?})",
                    name, vendor, manufacturer, model
                );
                return Some(DlnaDevice {
                    id: id.to_string(),
                    name: name.clone(),
                    model: model.clone(),
                    manufacturer: manufacturer.clone(),
                    vendor,
                    host,
                    control_url: control.clone(),
                });
            }
            Err(e) => {
                eprintln!("[harbor::dlna] desc fail {location}: {e}");
            }
        }
    }
    None
}

/// Decide whether Samsung DLNA fallback URLs are worth probing for a device.
///
/// The 14 Samsung `smp_*`/`dmr` fallback URLs used to be appended blindly to
/// every SSDP device, turning a multi-device network into dozens of useless
/// Samsung requests. We now only probe them when either:
///   - the SSDP hint (server header / USN / location) looks Samsung, or
///   - every real SSDP description location for the device failed to resolve
///     (last-resort recovery for a Samsung TV that under-advertises).
fn should_try_samsung_fallback(ssdp_hint: &str, real_locations_all_failed: bool) -> bool {
    if ssdp_hint.to_lowercase().contains("samsung") {
        return true;
    }
    real_locations_all_failed
}

fn samsung_dlna_fallback_urls(host_ip: &str) -> Vec<String> {
    if host_ip.is_empty() {
        return Vec::new();
    }
    vec![
        format!("http://{}:7676/smp_2_", host_ip),
        format!("http://{}:7676/smp_4_", host_ip),
        format!("http://{}:7676/smp_6_", host_ip),
        format!("http://{}:7676/smp_8_", host_ip),
        format!("http://{}:7676/smp_10_", host_ip),
        format!("http://{}:7676/smp_12_", host_ip),
        format!("http://{}:7676/smp_14_", host_ip),
        format!("http://{}:7676/smp_16_", host_ip),
        format!("http://{}:7676/smp_18_", host_ip),
        format!("http://{}:7676/smp_20_", host_ip),
        format!("http://{}:9197/dmr", host_ip),
        format!("http://{}:9999/dmr", host_ip),
        format!("http://{}:9080/dmr", host_ip),
        format!("http://{}:7677/dmr", host_ip),
    ]
}

fn ssdp_search(timeout_ms: u64) -> Vec<(String, String, String)> {
    let mut found: HashMap<String, Vec<String>> = HashMap::new();
    // Vendor hints gathered from the SSDP `server` header / `usn` / location,
    // keyed by the same device id as `found`. Used to decide whether Samsung
    // fallback URLs are worth probing.
    let mut hints: HashMap<String, String> = HashMap::new();
    let mut sockets: Vec<UdpSocket> = Vec::new();
    for iface in local_ipv4_interfaces() {
        match UdpSocket::bind(SocketAddr::new(IpAddr::V4(iface), 0)) {
            Ok(s) => {
                let _ = s.set_read_timeout(Some(Duration::from_millis(200)));
                let _ = s.set_multicast_ttl_v4(4);
                sockets.push(s);
            }
            Err(e) => eprintln!("[harbor::dlna] bind {iface} failed: {e}"),
        }
    }
    if sockets.is_empty() {
        if let Ok(s) = UdpSocket::bind("0.0.0.0:0") {
            let _ = s.set_read_timeout(Some(Duration::from_millis(200)));
            let _ = s.set_multicast_ttl_v4(4);
            sockets.push(s);
        }
    }
    if sockets.is_empty() {
        eprintln!("[harbor::dlna] no usable sockets");
        return Vec::new();
    }

    // Also join the SSDP multicast group on a passive listener socket so we
    // catch NOTIFY broadcasts that devices emit periodically. Samsung TVs in
    // particular sometimes ignore M-SEARCH but reliably NOTIFY every ~30s.
    let mut notify_socket: Option<UdpSocket> = None;
    match UdpSocket::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::UNSPECIFIED), 1900)) {
        Ok(s) => {
            let _ = s.set_read_timeout(Some(Duration::from_millis(200)));
            for iface in local_ipv4_interfaces() {
                let _ = s.join_multicast_v4(&Ipv4Addr::new(239, 255, 255, 250), &iface);
            }
            notify_socket = Some(s);
        }
        Err(e) => {
            eprintln!("[harbor::dlna] port 1900 bind failed ({e}); passive NOTIFY listener off, active M-SEARCH still runs");
        }
    }

    let bursts = 4;
    for burst in 0..bursts {
        for st in SSDP_STS {
            let msg = build_m_search(st);
            for s in &sockets {
                let _ = s.send_to(&msg, SSDP_TARGET);
            }
        }
        if burst + 1 < bursts {
            std::thread::sleep(Duration::from_millis(380));
        }
    }

    let deadline = Instant::now() + Duration::from_millis(timeout_ms);
    let mut buf = [0u8; 4096];
    while Instant::now() < deadline {
        for s in &sockets {
            match s.recv_from(&mut buf) {
                Ok((n, _)) => handle_ssdp_packet(&buf[..n], &mut found, &mut hints),
                Err(_) => continue,
            }
        }
        if let Some(s) = &notify_socket {
            match s.recv_from(&mut buf) {
                Ok((n, _)) => handle_ssdp_packet(&buf[..n], &mut found, &mut hints),
                Err(_) => continue,
            }
        }
    }
    let mut out: Vec<(String, String, String)> = Vec::new();
    for (id, locs) in found {
        let hint = hints.get(&id).cloned().unwrap_or_default();
        for loc in locs {
            out.push((id.clone(), loc, hint.clone()));
        }
    }
    out
}

fn handle_ssdp_packet(
    bytes: &[u8],
    found: &mut HashMap<String, Vec<String>>,
    hints: &mut HashMap<String, String>,
) {
    let resp = String::from_utf8_lossy(bytes);
    let location = extract_header(&resp, "location");
    let usn = extract_header(&resp, "usn");
    let server = extract_header(&resp, "server");
    // M-SEARCH replies use "ST:"; NOTIFY broadcasts use "NT:". Accept either.
    let st = extract_header(&resp, "st")
        .or_else(|| extract_header(&resp, "nt"))
        .unwrap_or_default()
        .to_lowercase();
    if !is_renderer_st(&st) {
        return;
    }
    if let (Some(loc), Some(usn_val)) = (location, usn) {
        let id = parse_uuid_from_usn(&usn_val).unwrap_or_else(|| loc.clone());
        // Accumulate every hint fragment we see for this device (server header,
        // USN and location text) so a Samsung marker in any packet is retained.
        let hint = hints.entry(id.clone()).or_default();
        if let Some(server_val) = &server {
            hint.push_str(server_val);
            hint.push(' ');
        }
        hint.push_str(&usn_val);
        hint.push(' ');
        hint.push_str(&loc);
        hint.push(' ');
        let entry = found.entry(id).or_default();
        if !entry.contains(&loc) {
            entry.push(loc);
        }
    }
}

fn is_renderer_st(st: &str) -> bool {
    if st.is_empty() {
        return false;
    }
    st.contains("mediarenderer")
        || st.contains("urn:dial-multiscreen-org:service:dial")
        || st.contains("avtransport")
        || st.contains("renderingcontrol")
}

#[tauri::command]
pub fn lan_ip() -> Option<String> {
    local_ipv4_interfaces().into_iter().next().map(|ip| ip.to_string())
}

fn local_ipv4_interfaces() -> Vec<Ipv4Addr> {
    let mut out: Vec<Ipv4Addr> = Vec::new();
    let probe_targets = ["1.1.1.1:80", "8.8.8.8:80", "192.168.1.1:80"];
    for target in probe_targets {
        if let Ok(s) = UdpSocket::bind("0.0.0.0:0") {
            if s.connect(target).is_ok() {
                if let Ok(addr) = s.local_addr() {
                    if let IpAddr::V4(v4) = addr.ip() {
                        if !v4.is_loopback() && !v4.is_unspecified() && !out.contains(&v4) {
                            out.push(v4);
                        }
                    }
                }
            }
        }
    }
    out
}

fn extract_header(resp: &str, header_lower: &str) -> Option<String> {
    for line in resp.lines() {
        let mut parts = line.splitn(2, ':');
        let key = parts.next()?.trim().to_lowercase();
        if key == header_lower {
            return Some(parts.next()?.trim().to_string());
        }
    }
    None
}

fn parse_uuid_from_usn(usn: &str) -> Option<String> {
    let lower = usn.to_lowercase();
    let prefix = "uuid:";
    let start = lower.find(prefix)? + prefix.len();
    let tail = &usn[start..];
    let end = tail.find("::").unwrap_or(tail.len());
    Some(tail[..end].to_string())
}

async fn fetch_device(
    location: &str,
) -> Result<(String, Option<String>, Option<String>, String), String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(1500))
        .connect_timeout(Duration::from_millis(800))
        .build()
        .map_err(|e| format!("client: {e}"))?;
    let resp = client.get(location).send().await.map_err(|e| format!("desc get: {e}"))?;
    let xml = resp.text().await.map_err(|e| format!("desc body: {e}"))?;
    let name = extract_xml_tag(&xml, "friendlyName")
        .or_else(|| extract_xml_tag(&xml, "roomName"))
        .unwrap_or_else(|| "Media Renderer".into());
    let model_name = extract_xml_tag(&xml, "modelName");
    let model_number = extract_xml_tag(&xml, "modelNumber");
    let model = combine_model(model_name, model_number);
    let manufacturer = extract_xml_tag(&xml, "manufacturer");
    let control = extract_avtransport_control(&xml).ok_or_else(|| "no AVTransport service".to_string())?;
    let control_abs = resolve_url(location, &control);
    if let Some(rc) = extract_service_control(&xml, "RenderingControl") {
        remember_rendering_url(&control_abs, resolve_url(location, &rc));
    }
    Ok((name, model, manufacturer, control_abs))
}

fn combine_model(model_name: Option<String>, model_number: Option<String>) -> Option<String> {
    match (model_name, model_number) {
        (Some(name), Some(number)) if !name.contains(&number) => Some(format!("{name} ({number})")),
        (Some(name), _) => Some(name),
        (None, Some(number)) => Some(number),
        (None, None) => None,
    }
}

fn extract_xml_tag(xml: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = xml.find(&open)? + open.len();
    let len = xml[start..].find(&close)?;
    Some(xml[start..start + len].trim().to_string())
}

fn extract_avtransport_control(xml: &str) -> Option<String> {
    extract_service_control(xml, "AVTransport")
}

fn extract_service_control(xml: &str, service: &str) -> Option<String> {
    let mut idx = 0;
    while let Some(start) = find_from(xml, "<service>", idx) {
        let end = find_from(xml, "</service>", start + 9)?;
        let block = &xml[start..end];
        if block.contains(service) {
            if let Some(url) = extract_xml_tag(block, "controlURL") {
                return Some(url);
            }
        }
        idx = end + 10;
    }
    None
}

fn find_from(haystack: &str, needle: &str, from: usize) -> Option<usize> {
    haystack.get(from..)?.find(needle).map(|i| from + i)
}

fn resolve_url(base: &str, rel: &str) -> String {
    if rel.starts_with("http://") || rel.starts_with("https://") {
        return rel.to_string();
    }
    let scheme_end = base.find("://").map(|i| i + 3).unwrap_or(0);
    let path_start = base[scheme_end..]
        .find('/')
        .map(|p| scheme_end + p)
        .unwrap_or(base.len());
    let host_part = &base[..path_start];
    if rel.starts_with('/') {
        format!("{}{}", host_part, rel)
    } else {
        format!("{}/{}", host_part, rel)
    }
}

fn host_from_url(url: &str) -> Option<String> {
    let scheme_end = url.find("://")? + 3;
    let rest = &url[scheme_end..];
    let end = rest.find('/').unwrap_or(rest.len());
    Some(rest[..end].to_string())
}

pub async fn load(
    control_url: String,
    url: String,
    title: Option<String>,
    start_sec: Option<f64>,
    content_type: Option<String>,
    is_live: bool,
) -> Result<(), String> {
    let display_title = title.unwrap_or_else(|| "Harbor".into());
    let vendor = recall_vendor(&control_url);
    let mime = content_type.unwrap_or_else(|| pick_vendor_mime(vendor, is_live));
    let metadata = build_didl(&url, &display_title, &mime, is_live, vendor);
    if matches!(vendor, DlnaVendor::SonyBravia | DlnaVendor::LgWebos) {
        let pre_stop = soap_envelope("Stop", "<InstanceID>0</InstanceID>".into());
        let _ = soap_action(&control_url, "Stop", &pre_stop).await;
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    let set_body = soap_envelope(
        "SetAVTransportURI",
        format!(
            "<InstanceID>0</InstanceID><CurrentURI>{}</CurrentURI><CurrentURIMetaData>{}</CurrentURIMetaData>",
            xml_escape(&url),
            xml_escape(&metadata),
        ),
    );
    soap_action(&control_url, "SetAVTransportURI", &set_body).await?;
    if matches!(
        vendor,
        DlnaVendor::SonyBravia | DlnaVendor::Panasonic | DlnaVendor::LgWebos
    ) {
        tokio::time::sleep(Duration::from_millis(350)).await;
    }
    let play_body = soap_envelope("Play", "<InstanceID>0</InstanceID><Speed>1</Speed>".into());
    if matches!(vendor, DlnaVendor::LgWebos) {
        if let Err(err) = soap_post_svc_timeout(
            &control_url,
            AVTRANSPORT_URN,
            "Play",
            &play_body,
            Duration::from_secs(4),
        )
        .await
        {
            if let Some(state) = transport_state(&control_url).await.filter(|s| is_active_transport_state(s)) {
                eprintln!("[harbor::dlna] Play failed on LgWebos ({err}), but TV state is {state} — treating load as succeeded");
            } else {
                tokio::time::sleep(Duration::from_millis(500)).await;
                if let Err(retry_err) = soap_post_svc_timeout(
                    &control_url,
                    AVTRANSPORT_URN,
                    "Play",
                    &play_body,
                    Duration::from_secs(6),
                )
                .await
                {
                    if let Some(state) = transport_state(&control_url).await.filter(|s| is_active_transport_state(s)) {
                        eprintln!("[harbor::dlna] Play retry failed on LgWebos ({retry_err}), but TV state is {state} — treating load as succeeded");
                    } else {
                        return Err(retry_err);
                    }
                }
            }
        }
    } else if let Err(err) = soap_action(&control_url, "Play", &play_body).await {
        if let Some(state) = transport_state(&control_url).await.filter(|s| is_active_transport_state(s)) {
            eprintln!("[harbor::dlna] Play failed ({err}), but TV state is {state} — treating load as succeeded");
        } else {
            return Err(err);
        }
    }
    if let Some(s) = start_sec {
        if s > 1.0 {
            tokio::time::sleep(Duration::from_millis(1200)).await;
            let hms = format_hms(s);
            let seek_body = soap_envelope(
                "Seek",
                format!(
                    "<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>{}</Target>",
                    hms,
                ),
            );
            match soap_action(&control_url, "Seek", &seek_body).await {
                Ok(()) => eprintln!("[harbor::dlna] seek to {} OK", hms),
                Err(e) => {
                    eprintln!("[harbor::dlna] seek to {} failed: {}", hms, e);
                    tokio::time::sleep(Duration::from_millis(700)).await;
                    let _ = soap_action(&control_url, "Seek", &seek_body).await;
                }
            }
        }
    }
    Ok(())
}

pub async fn play(control_url: String) -> Result<(), String> {
    let body = soap_envelope("Play", "<InstanceID>0</InstanceID><Speed>1</Speed>".into());
    soap_action(&control_url, "Play", &body).await
}

pub async fn pause(control_url: String) -> Result<(), String> {
    let body = soap_envelope("Pause", "<InstanceID>0</InstanceID>".into());
    soap_action(&control_url, "Pause", &body).await
}

pub async fn stop(control_url: String) -> Result<(), String> {
    let body = soap_envelope("Stop", "<InstanceID>0</InstanceID>".into());
    soap_action(&control_url, "Stop", &body).await
}

pub async fn seek(control_url: String, sec: f64) -> Result<(), String> {
    let body = soap_envelope(
        "Seek",
        format!(
            "<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>{}</Target>",
            format_hms(sec),
        ),
    );
    soap_action(&control_url, "Seek", &body).await
}

#[derive(Debug, Clone, Serialize)]
pub struct DlnaStatus {
    pub position_sec: f64,
    pub player_state: String,
}

pub async fn status(control_url: String) -> Result<DlnaStatus, String> {
    let pos_body = soap_envelope("GetPositionInfo", "<InstanceID>0</InstanceID>".into());
    let pos_resp = soap_post(&control_url, "GetPositionInfo", &pos_body)
        .await
        .unwrap_or_default();
    let pos = parse_hms(&extract_xml_tag(&pos_resp, "RelTime").unwrap_or_else(|| "0:00:00".into()));
    let state_body = soap_envelope("GetTransportInfo", "<InstanceID>0</InstanceID>".into());
    let state_resp = soap_post(&control_url, "GetTransportInfo", &state_body)
        .await
        .unwrap_or_default();
    let state = extract_xml_tag(&state_resp, "CurrentTransportState").unwrap_or_else(|| "UNKNOWN".into());
    Ok(DlnaStatus { position_sec: pos, player_state: state })
}

const AVTRANSPORT_URN: &str = "urn:schemas-upnp-org:service:AVTransport:1";
const RENDERING_URN: &str = "urn:schemas-upnp-org:service:RenderingControl:1";

/// Volume over RenderingControl. `level` is 0.0–1.0, mapped to the UPnP 0–100 scale.
pub async fn set_volume(control_url: String, level: f64) -> Result<(), String> {
    let rc_url = recall_rendering_url(&control_url)
        .ok_or_else(|| "DLNA device has no RenderingControl service".to_string())?;
    let vol = (level.clamp(0.0, 1.0) * 100.0).round() as u32;
    let body = soap_envelope_svc(
        RENDERING_URN,
        "SetVolume",
        format!("<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredVolume>{vol}</DesiredVolume>"),
    );
    soap_post_svc(&rc_url, RENDERING_URN, "SetVolume", &body).await.map(|_| ())
}

pub async fn get_volume(control_url: String) -> Result<f64, String> {
    let rc_url = recall_rendering_url(&control_url)
        .ok_or_else(|| "DLNA device has no RenderingControl service".to_string())?;
    let body = soap_envelope_svc(
        RENDERING_URN,
        "GetVolume",
        "<InstanceID>0</InstanceID><Channel>Master</Channel>".into(),
    );
    let resp = soap_post_svc(&rc_url, RENDERING_URN, "GetVolume", &body).await?;
    let vol: f64 = extract_xml_tag(&resp, "CurrentVolume")
        .and_then(|v| v.parse().ok())
        .ok_or_else(|| "no CurrentVolume in response".to_string())?;
    Ok((vol / 100.0).clamp(0.0, 1.0))
}

pub async fn volume_step(control_url: String, up: bool) -> Result<(), String> {
    let current = get_volume(control_url.clone()).await?;
    let next = if up { current + 0.05 } else { current - 0.05 };
    set_volume(control_url, next).await
}

fn soap_envelope(action: &str, body: String) -> String {
    soap_envelope_svc(AVTRANSPORT_URN, action, body)
}

fn soap_envelope_svc(service_urn: &str, action: &str, body: String) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\
<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\">\
<s:Body><u:{action} xmlns:u=\"{service_urn}\">{body}</u:{action}></s:Body>\
</s:Envelope>"
    )
}

async fn soap_action(control_url: &str, action: &str, body: &str) -> Result<(), String> {
    soap_post(control_url, action, body).await.map(|_| ())
}

async fn soap_post(control_url: &str, action: &str, body: &str) -> Result<String, String> {
    soap_post_svc(control_url, AVTRANSPORT_URN, action, body).await
}

fn is_active_transport_state(state: &str) -> bool {
    let up = state.trim().to_uppercase();
    up == "PLAYING" || up.ends_with("TRANSITIONING")
}

fn format_reqwest_err(err: &reqwest::Error) -> String {
    let mut parts = vec![err.to_string()];
    if err.is_timeout() {
        parts.push("timed out".to_string());
    }
    if err.is_connect() {
        parts.push("connect".to_string());
    }
    let mut src: Option<&dyn std::error::Error> = std::error::Error::source(err);
    while let Some(s) = src {
        parts.push(s.to_string());
        src = s.source();
    }
    parts.join(" | ")
}

async fn transport_state(control_url: &str) -> Option<String> {
    let state_body = soap_envelope("GetTransportInfo", "<InstanceID>0</InstanceID>".into());
    let resp = soap_post_svc_timeout(
        control_url,
        AVTRANSPORT_URN,
        "GetTransportInfo",
        &state_body,
        Duration::from_secs(4),
    )
    .await
    .ok()?;
    extract_xml_tag(&resp, "CurrentTransportState")
}

fn soap_timeout_for_action(action: &str) -> Duration {
    match action {
        "SetAVTransportURI" | "Play" => Duration::from_secs(20),
        _ => Duration::from_secs(6),
    }
}

async fn soap_post_svc(
    control_url: &str,
    service_urn: &str,
    action: &str,
    body: &str,
) -> Result<String, String> {
    soap_post_svc_timeout(
        control_url,
        service_urn,
        action,
        body,
        soap_timeout_for_action(action),
    )
    .await
}

async fn soap_post_svc_timeout(
    control_url: &str,
    service_urn: &str,
    action: &str,
    body: &str,
    timeout: Duration,
) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(timeout)
        .build()
        .map_err(|e| format!("client: {e}"))?;
    let action_header = format!("\"{service_urn}#{action}\"");
    let resp = match client
        .post(control_url)
        .header("Content-Type", "text/xml; charset=\"utf-8\"")
        .header("SOAPAction", action_header)
        .header("Connection", "close")
        .body(body.to_string())
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            let err = format!("soap {action} send: {}", format_reqwest_err(&e));
            eprintln!("[harbor::dlna] soap {action} failed ({control_url}): {err}");
            return Err(err);
        }
    };
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        let err = format!("soap {action} status {status}: {text}");
        eprintln!("[harbor::dlna] soap {action} failed ({control_url}): {err}");
        return Err(err);
    }
    Ok(text)
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn pick_vendor_mime(vendor: DlnaVendor, is_live: bool) -> String {
    match (vendor, is_live) {
        (DlnaVendor::SonyBravia, true)
        | (DlnaVendor::Panasonic, true)
        | (DlnaVendor::LgWebos, true)
        | (DlnaVendor::HisenseVidaa, true) => "video/mpeg".into(),
        (_, true) => "video/mp2t".into(),
        (_, false) => "video/mp4".into(),
    }
}

fn build_didl(url: &str, title: &str, mime: &str, is_live: bool, vendor: DlnaVendor) -> String {
    let class = if is_live && !matches!(vendor, DlnaVendor::LgWebos) {
        "object.item.videoItem.videoBroadcast"
    } else {
        "object.item.videoItem"
    };
    let pn = match (vendor, is_live) {
        (DlnaVendor::SonyBravia, true) => "DLNA.ORG_PN=AVC_TS_HD_60_AC3_ISO;",
        (DlnaVendor::SonyBravia, false) => "DLNA.ORG_PN=AVC_MP4_MP_HD_AC3;",
        (DlnaVendor::Panasonic, true) => "DLNA.ORG_PN=MPEG_TS_SD_NA;",
        // LG webOS GetProtocolInfo advertises `http-get:*:video/mp2t:*` and
        // `http-get:*:video/mpeg:*` without `DLNA.ORG_PN=MPEG_TS`.
        (DlnaVendor::LgWebos, true) => "",
        (_, true) => "DLNA.ORG_PN=MPEG_TS;",
        _ => "",
    };
    let op = if is_live { "00" } else { "01" };
    let ci = if is_live { "1" } else { "0" };
    let extra = format!(
        ":{pn}DLNA.ORG_OP={op};DLNA.ORG_CI={ci};DLNA.ORG_FLAGS=01700000000000000000000000000000"
    );
    let extra_ns = match vendor {
        DlnaVendor::SonyBravia => " xmlns:av=\"urn:schemas-sony-com:av\"",
        DlnaVendor::Panasonic => " xmlns:pv=\"http://www.pv.com/pvns/\"",
        _ => "",
    };
    format!(
        "<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\" xmlns:sec=\"http://www.sec.co.kr/\"{}>\
<item id=\"0\" parentID=\"-1\" restricted=\"1\">\
<dc:title>{}</dc:title>\
<upnp:class>{}</upnp:class>\
<res protocolInfo=\"http-get:*:{}{}\">{}</res>\
</item></DIDL-Lite>",
        extra_ns,
        xml_escape(title),
        class,
        mime,
        extra,
        xml_escape(url),
    )
}

fn format_hms(sec: f64) -> String {
    let total = sec.max(0.0) as u64;
    let h = total / 3600;
    let m = (total % 3600) / 60;
    let s = total % 60;
    format!("{:02}:{:02}:{:02}", h, m, s)
}

fn parse_hms(s: &str) -> f64 {
    let parts: Vec<&str> = s.split(':').collect();
    if parts.len() == 3 {
        let h: f64 = parts[0].parse().unwrap_or(0.0);
        let m: f64 = parts[1].parse().unwrap_or(0.0);
        let sec: f64 = parts[2].parse().unwrap_or(0.0);
        return h * 3600.0 + m * 60.0 + sec;
    }
    0.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_each_service_control_url() {
        let xml = r#"<root><serviceList>
          <service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>/av/control</controlURL></service>
          <service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType><controlURL>/render/control</controlURL></service>
        </serviceList></root>"#;
        assert_eq!(extract_service_control(xml, "AVTransport").as_deref(), Some("/av/control"));
        assert_eq!(extract_service_control(xml, "RenderingControl").as_deref(), Some("/render/control"));
    }

    #[test]
    fn rendering_envelope_uses_rendering_namespace() {
        let xml = soap_envelope_svc(
            RENDERING_URN,
            "SetVolume",
            "<DesiredVolume>42</DesiredVolume>".into(),
        );
        assert!(xml.contains(&format!("xmlns:u=\"{RENDERING_URN}\"")));
        assert!(xml.contains("<u:SetVolume"));
        assert!(xml.contains("<DesiredVolume>42</DesiredVolume>"));
    }

    #[test]
    fn combines_model_name_and_number_for_capability_matching() {
        assert_eq!(
            combine_model(Some("Samsung QLED".into()), Some("QN55Q80".into())).as_deref(),
            Some("Samsung QLED (QN55Q80)"),
        );
        assert_eq!(combine_model(None, Some("OLED55C3".into())).as_deref(), Some("OLED55C3"));
    }

    #[test]
    fn samsung_hint_triggers_fallback_even_before_failure() {
        // Server header carries the Samsung marker: probe fallbacks eagerly.
        assert!(should_try_samsung_fallback(
            "Linux/4.1 UPnP/1.0 Samsung UPnP SDK/1.0",
            false,
        ));
        // USN / location text also counts.
        assert!(should_try_samsung_fallback(
            "uuid:abc http://10.0.0.5:7676/smp_2_ samsung",
            false,
        ));
    }

    #[test]
    fn non_samsung_device_gets_no_fallback_while_locations_resolve() {
        // A Sony/LG/generic renderer whose real locations resolve fine must not
        // trigger the 14 Samsung requests.
        assert!(!should_try_samsung_fallback(
            "Linux UPnP/1.0 Sony/BRAVIA",
            false,
        ));
        assert!(!should_try_samsung_fallback("", false));
    }

    #[test]
    fn falls_back_when_all_real_locations_failed() {
        // Even a non-Samsung hint gets a last-resort Samsung probe once every
        // real location failed to resolve.
        assert!(should_try_samsung_fallback("", true));
        assert!(should_try_samsung_fallback("Linux UPnP/1.0 LG webOS", true));
    }

    #[test]
    fn lg_webos_didl_omits_unrecognized_mpeg_ts_profile_and_uses_video_item() {
        let didl = build_didl(
            "http://192.168.1.105:53877/s/abc.ts",
            "Test Movie",
            "video/mp2t",
            true,
            DlnaVendor::LgWebos,
        );
        assert!(didl.contains("<upnp:class>object.item.videoItem</upnp:class>"));
        assert!(didl.contains("http-get:*:video/mp2t:DLNA.ORG_OP=00;DLNA.ORG_CI=1;"));
        assert!(!didl.contains("DLNA.ORG_PN=MPEG_TS;"));
    }

    #[test]
    fn soap_timeout_gives_load_and_play_actions_twenty_seconds() {
        assert_eq!(soap_timeout_for_action("Play"), Duration::from_secs(20));
        assert_eq!(soap_timeout_for_action("SetAVTransportURI"), Duration::from_secs(20));
        assert_eq!(soap_timeout_for_action("GetTransportInfo"), Duration::from_secs(6));
    }

    #[test]
    fn active_transport_state_matches_playing_and_transitioning_variants() {
        assert!(is_active_transport_state("PLAYING"));
        assert!(is_active_transport_state("TRANSITIONING"));
        assert!(is_active_transport_state("LG_TRANSITIONING"));
        assert!(is_active_transport_state("  lg_transitioning  "));
        assert!(!is_active_transport_state("STOPPED"));
        assert!(!is_active_transport_state("PAUSED_PLAYBACK"));
        assert!(!is_active_transport_state("NO_MEDIA_PRESENT"));
        assert!(!is_active_transport_state("UNKNOWN"));
        assert!(!is_active_transport_state(""));
    }

    #[test]
    fn avoids_duplicate_model_numbers() {
        assert_eq!(
            combine_model(Some("BRAVIA XR-65X90L".into()), Some("XR-65X90L".into())).as_deref(),
            Some("BRAVIA XR-65X90L"),
        );
    }
}
