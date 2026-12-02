use std::io::SeekFrom;
use std::net::SocketAddr;
use std::path::Path as FsPath;
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{ConnectInfo, Json, Path, RawQuery, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Router;
use librqbit::api::TorrentIdOrHash;
use librqbit::Session;
use serde::Deserialize;
use tokio::io::{AsyncReadExt, AsyncSeekExt};

pub fn router(session: Arc<Session>) -> Router {
    Router::new()
        .route("/stream/{hash}/{file_id}", get(h_stream).head(h_stream))
        .route("/health", get(health))
        .route("/settings", get(h_settings))
        .route("/{hash}/create", post(h_create))
        .route("/{hash}/{file_id}", get(h_remote_stream).head(h_remote_stream))
        .with_state(session)
}

/// Router exposed on `0.0.0.0:11470` when LAN sharing is enabled.
/// Requires a shared auth token for mutating / torrent-adding routes (`POST /{hash}/create`,
/// `/{hash}/{file_id}`) and for all non-loopback stream requests.
pub fn lan_router(session: Arc<Session>, auth_token: Arc<str>) -> Router {
    router(session).layer(middleware::from_fn_with_state(auth_token, lan_auth_middleware))
}

fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn extract_lan_token<'a>(query: Option<&'a str>, headers: &'a HeaderMap) -> Option<&'a str> {
    if let Some(auth) = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()) {
        let trimmed = auth.trim();
        if let Some((scheme, tok)) = trimmed.split_once(' ') {
            if scheme.eq_ignore_ascii_case("bearer") {
                return Some(tok.trim());
            }
        }
    }
    if let Some(tok) = headers.get("x-vayra-token").and_then(|v| v.to_str().ok()) {
        return Some(tok.trim());
    }
    query.and_then(|q| {
        q.split('&').find_map(|pair| {
            let (k, v) = pair.split_once('=')?;
            (k == "token" && !v.is_empty()).then_some(v)
        })
    })
}

fn is_lan_request_authorized(
    is_loopback: bool,
    path: &str,
    query: Option<&str>,
    headers: &HeaderMap,
    expected_token: &str,
) -> bool {
    if path == "/health" || path == "/settings" {
        return true;
    }
    let has_valid_token = !expected_token.is_empty()
        && extract_lan_token(query, headers)
            .is_some_and(|provided| ct_eq(provided.as_bytes(), expected_token.as_bytes()));
    if path.starts_with("/stream/") {
        return is_loopback || has_valid_token;
    }
    // Mutating / torrent-adding endpoints (`POST /{hash}/create`, `/{hash}/{file_id}`)
    // always require the shared LAN token, even via loopback (blocks DNS rebinding).
    has_valid_token
}

async fn lan_auth_middleware(
    State(token): State<Arc<str>>,
    req: Request,
    next: Next,
) -> Response {
    let is_loopback = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .is_some_and(|ci| ci.0.ip().is_loopback());
    let path = req.uri().path();
    let query = req.uri().query();
    if is_lan_request_authorized(is_loopback, path, query, req.headers(), &token) {
        next.run(req).await
    } else {
        (
            StatusCode::UNAUTHORIZED,
            [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
            "Unauthorized: missing or invalid LAN engine token",
        )
            .into_response()
    }
}

async fn health() -> &'static str {
    "ok"
}

async fn h_settings() -> Response {
    let body = serde_json::json!({
        "values": {
            "serverVersion": "harbor-engine",
            "appPath": "",
            "cacheRoot": "",
            "cacheSize": serde_json::Value::Null,
            "transcodeProfile": serde_json::Value::Null,
        }
    });
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "application/json")],
        body.to_string(),
    )
        .into_response()
}

#[derive(Deserialize)]
struct CreateBody {
    #[serde(rename = "peerSearch")]
    peer_search: Option<PeerSearch>,
}

#[derive(Deserialize)]
struct PeerSearch {
    sources: Option<Vec<String>>,
}

fn trackers_from_sources(sources: Option<Vec<String>>) -> Vec<String> {
    sources
        .unwrap_or_default()
        .into_iter()
        .filter_map(|s| {
            if let Some(rest) = s.strip_prefix("tracker:") {
                Some(rest.to_string())
            } else if s.starts_with("dht:") {
                None
            } else if s.starts_with("udp://") || s.starts_with("http://") || s.starts_with("https://") || s.starts_with("ws://") || s.starts_with("wss://") {
                Some(s)
            } else {
                None
            }
        })
        .collect()
}

