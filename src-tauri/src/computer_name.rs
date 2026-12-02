//! The computer's own name, for telling a person's computers apart.
//!
//! Social's sync names the computer that sends a workspace's posts ("Posts go
//! out from Sam's MacBook Pro"), and on two Macs "Mac, desktop app" names
//! both. On a Mac this is the Computer Name from Sharing settings, which the
//! person chose; elsewhere, and when that can't be read, the host name, made
//! readable. Neither asks the network.

/// The computer's name, or None when the system gives nothing useful.
#[tauri::command]
pub fn abs_computer_name() -> Option<String> {
    #[cfg(target_os = "macos")]
    if let Some(name) = mac_computer_name() {
        return tidy(&name);
    }
    readable(&host_name()?)
}

/// A host name as people read it. On Windows it is COMPUTERNAME, the name
/// Windows shows in its own settings, hyphens and all, so it stays as it is.
/// Elsewhere it is a network name, "macbookpro.home" or
/// "Sams-MacBook-Pro.local": the part before the network's, hyphens as spaces.
fn readable(host: &str) -> Option<String> {
    if cfg!(windows) {
        return tidy(host);
    }
    tidy(&host.split('.').next().unwrap_or("").replace('-', " "))
}

fn tidy(name: &str) -> Option<String> {
    let name = name.trim();
    if name.is_empty() || name.eq_ignore_ascii_case("localhost") {
        return None;
    }
    Some(name.chars().take(60).collect())
}

#[cfg(target_os = "macos")]
fn mac_computer_name() -> Option<String> {
    use objc2::rc::Retained;
    use objc2_foundation::NSString;
    use std::ffi::c_void;

    #[link(name = "SystemConfiguration", kind = "framework")]
    extern "C" {
        fn SCDynamicStoreCopyComputerName(store: *const c_void, encoding: *mut u32) -> *mut NSString;
    }
    // SAFETY: a null store asks the system's own, and a null encoding is allowed. The answer is a CFString we
    // own (a Copy function), toll-free bridged to NSString, or null; Retained takes that ownership.
    let name = unsafe { Retained::from_raw(SCDynamicStoreCopyComputerName(std::ptr::null(), std::ptr::null_mut())) }?;
    Some(name.to_string())
}

#[cfg(unix)]
fn host_name() -> Option<String> {
    let mut buffer = [0u8; 256];
    // SAFETY: the buffer is valid for its whole length, and gethostname writes at most that many bytes.
    let result = unsafe { libc::gethostname(buffer.as_mut_ptr().cast(), buffer.len()) };
    if result != 0 {
        return None;
    }
    let end = buffer.iter().position(|&byte| byte == 0).unwrap_or(buffer.len());
    String::from_utf8(buffer[..end].to_vec()).ok()
}

#[cfg(windows)]
fn host_name() -> Option<String> {
    std::env::var("COMPUTERNAME").ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_host_name_reads_as_the_system_shows_it() {
        if cfg!(windows) {
            assert_eq!(readable("DESKTOP-8ARCMDF").as_deref(), Some("DESKTOP-8ARCMDF"));
        } else {
            assert_eq!(readable("Sams-MacBook-Pro.local").as_deref(), Some("Sams MacBook Pro"));
        }
        assert_eq!(readable("  "), None);
        assert_eq!(readable("localhost"), None);
    }
}
