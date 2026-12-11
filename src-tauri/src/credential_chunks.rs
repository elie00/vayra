//! Windows Credential Manager caps a secret at 2560 bytes, and keyring stores
//! passwords as UTF-16, so anything over 1280 UTF-16 units fails to save. A
//! Supabase session is about three times that. Long values are split across
//! `<user>#<i>` entries behind a manifest in the `<user>` entry; short values,
//! and every value on platforms without the limit, are stored as before.

const MANIFEST_PREFIX: &str = "vayra-chunked:v1:";
// Below the 1280-unit hard limit, with room to spare. Other stores have no limit.
const MAX_UTF16_UNITS: Option<usize> = if cfg!(windows) { Some(1200) } else { None };

const ALTERNATE_PREFIX: &str = "vayra-chunked:v2:";
fn chunk_user(user: &str, index: usize, alternate: bool) -> String {
    if alternate { format!("{user}#next#{index}") } else { format!("{user}#{index}") }
}

fn manifest_count(value: &str) -> Option<usize> {
    value
        .strip_prefix(MANIFEST_PREFIX)
        .or_else(|| value.strip_prefix(ALTERNATE_PREFIX))
        .and_then(|n| n.parse().ok())
        .filter(|n| *n > 0)
}

/// Splits on char boundaries so that every part fits in `max` UTF-16 units.
fn split_utf16(value: &str, max: usize) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut start = 0;
    let mut units = 0;
    for (i, c) in value.char_indices() {
        let width = c.len_utf16();
        if units + width > max {
            parts.push(&value[start..i]);
            start = i;
            units = 0;
        }
        units += width;
    }
    parts.push(&value[start..]);
    parts
}

fn entry(service: &str, user: &str) -> keyring::Result<keyring::Entry> {
    keyring::Entry::new(service, user)
}

fn stored_chunks(service: &str, user: &str) -> keyring::Result<(usize, bool)> {
    match entry(service, user)?.get_password() {
        Ok(head) => Ok((manifest_count(&head).unwrap_or(0), head.starts_with(ALTERNATE_PREFIX))),
        Err(keyring::Error::NoEntry) => Ok((0, false)),
        Err(e) => Err(e),
    }
}

fn delete_chunks(service: &str, user: &str, alternate: bool, to: usize) -> keyring::Result<()> {
    for i in 1..=to {
        match entry(service, &chunk_user(user, i, alternate))?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(e) => return Err(e),
        }
    }
    Ok(())
}

pub fn get(service: &str, user: &str) -> keyring::Result<String> {
    let head = entry(service, user)?.get_password()?;
    let Some(count) = manifest_count(&head) else {
        return Ok(head);
    };
    let alternate = head.starts_with(ALTERNATE_PREFIX);
    let mut value = String::new();
    for i in 1..=count {
        value.push_str(&entry(service, &chunk_user(user, i, alternate))?.get_password()?);
    }
    Ok(value)
}

pub fn set(service: &str, user: &str, value: &str) -> keyring::Result<()> {
    let (previous, old_slot) = stored_chunks(service, user)?;
    let parts = match MAX_UTF16_UNITS {
        Some(max) if value.encode_utf16().count() > max => split_utf16(value, max),
        _ => Vec::new(),
    };
    // Stage in the inactive slot. The manifest is the commit point.
    let alternate = !old_slot;
    let prefix = if alternate { ALTERNATE_PREFIX } else { MANIFEST_PREFIX };
    let head = if parts.is_empty() { value.to_string() } else { format!("{prefix}{}", parts.len()) };
    let staging = || -> keyring::Result<()> {
        for (i, part) in parts.iter().enumerate() {
            entry(service, &chunk_user(user, i + 1, alternate))?.set_password(part)?;
        }
        entry(service, user)?.set_password(&head)
    };
    if let Err(e) = staging() {
        let _ = delete_chunks(service, user, alternate, parts.len());
        return Err(e);
    }
    let _ = delete_chunks(service, user, old_slot, previous);
    Ok(())
}

pub fn delete(service: &str, user: &str) -> keyring::Result<()> {
    let (previous, old_slot) = stored_chunks(service, user)?;
    entry(service, user)?.delete_credential()?;
    delete_chunks(service, user, old_slot, previous)
}

#[cfg(test)]
mod tests {
    use super::{manifest_count, split_utf16, MANIFEST_PREFIX};

    #[test]
    fn splits_long_values_without_breaking_characters() {
        let value = format!("{}é😀{}", "a".repeat(1199), "b".repeat(2500));
        let parts = split_utf16(&value, 1200);
        assert!(parts.iter().all(|p| p.encode_utf16().count() <= 1200));
        assert_eq!(parts.concat(), value);
        assert_eq!(parts[0], format!("{}é", "a".repeat(1199)));
    }

    #[test]
    fn short_values_stay_whole() {
        assert_eq!(split_utf16("session", 1200), vec!["session"]);
    }

    #[test]
    fn only_a_well_formed_manifest_counts() {
        assert_eq!(manifest_count(&format!("{MANIFEST_PREFIX}3")), Some(3));
        assert_eq!(manifest_count("vayra-chunked:v2:3"), Some(3));
        assert_ne!(super::chunk_user("test", 1, true), super::chunk_user("test", 1, false));
        assert_eq!(manifest_count(&format!("{MANIFEST_PREFIX}0")), None);
        assert_eq!(manifest_count(&format!("{MANIFEST_PREFIX}x")), None);
        assert_eq!(manifest_count("{\"access_token\":\"…\"}"), None);
    }
}