fn trackers_from_query(query: Option<String>) -> Vec<String> {
    let raw = query.unwrap_or_default();
    raw.split('&')
        .filter_map(|pair| pair.strip_prefix("tr="))
        .filter_map(urldecode)
        .filter(|v| !v.is_empty())
        .collect()
}

fn urldecode(input: &str) -> Option<String> {
    let bytes = input.replace('+', " ");
    let bytes = bytes.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let h = std::str::from_utf8(&bytes[i + 1..i + 3]).ok()?;
            let n = u8::from_str_radix(h, 16).ok()?;
            out.push(n);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

async fn h_create(
    State(_session): State<Arc<Session>>,
    Path(hash): Path<String>,
    Json(body): Json<CreateBody>,
) -> Response {
    let trackers = trackers_from_sources(body.peer_search.and_then(|p| p.sources));
    match super::ensure_added(&hash, trackers, None).await {
        Ok((_info_hash, files)) => {
            let guessed = files
                .iter()
                .max_by_key(|f| f.length)
                .map(|f| f.idx);
            let out = serde_json::json!({
                "guessedFileIdx": guessed,
                "files": files,
            });
            (StatusCode::OK, [(header::CONTENT_TYPE, "application/json")], out.to_string()).into_response()
        }
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
    }
}

async fn h_remote_stream(
    State(session): State<Arc<Session>>,
    Path((hash, file_id)): Path<(String, usize)>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
) -> Response {
    let trackers = trackers_from_query(query);
    if let Err(e) = super::ensure_added(&hash, trackers, Some(file_id)).await {
        return (StatusCode::NOT_FOUND, e).into_response();
    }
    stream_file(&session, &hash, file_id, &headers).await
}

async fn h_stream(
    State(session): State<Arc<Session>>,
    Path((hash, file_id)): Path<(String, usize)>,
    headers: HeaderMap,
) -> Response {
    stream_file(&session, &hash, file_id, &headers).await
}

async fn stream_file(
    session: &Arc<Session>,
    hash: &str,
    file_id: usize,
    headers: &HeaderMap,
) -> Response {
    let Ok(id) = TorrentIdOrHash::parse(hash) else {
        return (StatusCode::BAD_REQUEST, "bad hash").into_response();
    };
    let Some(handle) = session.get(id) else {
        return (StatusCode::NOT_FOUND, "no torrent").into_response();
    };
    super::claim_torrent(hash);
    super::note_streamed(hash);
    super::resume_for_stream(session, &handle).await;
    let ct = handle
        .with_metadata(|m| m.file_infos.get(file_id).map(|fi| ct_for(&fi.relative_filename)))
        .ok()
        .flatten()
        .unwrap_or("application/octet-stream");
    let info_hash = handle.info_hash().as_string();
    let mut stream = match handle.stream(file_id).await {
        Ok(s) => s,
        Err(e) => return (StatusCode::NOT_FOUND, format!("{e:#}")).into_response(),
    };
    let len = stream.len();
    // Torrent piece hashes make this representation immutable, including after
    // restarting the local engine. Numeric session IDs alone are not identities.
    let etag = format!("\"{}-{}-{}\"", info_hash, file_id, len);
    let range_allowed = headers.get(header::IF_RANGE).is_none_or(|v| v.to_str().ok() == Some(etag.as_str()));
    let parsed = headers
        .get(header::RANGE)
        .filter(|_| range_allowed)
        .and_then(|v| v.to_str().ok())
        .and_then(parse_range);
    let (status, start, end) = match resolve_byte_range(parsed, len) {
        Ok(Some((s, e))) => (StatusCode::PARTIAL_CONTENT, s, e),
        Ok(None) => (StatusCode::OK, 0u64, len),
        Err(()) => {
            return (
                StatusCode::RANGE_NOT_SATISFIABLE,
                [(header::CONTENT_RANGE, format!("bytes */{len}")), (header::ETAG, etag)],
                "range not satisfiable",
            )
                .into_response();
        }
    };
    if start > 0 && stream.seek(SeekFrom::Start(start)).await.is_err() {
        return (StatusCode::INTERNAL_SERVER_ERROR, "seek failed").into_response();
    }
    let to_take = end - start;
    let mut out = HeaderMap::new();
    if let Ok(v) = HeaderValue::from_str(&etag) {
        out.insert(header::ETAG, v);
    }
    out.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    out.insert(header::CONTENT_TYPE, HeaderValue::from_static(ct));
    if let Ok(v) = HeaderValue::from_str(&to_take.to_string()) {
        out.insert(header::CONTENT_LENGTH, v);
    }
    if status == StatusCode::PARTIAL_CONTENT {
        if let Ok(v) = HeaderValue::from_str(&format!("bytes {}-{}/{}", start, end - 1, len)) {
            out.insert(header::CONTENT_RANGE, v);
        }
    }
    let body = Body::from_stream(tokio_util::io::ReaderStream::with_capacity(
        stream.take(to_take),
        262_144,
    ));
    (status, out, body).into_response()
}

fn resolve_byte_range(parsed: Option<(u64, Option<u64>)>, len: u64) -> Result<Option<(u64, u64)>, ()> {
    match parsed {
        Some((s, e_opt)) => {
            let e = e_opt.map(|x| x.saturating_add(1)).unwrap_or(len);
            if e > len || e <= s {
                Err(())
            } else {
                Ok(Some((s, e)))
            }
        }
        None => Ok(None),
    }
}

fn parse_range(raw: &str) -> Option<(u64, Option<u64>)> {
    let spec = raw.trim().strip_prefix("bytes=")?;
    let (s, e) = spec.split_once('-')?;
    let start: u64 = s.trim().parse().ok()?;
    let end = e.trim();
    if end.is_empty() {
        Some((start, None))
    } else {
        Some((start, Some(end.parse().ok()?)))
    }
}

fn ct_for(path: &FsPath) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "mp4" | "m4v" => "video/mp4",
        "mkv" => "video/x-matroska",
        "webm" => "video/webm",
        "avi" => "video/x-msvideo",
        "mov" => "video/quicktime",
        "ts" | "m2ts" | "mts" => "video/mp2t",
        "ogv" => "video/ogg",
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "aac" | "m4a" => "audio/aac",
        "srt" => "application/x-subrip",
        "vtt" => "text/vtt",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saturating_range_prevents_u64_max_overflow() {
        let parsed = parse_range(&format!("bytes=0-{}", u64::MAX));
        assert_eq!(parsed, Some((0, Some(u64::MAX))));
        assert_eq!(resolve_byte_range(parsed, 1024), Err(()));
        assert_eq!(resolve_byte_range(parse_range("bytes=0-9"), 1024), Ok(Some((0, 10))));
        assert_eq!(resolve_byte_range(parse_range("bytes=500-"), 1024), Ok(Some((500, 1024))));
    }

    #[test]
    fn lan_auth_blocks_unauthenticated_create_and_remote_requests() {
        let token = "secret-lan-token";
        let empty = HeaderMap::new();

        // Health & settings remain accessible.
        assert!(is_lan_request_authorized(false, "/health", None, &empty, token));
        assert!(is_lan_request_authorized(false, "/settings", None, &empty, token));

        // POST /{hash}/create is rejected even from loopback without token.
        assert!(!is_lan_request_authorized(true, "/abcdef/create", None, &empty, token));
        assert!(!is_lan_request_authorized(false, "/abcdef/create", None, &empty, token));

        // /{hash}/{file_id} is rejected without token.
        assert!(!is_lan_request_authorized(false, "/abcdef/0", None, &empty, token));
        assert!(!is_lan_request_authorized(true, "/abcdef/0", None, &empty, token));

        // /stream/{hash}/{file_id} allows loopback without token, rejects LAN without token.
        assert!(is_lan_request_authorized(true, "/stream/abcdef/0", None, &empty, token));
        assert!(!is_lan_request_authorized(false, "/stream/abcdef/0", None, &empty, token));

        // Valid token via query, Bearer header, or x-vayra-token unlocks all routes.
        assert!(is_lan_request_authorized(false, "/abcdef/create", Some("token=secret-lan-token"), &empty, token));
        assert!(!is_lan_request_authorized(false, "/abcdef/create", Some("token=wrong"), &empty, token));

        let mut bearer = HeaderMap::new();
        bearer.insert(header::AUTHORIZATION, HeaderValue::from_static("Bearer secret-lan-token"));
        assert!(is_lan_request_authorized(false, "/abcdef/create", None, &bearer, token));
        assert!(is_lan_request_authorized(false, "/stream/abcdef/0", None, &bearer, token));

        let mut custom = HeaderMap::new();
        custom.insert("x-vayra-token", HeaderValue::from_static("secret-lan-token"));
        assert!(is_lan_request_authorized(false, "/abcdef/0", None, &custom, token));
    }
}
