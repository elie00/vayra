use super::{mpv_argv_command, Mpv};
use crate::torrent_engine::parse_stream_url;

// Match the prefix requested by torrent_engine::prefetch::play_start_ranges.
// While mpv is opening tracks, an embedded subtitle can require a refresh seek.
// Reading far beyond this prefix can block that seek on a missing torrent piece.
const STARTUP_BYTES: i64 = 4 * 1024 * 1024;
const LIMIT: &str = "demuxer-max-bytes";

#[derive(Clone, Copy)]
pub(super) struct StartupCache {
    normal_bytes: Option<i64>,
}

impl StartupCache {
    pub(super) fn new(mpv: &Mpv, live: bool) -> Self {
        // Read back the effective value after buffer boost and user overrides.
        let normal_bytes = mpv
            .get_property::<i64>(LIMIT)
            .ok()
            .filter(|&n| !live && n > STARTUP_BYTES);
        Self { normal_bytes }
    }

    fn options(self, argv: &[&str]) -> Option<String> {
        self.normal_bytes?;
        let ["loadfile", url, "replace", rest @ ..] = argv else {
            return None;
        };
        parse_stream_url(url)?;
        let previous = match rest {
            [] | ["0"] => "",
            ["0", options] => options,
            _ => return None,
        };
        if previous
            .split(',')
            .any(|opt| opt.split('=').next() == Some(LIMIT))
        {
            return None;
        }
        let separator = if previous.is_empty() { "" } else { "," };
        Some(format!("{previous}{separator}{LIMIT}={STARTUP_BYTES}"))
    }

    pub(super) fn command(self, mpv: &Mpv, argv: &[&str]) -> Result<(), String> {
        if let Some(options) = self.options(argv) {
            // A loadfile option expires on stop, cancellation, or source switch.
            return mpv_argv_command(mpv, &["loadfile", argv[1], "replace", "0", &options]);
        }
        mpv_argv_command(mpv, argv)
    }

    pub(super) fn is_limited(self, mpv: &Mpv) -> bool {
        self.normal_bytes.is_some()
            && mpv.get_property::<i64>(LIMIT).ok() == Some(STARTUP_BYTES)
            && mpv
                .get_property::<String>("path")
                .ok()
                .and_then(|p| parse_stream_url(&p))
                .is_some()
    }

    pub(super) fn restore(self, mpv: &Mpv) {
        let Some(bytes) = self.normal_bytes else {
            return;
        };
        if !self.is_limited(mpv) {
            return;
        }
        if let Err(e) = mpv.set_property("file-local-options/demuxer-max-bytes", bytes) {
            eprintln!("[harbor::mpv] could not restore read-ahead: {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LOCAL: &str = "http://127.0.0.1:52789/stream/0123456789abcdef0123456789abcdef01234567/3";
    const CACHE: StartupCache = StartupCache {
        normal_bytes: Some(512 * 1024 * 1024),
    };

    #[test]
    fn limits_local_torrent_startup_and_preserves_resume_and_tracks() {
        assert_eq!(
            CACHE.options(&["loadfile", LOCAL, "replace"]).as_deref(),
            Some("demuxer-max-bytes=4194304")
        );
        assert_eq!(
            CACHE
                .options(&[
                    "loadfile",
                    LOCAL,
                    "replace",
                    "0",
                    "start=95,pause=no,aid=2,sid=1"
                ])
                .as_deref(),
            Some("start=95,pause=no,aid=2,sid=1,demuxer-max-bytes=4194304")
        );
    }

    #[test]
    fn leaves_other_sources_commands_and_explicit_limits_alone() {
        for url in [
            "/tmp/test.mkv",
            "https://example.org/a.mkv",
            "http://127.0.0.1:5000/proxy/1",
        ] {
            assert!(CACHE.options(&["loadfile", url, "replace"]).is_none());
        }
        assert!(CACHE.options(&["stop"]).is_none());
        assert!(CACHE
            .options(&["loadfile", LOCAL, "replace", "0", "demuxer-max-bytes=1MiB"])
            .is_none());
        let disabled = StartupCache { normal_bytes: None };
        assert!(disabled.options(&["loadfile", LOCAL, "replace"]).is_none());
    }
}
