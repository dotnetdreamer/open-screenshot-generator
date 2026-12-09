//! An App Store web page (`apps.apple.com/<cc>/app/id<id>`) for Growth's
//! Competitors (src/lib/growth/appStorePage.ts), fetched here rather than
//! through tauri-plugin-http.
//!
//! The HTTP plugin adds an `Origin` header to every request a page makes, and
//! apps.apple.com refuses a request that carries one: measured on 2026-12-04
//! with reqwest (the plugin's own client) on 20 pages that were not in Apple's
//! cache, every request with `Origin: tauri://localhost` got 403 and 22 bytes,
//! whatever the TLS stack, the HTTP version, the user agent or the `Accept`
//! header, and every request without it got the page (or 404 for an app that
//! does not exist). A page Apple's CDN had cached answered either way, which is
//! why a quick test can pass and the app still fail. The plugin drops `Origin`
//! only with its `unsafe-headers` feature, which would let page scripts set
//! restricted headers on every request, so this command asks for the one kind
//! of address that needs it, without `Origin`, and nothing else.
//!
//! Editor windows only. The page text comes back as it is; reading it is the
//! page's job.

use serde::Serialize;
use std::sync::OnceLock;
use std::time::Duration;
use tauri::Runtime;

/// A page is about 0.8 MB; anything past this is not an App Store page.
const MAX_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug, Serialize)]
pub struct StorePageAnswer {
    pub status: u16,
    /// The page's HTML when `status` is 200, else empty.
    pub body: String,
}

/// Whether `url` is an App Store app page this command may fetch:
/// `https://apps.apple.com/<two letter country>/app/[<name>/]id<digits>`,
/// with no user, port, query or fragment.
pub fn is_app_store_page(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://apps.apple.com/") else {
        return false;
    };
    let parts: Vec<&str> = rest.split('/').collect();
    let country_ok = |part: &str| part.len() == 2 && part.chars().all(|c| c.is_ascii_lowercase());
    let id_ok = |part: &str| {
        part.strip_prefix("id")
            .is_some_and(|digits| !digits.is_empty() && digits.len() <= 12 && digits.chars().all(|c| c.is_ascii_digit()))
    };
    let name_ok = |part: &str| {
        part.len() <= 200
            && part.chars().any(|c| c.is_ascii_alphanumeric())
            && part.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '%' || c == '.' || c == '_')
    };
    match parts.as_slice() {
        [country, "app", id] => country_ok(country) && id_ok(id),
        [country, "app", name, id] => country_ok(country) && name_ok(name) && id_ok(id),
        _ => false,
    }
}

fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(45))
            .user_agent(concat!("OpenScreenshotGenerator/", env!("CARGO_PKG_VERSION")))
            // The short address answers with a redirect to the one with the app's name in it.
            .redirect(reqwest::redirect::Policy::custom(|attempt| {
                if attempt.previous().len() >= 3 || !is_app_store_page(attempt.url().as_str()) {
                    attempt.stop()
                } else {
                    attempt.follow()
                }
            }))
            .build()
            .unwrap_or_default()
    })
}

#[tauri::command]
pub async fn abs_app_store_page<R: Runtime>(window: tauri::Window<R>, url: String) -> Result<StorePageAnswer, String> {
    if !crate::settings::is_editor_window(window.label()) {
        return Err("Only an editor window can read App Store pages".into());
    }
    if !is_app_store_page(&url) {
        return Err("That is not an App Store app page".into());
    }
    let response = client()
        .get(&url)
        .header(reqwest::header::ACCEPT, "text/html,application/xhtml+xml")
        .send()
        .await
        .map_err(|error| format!("The App Store page could not be reached: {error}"))?;
    let status = response.status().as_u16();
    if status != 200 {
        return Ok(StorePageAnswer { status, body: String::new() });
    }
    if response.content_length().is_some_and(|length| length as usize > MAX_BYTES) {
        return Err("The App Store page was larger than an App Store page can be".into());
    }
    let bytes = response.bytes().await.map_err(|error| format!("The App Store page stopped halfway: {error}"))?;
    if bytes.len() > MAX_BYTES {
        return Err("The App Store page was larger than an App Store page can be".into());
    }
    Ok(StorePageAnswer { status, body: String::from_utf8_lossy(&bytes).into_owned() })
}

/// The page at `url` through this file's client, for the live test below.
#[cfg(test)]
async fn fetch_for_test(url: &str) -> (u16, String) {
    let response = client()
        .get(url)
        .header(reqwest::header::ACCEPT, "text/html,application/xhtml+xml")
        .send()
        .await
        .expect("the App Store answers");
    let status = response.status().as_u16();
    (status, response.text().await.unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::{fetch_for_test, is_app_store_page};

    /// Asks apps.apple.com itself, so it is left out of `cargo test`; run it with
    /// `cargo test --lib store_page -- --ignored`. Ran on 2026-12-04: both passed.
    #[tokio::test]
    #[ignore]
    async fn the_live_app_store_answers_this_client() {
        let (status, body) = fetch_for_test("https://apps.apple.com/ie/app/id993090598").await;
        assert_eq!(status, 200, "a page outside Apple's cache, through the short address and its redirect");
        assert!(body.contains("serialized-server-data"), "the page with its data");
        let (missing, _) = fetch_for_test("https://apps.apple.com/us/app/id1").await;
        assert_eq!(missing, 404);
    }

    #[test]
    fn only_app_store_app_pages_are_fetched() {
        assert!(is_app_store_page("https://apps.apple.com/us/app/id993090598"));
        assert!(is_app_store_page("https://apps.apple.com/gb/app/ludo-king/id993090598"));
        assert!(is_app_store_page("https://apps.apple.com/us/app/pok%C3%A9mon-go/id1094591345"));
        assert!(!is_app_store_page("http://apps.apple.com/us/app/id993090598"));
        assert!(!is_app_store_page("https://apps.apple.com.evil.example/us/app/id993090598"));
        assert!(!is_app_store_page("https://apps.apple.com/us/app/id993090598?x=1"));
        assert!(!is_app_store_page("https://apps.apple.com/us/app/id993090598#top"));
        assert!(!is_app_store_page("https://apps.apple.com/US/app/id993090598"));
        assert!(!is_app_store_page("https://apps.apple.com/us/charts/iphone/top-free-apps/36"));
        assert!(!is_app_store_page("https://apps.apple.com/us/app/idabc"));
        assert!(!is_app_store_page("https://apps.apple.com/us/app/../../id1"));
        assert!(!is_app_store_page("https://apps.apple.com/us/app/../id1"));
        assert!(!is_app_store_page("https://user@apps.apple.com/us/app/id1"));
        assert!(!is_app_store_page("https://apps.apple.com:444/us/app/id1"));
    }
}
