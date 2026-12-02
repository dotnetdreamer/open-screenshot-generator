//! Social's windows on the networks' own websites.
//!
//! An account connected by signing in on the network's site (every network
//! but Bluesky, whose app password is a sign-in already) gets
//! a browser profile of its own: a data folder under the app's local data on
//! Windows and Linux, and on macOS 14 and later a WebKit data store named by
//! the profile. Older macOS has no stores of its own to give, so there every
//! profile is the app's shared one. The person signs in once, in a window of
//! the app that shows the site, and the sign-in stays in that profile. When a
//! post is due, the app opens the same profile in a hidden window and posts
//! there, the way the person would.
//!
//! The site runs as it would in any browser. Nothing is injected into its
//! pages and nothing of theirs is changed: sites watch for that, and treat a
//! page whose scripts were tampered with as a robot. So:
//! - Whether the person is signed in comes from the window's cookies, read
//!   through the browser's own API, while nothing at all runs in the page.
//! - The app reads a page with reader.js (built from src/lib/social/web/
//!   reader.ts), which only looks. On Windows it runs in a script world of its
//!   own that shares the page's elements and none of its scripts.
//! - The app acts through the browser's own input, on Windows by the WebView2
//!   DevTools Protocol, from Rust and never from the page: a click is a mouse
//!   press, words go in as typed, files go into the site's own file box. The
//!   macOS and Linux windows can sign in and be read, and can't act yet.
//!
//! The site itself can call no command: no capability names these windows,
//! and Tauri refuses every command from a remote origin that none covers. A
//! window goes only where its network's site goes: the site, and the sign-in
//! pages and puzzles its login passes through. A download is refused.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::ipc::{InvokeBody, Request};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Emitter, Manager, Runtime, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};

/// Every window here is labelled this and its profile.
pub const LABEL_PREFIX: &str = "social-web-";

/// What Rust tells the window that opened one. Must match SOCIAL_WEB_EVENT in
/// src/lib/social/web/window.ts.
const EVENT: &str = "abs-social-web";

/// The page reader, bundled by `npm run build:social-web` (which
/// `build:assistant-agent` runs too). It defines `osgReader`.
const READER_JS: &str = include_str!("../social-web/reader.js");

/// The largest question or list of actions the editor may send.
const MAX_REQUEST: usize = 256 * 1024;
/// The largest answer: a page of posts read back for Analytics.
const MAX_ANSWER: usize = 4 * 1024 * 1024;
/// One read or one browser call; covers a page that is busy or between documents.
const CALL_TIMEOUT: Duration = Duration::from_secs(20);
/// The largest file staged for a post: X takes videos up to 512 MB.
const MAX_STAGED: usize = 600 * 1024 * 1024;

/// Safari's own words for the engine the macOS window runs, as in
/// growth_browser.rs: sites that check the browser turn away a WKWebView
/// that does not name Safari.
#[cfg(target_os = "macos")]
const SAFARI_USER_AGENT: &str =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";

/// How a site's cookie holds the signed-in account's id.
#[derive(Clone, Copy)]
enum IdForm {
    /// X's twid: "u=123", quoted and escaped as the site keeps it.
    Twid,
    /// The id and nothing else (Facebook's c_user, Instagram's ds_user_id).
    Digits,
    /// The id, then a colon and a session of its own (TikTok's multi_sids):
    /// only the id is read, and the session never leaves Rust.
    BeforeColon,
}

/// A network's site: where its windows may go, the sign-in pages that may
/// open in a window of their own (Google's and Apple's buttons do), and the
/// cookies that say who is signed in.
struct Site {
    network: &'static str,
    /// Where a window starts or is sent.
    home: &'static [&'static str],
    /// What its pages and frames may load.
    domains: &'static [&'static str],
    popups: &'static [&'static str],
    /// The address its sign-in cookies are read for.
    cookie_url: &'static str,
    /// Set only while someone is signed in.
    session_cookie: &'static str,
    /// The value the session cookie has while someone is signed in, when the
    /// site keeps it signed out too (Pinterest's _auth is "0" then).
    session_value: Option<&'static str>,
    /// The cookie that holds the signed-in account's id, when the site keeps one.
    user_cookie: Option<(&'static str, IdForm)>,
}

/// The sign-in buttons sites offer, which open the provider's page in a window
/// of its own, and the puzzles they show before letting someone in.
const GOOGLE: &[&str] = &["google.com", "gstatic.com", "googleapis.com", "googleusercontent.com", "recaptcha.net"];
const APPLE: &[&str] = &["apple.com", "cdn-apple.com"];
const PUZZLES: &[&str] = &["arkoselabs.com", "funcaptcha.com", "hcaptcha.com", "challenges.cloudflare.com"];
const SIGN_IN_POPUPS: &[&str] = &["accounts.google.com", "appleid.apple.com"];

/// Pinterest moves people to the site for their country.
const PINTEREST_HOMES: &[&str] = &[
    "pinterest.com", "pinterest.co.uk", "pinterest.de", "pinterest.fr", "pinterest.es", "pinterest.it", "pinterest.nl",
    "pinterest.ca", "pinterest.com.au", "pinterest.nz", "pinterest.ie", "pinterest.at", "pinterest.ch", "pinterest.se",
    "pinterest.dk", "pinterest.pt", "pinterest.com.mx", "pinterest.cl", "pinterest.jp", "pinterest.co.kr", "pinterest.ph",
    "pinterest.in", "pinterest.co.in",
];

const SITES: &[Site] = &[
    Site {
        network: "x",
        home: &["x.com", "twitter.com"],
        domains: &["x.com", "twitter.com", "twimg.com", "t.co", "pscp.tv", "periscope.tv"],
        popups: SIGN_IN_POPUPS,
        cookie_url: "https://x.com/",
        session_cookie: "auth_token",
        session_value: None,
        user_cookie: Some(("twid", IdForm::Twid)),
    },
    Site {
        network: "linkedin",
        home: &["linkedin.com"],
        domains: &["linkedin.com", "licdn.com", "lnkd.in"],
        popups: SIGN_IN_POPUPS,
        cookie_url: "https://www.linkedin.com/",
        session_cookie: "li_at",
        session_value: None,
        // No cookie names the member: linkedin.com/in/me says who it is.
        user_cookie: None,
    },
    Site {
        network: "facebook",
        home: &["facebook.com"],
        domains: &["facebook.com", "fbcdn.net", "facebook.net", "fb.com", "fb.me", "fbsbx.com"],
        popups: &[],
        cookie_url: "https://www.facebook.com/",
        session_cookie: "xs",
        session_value: None,
        user_cookie: Some(("c_user", IdForm::Digits)),
    },
    Site {
        network: "instagram",
        home: &["instagram.com"],
        // "Log in with Facebook" goes through facebook.com.
        domains: &["instagram.com", "cdninstagram.com", "fbcdn.net", "facebook.com", "facebook.net", "fb.com", "fbsbx.com"],
        popups: &[],
        cookie_url: "https://www.instagram.com/",
        session_cookie: "sessionid",
        session_value: None,
        user_cookie: Some(("ds_user_id", IdForm::Digits)),
    },
    Site {
        network: "threads",
        home: &["threads.com", "threads.net"],
        // Threads signs in with an Instagram account.
        domains: &["threads.com", "threads.net", "instagram.com", "cdninstagram.com", "fbcdn.net", "facebook.com", "facebook.net", "fb.com", "fbsbx.com"],
        popups: &[],
        cookie_url: "https://www.threads.com/",
        session_cookie: "sessionid",
        session_value: None,
        user_cookie: Some(("ds_user_id", IdForm::Digits)),
    },
    Site {
        network: "tiktok",
        home: &["tiktok.com"],
        domains: &[
            "tiktok.com", "tiktokv.com", "tiktokv.us", "tiktokv.eu", "tiktokw.us", "tiktokw.eu", "tiktokcdn.com", "tiktokcdn-us.com",
            "tiktokcdn-eu.com", "ttwstatic.com", "byteoversea.com", "ibytedtos.com", "ibyteimg.com", "muscdn.com", "bytegecko.com",
            // Its "Continue with" buttons.
            "facebook.com", "x.com", "twitter.com",
        ],
        popups: &["accounts.google.com", "appleid.apple.com", "www.facebook.com", "x.com", "twitter.com", "api.twitter.com"],
        cookie_url: "https://www.tiktok.com/",
        session_cookie: "sessionid",
        session_value: None,
        user_cookie: Some(("multi_sids", IdForm::BeforeColon)),
    },
    Site {
        network: "youtube",
        home: &["youtube.com"],
        // Signing in is Google's: accounts.google.com and back through accounts.youtube.com.
        domains: &["youtube.com", "youtu.be", "ytimg.com", "ggpht.com", "googlevideo.com", "youtube-nocookie.com"],
        popups: &[],
        cookie_url: "https://www.youtube.com/",
        session_cookie: "SID",
        session_value: None,
        // No cookie names the channel: YouTube Studio's address does.
        user_cookie: None,
    },
    Site {
        network: "pinterest",
        home: PINTEREST_HOMES,
        domains: &[
            "pinterest.com", "pinterest.co.uk", "pinterest.de", "pinterest.fr", "pinterest.es", "pinterest.it", "pinterest.nl",
            "pinterest.ca", "pinterest.com.au", "pinterest.nz", "pinterest.ie", "pinterest.at", "pinterest.ch", "pinterest.se",
            "pinterest.dk", "pinterest.pt", "pinterest.com.mx", "pinterest.cl", "pinterest.jp", "pinterest.co.kr", "pinterest.ph",
            "pinterest.in", "pinterest.co.in", "pinimg.com", "pin.it", "facebook.com",
        ],
        popups: &["accounts.google.com", "appleid.apple.com", "www.facebook.com"],
        cookie_url: "https://www.pinterest.com/",
        // _auth is "1" while someone is signed in and "0" otherwise.
        session_cookie: "_auth",
        session_value: Some("1"),
        user_cookie: None,
    },
];

/// Domains every site's window may load besides its own: the sign-in buttons
/// and the puzzles sites show at sign-in.
fn shared_domain(host: &str) -> bool {
    host_in(host, GOOGLE) || host_in(host, APPLE) || host_in(host, PUZZLES)
}

#[derive(Default)]
pub struct SocialWebState {
    /// Each open profile's window, by profile: the editor window that opened
    /// it, which hears its events.
    owners: Mutex<HashMap<String, String>>,
    /// The reader's own script world in each window, by profile: the page's
    /// frame and the world's id, made again when the page changes.
    #[cfg_attr(not(windows), allow(dead_code))]
    worlds: Mutex<HashMap<String, (String, i64)>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebInfo {
    open: bool,
    visible: bool,
    url: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SignedIn {
    signed_in: bool,
    user_id: String,
}

/// A profile is 32 lower-case hex digits, the 16 bytes a macOS data store is named by.
fn valid_profile(profile: &str) -> bool {
    profile.len() == 32 && profile.bytes().all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn label(profile: &str) -> String {
    format!("{LABEL_PREFIX}{profile}")
}

fn site_of(network: &str) -> Result<&'static Site, String> {
    SITES
        .iter()
        .find(|site| site.network == network)
        .ok_or_else(|| "That network can't be signed in to here yet".to_string())
}

fn host_in(host: &str, domains: &[&str]) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    domains
        .iter()
        .any(|domain| host == *domain || host.ends_with(&format!(".{domain}")))
}

/// Whether a window of `site` may load `url`, as a page or a frame. Blank
/// frames and the page's own blob: frames are the page's.
fn may_load(site: &Site, url: &Url) -> bool {
    match url.scheme() {
        "about" | "blob" => true,
        "https" => url
            .host_str()
            .map(|host| host_in(host, site.domains) || shared_domain(host))
            .unwrap_or(false),
        _ => false,
    }
}

/// Where a window starts or is sent: the site itself, never a sign-in helper.
fn may_open(site: &Site, url: &Url) -> bool {
    url.scheme() == "https" && url.host_str().map(|host| host_in(host, site.home)).unwrap_or(false)
}

#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
fn store_id(profile: &str) -> [u8; 16] {
    let mut bytes = [0u8; 16];
    for (index, byte) in bytes.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&profile[index * 2..index * 2 + 2], 16).unwrap_or(0);
    }
    bytes
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
fn profile_dir<R: Runtime>(app: &AppHandle<R>, profile: &str) -> Result<PathBuf, String> {
    let base = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    Ok(base.join("social-web").join(profile))
}

/// Where a post's files wait for the site's file box, one folder per profile.
fn staging_dir<R: Runtime>(app: &AppHandle<R>, profile: &str) -> Result<PathBuf, String> {
    let base = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    Ok(base.join("social-web-files").join(profile))
}

/// The account id in a site's cookie, read the way the site keeps it. Only
/// digits come back, so nothing else the cookie holds ever leaves Rust.
fn user_id_in(value: &str, form: IdForm) -> String {
    let decoded = value
        .replace("%3D", "=")
        .replace("%3d", "=")
        .replace("%3A", ":")
        .replace("%3a", ":")
        .replace('"', "");
    let digits = |text: &str| text.chars().take_while(|c| c.is_ascii_digit()).collect::<String>();
    let id = match form {
        IdForm::Twid => decoded.split("u=").nth(1).map(digits).unwrap_or_default(),
        IdForm::Digits => {
            let trimmed = decoded.trim();
            if trimmed.chars().all(|c| c.is_ascii_digit()) {
                trimmed.to_string()
            } else {
                String::new()
            }
        }
        IdForm::BeforeColon => decoded
            .split(':')
            .next()
            .filter(|first| first.chars().all(|c| c.is_ascii_digit()))
            .map(str::to_string)
            .unwrap_or_default(),
    };
    if id.is_empty() || id.len() > 24 {
        String::new()
    } else {
        id
    }
}

/// A staged file's name: plain letters, digits, dots, dashes and underscores, with its type's extension.
fn valid_file_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 80
        && !name.starts_with('.')
        && name.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_'))
}

fn guard<R: Runtime>(window: &tauri::Window<R>, webview: &tauri::Webview<R>) -> Result<(), String> {
    // The window's own page, never a webview inside it.
    if crate::settings::is_editor_window(window.label()) && webview.label() == window.label() {
        Ok(())
    } else {
        Err("Only the editor window can use Social's sign-in windows".into())
    }
}

fn checked(profile: &str) -> Result<(), String> {
    if valid_profile(profile) {
        Ok(())
    } else {
        Err("That sign-in profile is not one of the app's".into())
    }
}

fn window_of<R: Runtime>(app: &AppHandle<R>, profile: &str) -> Result<tauri::WebviewWindow<R>, String> {
    app.get_webview_window(&label(profile))
        .ok_or_else(|| "The sign-in window is closed".to_string())
}

fn send<R: Runtime>(app: &AppHandle<R>, profile: &str, payload: Value) {
    let owner = app.state::<SocialWebState>().owners.lock().unwrap().get(profile).cloned();
    if let Some(owner) = owner {
        let _ = app.emit_to(owner.as_str(), EVENT, payload);
    }
}

fn build<R: Runtime>(app: &AppHandle<R>, profile: &str, site: &'static Site, url: Url, show: bool, title: &str) -> Result<tauri::WebviewWindow<R>, String> {
    let on_navigation = app.clone();
    let navigation_profile = profile.to_string();
    let on_popup = app.clone();
    let popup_profile = profile.to_string();
    let on_load = app.clone();
    let load_profile = profile.to_string();
    let builder = WebviewWindowBuilder::new(app, label(profile), WebviewUrl::External(url))
        .title(title)
        .inner_size(1000.0, 760.0)
        .min_inner_size(420.0, 520.0)
        .center()
        .visible(show)
        .focused(show)
        .skip_taskbar(!show)
        .on_navigation(move |url| {
            let allowed = may_load(site, url);
            if !allowed {
                send(&on_navigation, &navigation_profile, json!({ "type": "blocked", "profile": navigation_profile, "url": url.as_str() }));
            }
            allowed
        })
        .on_new_window(move |url, _features| {
            // Google's and Apple's sign-in buttons open their page in a window of its own.
            if url.scheme() == "https" && url.host_str().map(|host| host_in(host, site.popups)).unwrap_or(false) {
                return NewWindowResponse::Allow;
            }
            send(&on_popup, &popup_profile, json!({ "type": "blocked", "profile": popup_profile, "url": url.as_str() }));
            NewWindowResponse::Deny
        })
        .on_page_load(move |_webview, payload| {
            let phase = match payload.event() {
                tauri::webview::PageLoadEvent::Started => "started",
                tauri::webview::PageLoadEvent::Finished => "finished",
            };
            send(&on_load, &load_profile, json!({ "type": "page", "profile": load_profile, "phase": phase, "url": payload.url().as_str() }));
        })
        .on_download(|_webview, _event| false);
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    let builder = builder.data_directory(profile_dir(app, profile)?);
    #[cfg(target_os = "macos")]
    let builder = builder
        .data_store_identifier(store_id(profile))
        .user_agent(SAFARI_USER_AGENT)
        // A hidden window still posts on time (macOS 14 and later).
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled);
    let window = builder.build().map_err(|e| e.to_string())?;

    let handle = app.clone();
    let closed_profile = profile.to_string();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            send(&handle, &closed_profile, json!({ "type": "closed", "profile": closed_profile }));
            let state = handle.state::<SocialWebState>();
            state.owners.lock().unwrap().remove(&closed_profile);
            state.worlds.lock().unwrap().remove(&closed_profile);
        }
    });
    Ok(window)
}

fn reveal<R: Runtime>(window: &tauri::WebviewWindow<R>) {
    let _ = window.set_skip_taskbar(false);
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

/// Open a profile's window at `url`, or send the one already open there.
/// `show` puts it in front of the person, to sign in or to look; without it a
/// new window starts hidden, and one already open stays as it is.
///
/// Async, as every command that makes a window: a synchronous one runs on the
/// main thread, and building a window there deadlocks on Windows.
#[tauri::command]
pub async fn abs_social_web_open<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    webview: tauri::Webview<R>,
    profile: String,
    network: String,
    url: String,
    show: bool,
    title: String,
) -> Result<(), String> {
    guard(&window, &webview)?;
    checked(&profile)?;
    let site = site_of(&network)?;
    let url: Url = url.parse().map_err(|_| "That is not a web address".to_string())?;
    if !may_open(site, &url) {
        return Err(format!("This window only opens {}", site.home[0]));
    }
    let title: String = title.chars().filter(|c| !c.is_control()).take(80).collect();
    app.state::<SocialWebState>()
        .owners
        .lock()
        .unwrap()
        .insert(profile.clone(), window.label().to_string());
    if let Some(existing) = app.get_webview_window(&label(&profile)) {
        existing.navigate(url).map_err(|e| e.to_string())?;
        if !title.is_empty() {
            let _ = existing.set_title(&title);
        }
        if show {
            reveal(&existing);
        }
        return Ok(());
    }
    match build(&app, &profile, site, url, show, &title) {
        Ok(_) => Ok(()),
        Err(error) => {
            app.state::<SocialWebState>().owners.lock().unwrap().remove(&profile);
            Err(error)
        }
    }
}

/// Whether the window's profile is signed in to its site, and as whom, from
/// its cookies. Nothing runs in the page.
#[tauri::command]
pub async fn abs_social_web_signed_in<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    webview: tauri::Webview<R>,
    profile: String,
    network: String,
) -> Result<SignedIn, String> {
    guard(&window, &webview)?;
    checked(&profile)?;
    let site = site_of(&network)?;
    let target = window_of(&app, &profile)?;
    let url: Url = site.cookie_url.parse().map_err(|_| "bad cookie address".to_string())?;
    let cookies = target.cookies_for_url(url).map_err(|e| e.to_string())?;
    let session = cookies.iter().any(|cookie| {
        cookie.name() == site.session_cookie
            && !cookie.value().is_empty()
            && site.session_value.map(|wanted| cookie.value() == wanted).unwrap_or(true)
    });
    let user_id = site
        .user_cookie
        .and_then(|(name, form)| {
            cookies
                .iter()
                .find(|cookie| cookie.name() == name)
                .map(|cookie| user_id_in(cookie.value(), form))
        })
        .unwrap_or_default();
    Ok(SignedIn { signed_in: session, user_id })
}

/// The reader, wrapped so it leaves nothing behind wherever it runs, answering
/// `query` (a JSON object) with a string of JSON.
fn reader_script(query: &str) -> String {
    format!("(function(){{var osgReader;{READER_JS}\n;return JSON.stringify(osgReader.read({query}));}})()")
}

/// What the reader says about the page in a profile's window (`query` is a
/// JSON object, reader.ts's ReadQuery). Empty while the page is between
/// documents.
#[tauri::command]
pub async fn abs_social_web_read<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    webview: tauri::Webview<R>,
    profile: String,
    query: String,
) -> Result<String, String> {
    guard(&window, &webview)?;
    checked(&profile)?;
    let target = window_of(&app, &profile)?;
    if query.len() > MAX_REQUEST {
        return Err("That question is too long for the page".into());
    }
    // Parsed and written again, so what reaches the page is a JSON object and never a script.
    let parsed: Value = serde_json::from_str(&query).map_err(|_| "That question is not JSON".to_string())?;
    if !parsed.is_object() {
        return Err("That question is not JSON".into());
    }
    let script = reader_script(&serde_json::to_string(&parsed).map_err(|e| e.to_string())?);
    let answer = read_page(app.clone(), profile, target, script).await?;
    if answer.len() > MAX_ANSWER {
        return Err("The page answered with too much text".into());
    }
    Ok(answer)
}

/// Things done in the page through the browser's own input (`actions` is a
/// JSON array of protocol.ts's WebAction), one after another. Windows only
/// for now.
#[tauri::command]
pub async fn abs_social_web_act<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    webview: tauri::Webview<R>,
    profile: String,
    actions: String,
) -> Result<(), String> {
    guard(&window, &webview)?;
    checked(&profile)?;
    let target = window_of(&app, &profile)?;
    if actions.len() > MAX_REQUEST {
        return Err("Too much to do at once".into());
    }
    let list: Vec<Value> = serde_json::from_str(&actions).map_err(|_| "Those actions are not JSON".to_string())?;
    let staged = staging_dir(&app, &profile)?;
    act(target, list, staged).await
}

/// Keeps one file of a post where the site's file box can take it from. The
/// bytes are Tauri's raw IPC body; the profile and a plain file name come in
/// the x-osg-profile and x-osg-name headers. Answers with the file's path.
#[tauri::command]
pub async fn abs_social_web_stage(
    app: AppHandle,
    window: tauri::Window,
    webview: tauri::Webview,
    request: Request<'_>,
) -> Result<String, String> {
    guard(&window, &webview)?;
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .map(str::to_string)
            .ok_or_else(|| format!("the file is missing {name}"))
    };
    let profile = header("x-osg-profile")?;
    checked(&profile)?;
    let name = header("x-osg-name")?;
    if !valid_file_name(&name) {
        return Err("That file name can't be used".into());
    }
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("The file came without its bytes".into());
    };
    if bytes.len() > MAX_STAGED {
        return Err("That file is too big to post".into());
    }
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let dir = staging_dir(&app, &profile)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("{}-{name}", NEXT.fetch_add(1, Ordering::Relaxed)));
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// Deletes the files staged for a profile's posts.
#[tauri::command]
pub async fn abs_social_web_unstage<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    webview: tauri::Webview<R>,
    profile: String,
) -> Result<(), String> {
    guard(&window, &webview)?;
    checked(&profile)?;
    let dir = staging_dir(&app, &profile)?;
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// A picture of the page in a profile's window, as a PNG data URL, taken by
/// the browser itself (nothing runs in the page). For seeing what the site
/// showed when something didn't go through. Windows only for now.
#[tauri::command]
pub async fn abs_social_web_capture<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    webview: tauri::Webview<R>,
    profile: String,
) -> Result<String, String> {
    guard(&window, &webview)?;
    checked(&profile)?;
    let target = window_of(&app, &profile)?;
    crate::web_session::capture_webview_png(target.as_ref()).await
}

/// Put a profile's window in front of the person, or hide it again.
#[tauri::command]
pub async fn abs_social_web_show<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    webview: tauri::Webview<R>,
    profile: String,
    show: bool,
) -> Result<(), String> {
    guard(&window, &webview)?;
    checked(&profile)?;
    let target = window_of(&app, &profile)?;
    if show {
        reveal(&target);
        Ok(())
    } else {
        target.hide().map_err(|e| e.to_string())
    }
}

/// Whether a profile's window is open, on screen, and at which page.
#[tauri::command]
pub async fn abs_social_web_info<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    webview: tauri::Webview<R>,
    profile: String,
) -> Result<WebInfo, String> {
    guard(&window, &webview)?;
    checked(&profile)?;
    Ok(match app.get_webview_window(&label(&profile)) {
        Some(target) => WebInfo {
            open: true,
            visible: target.is_visible().unwrap_or(false),
            url: target.url().ok().map(|url| url.to_string()),
        },
        None => WebInfo { open: false, visible: false, url: None },
    })
}

/// Close a profile's window. Its sign-in stays in the profile.
#[tauri::command]
pub async fn abs_social_web_close<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    webview: tauri::Webview<R>,
    profile: String,
) -> Result<(), String> {
    guard(&window, &webview)?;
    checked(&profile)?;
    if let Some(target) = app.get_webview_window(&label(&profile)) {
        target.destroy().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Sign a profile out for good: its window closes and everything the site
/// kept in it (the sign-in, the cache) is deleted, with any files staged for it.
#[tauri::command]
pub async fn abs_social_web_forget<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    webview: tauri::Webview<R>,
    profile: String,
) -> Result<(), String> {
    guard(&window, &webview)?;
    checked(&profile)?;
    if let Some(target) = app.get_webview_window(&label(&profile)) {
        let _ = target.clear_all_browsing_data();
        let _ = target.destroy();
    }
    if let Ok(dir) = staging_dir(&app, &profile) {
        let _ = std::fs::remove_dir_all(dir);
    }
    delete_profile(&app, &profile).await
}

#[cfg(target_os = "macos")]
async fn delete_profile<R: Runtime>(app: &AppHandle<R>, profile: &str) -> Result<(), String> {
    // A store still in use can't go; the window above is closing, so a second
    // try a moment later finds it free.
    let id = store_id(profile);
    if app.remove_data_store(id).await.is_err() {
        let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(Duration::from_millis(1500))).await;
        let _ = app.remove_data_store(id).await;
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
async fn delete_profile<R: Runtime>(app: &AppHandle<R>, profile: &str) -> Result<(), String> {
    let dir = profile_dir(app, profile)?;
    // WebView2 lets go of the folder a moment after its last window closes,
    // when its browser process ends.
    tauri::async_runtime::spawn_blocking(move || {
        for _ in 0..40 {
            if !dir.exists() || std::fs::remove_dir_all(&dir).is_ok() {
                return Ok(());
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        Err("The sign-in could not be deleted yet. The app tries again the next time it starts".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A profile's folder, or the browser's own one inside it, changed this recently: in use, or just made.
fn recently_used(dir: &Path, within: Duration) -> bool {
    [dir.to_path_buf(), dir.join("EBWebView")].iter().any(|path| {
        std::fs::metadata(path)
            .and_then(|meta| meta.modified())
            .ok()
            .and_then(|modified| modified.elapsed().ok())
            .map(|age| age < within)
            .unwrap_or(false)
    })
}

/// The profiles with a folder on this computer (Windows and Linux) that
/// nothing has used in the last ten minutes, so the app can delete the ones
/// no account uses any more without touching a sign-in in progress.
#[tauri::command]
pub async fn abs_social_web_profiles<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    webview: tauri::Webview<R>,
) -> Result<Vec<String>, String> {
    guard(&window, &webview)?;
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("social-web");
    let Ok(entries) = std::fs::read_dir(base) else {
        return Ok(Vec::new());
    };
    Ok(entries
        .flatten()
        .filter(|entry| !recently_used(&entry.path(), Duration::from_secs(10 * 60)))
        .filter_map(|entry| entry.file_name().to_str().map(str::to_string))
        .filter(|name| valid_profile(name))
        .collect())
}

/// A staged file the files action may hand the site: inside the profile's own staging folder.
fn staged_path(staged: &Path, path: &str) -> Result<String, String> {
    let file = PathBuf::from(path);
    let folder = staged.canonicalize().map_err(|_| "No files are staged for this post".to_string())?;
    let real = file.canonicalize().map_err(|_| "A staged file is missing".to_string())?;
    if real.parent() != Some(folder.as_path()) {
        return Err("Only files staged for this post can be added".into());
    }
    Ok(real.to_string_lossy().trim_start_matches(r"\\?\").to_string())
}

#[cfg(windows)]
mod devtools {
    //! The WebView2 DevTools Protocol, called from Rust: the page can't see it.

    use std::sync::mpsc;
    use std::time::Duration;

    use serde_json::Value;
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller;
    use windows::core::HSTRING;

    /// One method, waited for on this (blocking) thread while the window's
    /// thread runs it. Never call it on the window's thread.
    pub fn call<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
        let (tx, rx) = mpsc::channel::<Result<String, String>>();
        let name = method.to_string();
        let body = params.to_string();
        window
            .with_webview(move |platform| {
                if let Err(error) = unsafe { start(platform.controller(), &name, &body, tx.clone()) } {
                    let _ = tx.send(Err(error));
                }
            })
            .map_err(|e| e.to_string())?;
        let text = rx
            .recv_timeout(timeout)
            .map_err(|_| format!("The page didn't answer {method} in time"))??;
        let value: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
        // An error the protocol gives back as its answer.
        if value.get("code").is_some() && value.get("message").is_some() && value.as_object().map(|o| o.len() <= 3).unwrap_or(false) {
            return Err(format!("{method}: {}", value["message"].as_str().unwrap_or("failed")));
        }
        Ok(value)
    }

    unsafe fn start(controller: ICoreWebView2Controller, method: &str, params: &str, tx: mpsc::Sender<Result<String, String>>) -> Result<(), String> {
        let core = controller.CoreWebView2().map_err(|e| e.to_string())?;
        let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |outcome: windows::core::Result<()>, json: String| -> windows::core::Result<()> {
            let _ = tx.send(match outcome {
                Ok(()) => Ok(json),
                Err(error) => Err(if json.is_empty() { error.to_string() } else { json }),
            });
            Ok(())
        }));
        core.CallDevToolsProtocolMethod(&HSTRING::from(method), &HSTRING::from(params), &handler)
            .map_err(|e| e.to_string())
    }
}

/// Reads the page in the reader's own script world, made once per document.
#[cfg(windows)]
async fn read_page<R: Runtime>(app: AppHandle<R>, profile: String, target: tauri::WebviewWindow<R>, script: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let call = |method: &str, params: Value| devtools::call(&target, method, params, CALL_TIMEOUT);
        let tree = call("Page.getFrameTree", json!({}))?;
        let frame = tree["frameTree"]["frame"]["id"].as_str().unwrap_or_default().to_string();
        if frame.is_empty() {
            return Ok(String::new());
        }
        let state = app.state::<SocialWebState>();
        let cached = state
            .worlds
            .lock()
            .unwrap()
            .get(&profile)
            .filter(|(known, _)| *known == frame)
            .map(|(_, world)| *world);
        let evaluate = |world: i64| call("Runtime.evaluate", json!({ "expression": script, "contextId": world, "returnByValue": true }));
        let answer = match cached.map(|world| evaluate(world)) {
            Some(Ok(answer)) => answer,
            // No world yet, or the page changed under it: a new one for this document.
            _ => {
                let made = call("Page.createIsolatedWorld", json!({ "frameId": frame, "worldName": "osg-social-reader", "grantUniveralAccess": false }))?;
                let world = made["executionContextId"].as_i64().ok_or("The page has no room for the reader yet")?;
                state.worlds.lock().unwrap().insert(profile.clone(), (frame, world));
                evaluate(world)?
            }
        };
        if let Some(details) = answer.get("exceptionDetails") {
            let said = details["exception"]["description"].as_str().or(details["text"].as_str()).unwrap_or("it failed");
            return Err(format!("The page couldn't be read: {said}"));
        }
        Ok(answer["result"]["value"].as_str().unwrap_or_default().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Reads the page with the reader, which changes nothing and is wrapped so it
/// leaves nothing behind. Without the DevTools Protocol it shares the page's world.
#[cfg(not(windows))]
async fn read_page<R: Runtime>(_app: AppHandle<R>, _profile: String, target: tauri::WebviewWindow<R>, script: String) -> Result<String, String> {
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    target
        .eval_with_callback(format!("(function(){{try{{var a={script};return typeof a==='string'?a:''}}catch(e){{return ''}}}})()"), move |answer| {
            let _ = tx.send(answer);
        })
        .map_err(|e| e.to_string())?;
    let answer = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(CALL_TIMEOUT))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "The page took too long to answer".to_string())?;
    Ok(match serde_json::from_str::<Value>(&answer) {
        Ok(Value::String(text)) => text,
        _ => String::new(),
    })
}

fn number(action: &Value, key: &str) -> Result<f64, String> {
    action[key]
        .as_f64()
        .filter(|value| value.is_finite() && *value >= -100_000.0 && *value <= 100_000.0)
        .ok_or_else(|| format!("{key} is missing"))
}

/// One key, pressed and let go, as a keyboard sends it.
#[cfg(windows)]
fn key_press<R: Runtime>(target: &tauri::WebviewWindow<R>, key: &str) -> Result<(), String> {
    let (name, code, vk, text, modifiers, commands): (&str, &str, i64, &str, i64, Vec<&str>) = match key {
        "enter" => ("Enter", "Enter", 13, "\r", 0, vec![]),
        "backspace" => ("Backspace", "Backspace", 8, "", 0, vec!["deleteBackward"]),
        "escape" => ("Escape", "Escape", 27, "", 0, vec![]),
        "tab" => ("Tab", "Tab", 9, "", 0, vec![]),
        // Ctrl+A, with the editing command it stands for.
        "select-all" => ("a", "KeyA", 65, "", 2, vec!["selectAll"]),
        _ => return Err(format!("unknown key {key}")),
    };
    let call = |params: Value| devtools::call(target, "Input.dispatchKeyEvent", params, CALL_TIMEOUT);
    let down = if text.is_empty() { "rawKeyDown" } else { "keyDown" };
    let mut press = json!({ "type": down, "key": name, "code": code, "windowsVirtualKeyCode": vk, "nativeVirtualKeyCode": vk, "modifiers": modifiers, "commands": commands });
    if !text.is_empty() {
        press["text"] = json!(text);
        press["unmodifiedText"] = json!(text);
    }
    call(press)?;
    call(json!({ "type": "keyUp", "key": name, "code": code, "windowsVirtualKeyCode": vk, "nativeVirtualKeyCode": vk, "modifiers": modifiers }))?;
    Ok(())
}

#[cfg(windows)]
async fn act<R: Runtime>(target: tauri::WebviewWindow<R>, actions: Vec<Value>, staged: PathBuf) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let call = |method: &str, params: Value| devtools::call(&target, method, params, CALL_TIMEOUT);
        let pause = |ms: u64| std::thread::sleep(Duration::from_millis(ms.min(5_000)));
        // A press on a site's "Add media" never opens the system's file picker in a hidden window: while
        // the app acts, the browser hands the request to DevTools instead, and the files go in through the
        // site's file box. Afterwards the person's own clicks open the picker as usual.
        let _ = call("Page.setInterceptFileChooserDialog", json!({ "enabled": true }));
        let done = run_actions(&target, &actions, &staged, &call, &pause);
        let _ = call("Page.setInterceptFileChooserDialog", json!({ "enabled": false }));
        done
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(windows)]
fn run_actions<R: Runtime>(
    target: &tauri::WebviewWindow<R>,
    actions: &[Value],
    staged: &Path,
    call: &dyn Fn(&str, Value) -> Result<Value, String>,
    pause: &dyn Fn(u64),
) -> Result<(), String> {
    {
        for action in actions {
            match action["do"].as_str().unwrap_or_default() {
                "click" => {
                    let (x, y) = (number(action, "x")?, number(action, "y")?);
                    call("Input.dispatchMouseEvent", json!({ "type": "mouseMoved", "x": x, "y": y, "button": "none", "buttons": 0, "pointerType": "mouse" }))?;
                    pause(60);
                    call("Input.dispatchMouseEvent", json!({ "type": "mousePressed", "x": x, "y": y, "button": "left", "buttons": 1, "clickCount": 1, "pointerType": "mouse" }))?;
                    pause(70);
                    call("Input.dispatchMouseEvent", json!({ "type": "mouseReleased", "x": x, "y": y, "button": "left", "buttons": 0, "clickCount": 1, "pointerType": "mouse" }))?;
                }
                "hover" => {
                    // The pointer passing over: some sites fill a link in only then.
                    let (x, y) = (number(action, "x")?, number(action, "y")?);
                    call("Input.dispatchMouseEvent", json!({ "type": "mouseMoved", "x": x, "y": y, "button": "none", "buttons": 0, "pointerType": "mouse" }))?;
                }
                "text" => {
                    let text = action["text"].as_str().ok_or("text is missing")?;
                    for (index, line) in text.split('\n').enumerate() {
                        if index > 0 {
                            key_press(target, "enter")?;
                        }
                        if !line.is_empty() {
                            call("Input.insertText", json!({ "text": line }))?;
                        }
                    }
                }
                "key" => key_press(target, action["key"].as_str().unwrap_or_default())?,
                "files" => {
                    let selector = action["selector"].as_str().ok_or("selector is missing")?;
                    let paths = action["paths"]
                        .as_array()
                        .ok_or("paths are missing")?
                        .iter()
                        .map(|path| staged_path(staged, path.as_str().unwrap_or_default()))
                        .collect::<Result<Vec<_>, _>>()?;
                    let document = call("DOM.getDocument", json!({ "depth": 0 }))?;
                    let root = document["root"]["nodeId"].as_i64().ok_or("The page has no document yet")?;
                    let found = call("DOM.querySelector", json!({ "nodeId": root, "selector": selector }))?;
                    let node = found["nodeId"].as_i64().unwrap_or(0);
                    if node == 0 {
                        return Err("The site's file box isn't on the page".to_string());
                    }
                    call("DOM.setFileInputFiles", json!({ "files": paths, "nodeId": node }))?;
                }
                "wheel" => {
                    let (x, y, dy) = (number(action, "x")?, number(action, "y")?, number(action, "dy")?);
                    call("Input.dispatchMouseEvent", json!({ "type": "mouseWheel", "x": x, "y": y, "deltaX": 0, "deltaY": dy, "pointerType": "mouse" }))?;
                }
                "pause" => pause(action["ms"].as_u64().unwrap_or(0)),
                other => return Err(format!("unknown action {other}")),
            }
        }
        Ok(())
    }
}

#[cfg(not(windows))]
async fn act<R: Runtime>(_target: tauri::WebviewWindow<R>, _actions: Vec<Value>, _staged: PathBuf) -> Result<(), String> {
    Err("Posting through the network's website works in the Windows app for now".into())
}

/// Whether a webview is one of these windows, whose page loads are their own.
pub fn is_social_window(label: &str) -> bool {
    label
        .strip_prefix(LABEL_PREFIX)
        .map(valid_profile)
        .unwrap_or(false)
}

/// A window closed, or its page loaded again: the windows it opened have lost
/// whoever drove them, so they close too. When the main window goes, all go,
/// so a hidden one never keeps the app running.
pub fn owner_gone<R: Runtime>(app: &AppHandle<R>, owner: &str) {
    if is_social_window(owner) {
        return;
    }
    let state = app.state::<SocialWebState>();
    let profiles: Vec<String> = state
        .owners
        .lock()
        .unwrap()
        .iter()
        .filter(|(_, window)| owner == "main" || window.as_str() == owner)
        .map(|(profile, _)| profile.clone())
        .collect();
    for profile in profiles {
        if let Some(target) = app.get_webview_window(&label(&profile)) {
            let _ = target.destroy();
        }
    }
    if owner == "main" {
        for (window_label, target) in app.webview_windows() {
            if is_social_window(&window_label) {
                let _ = target.destroy();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PROFILE: &str = "0123456789abcdef0123456789abcdef";

    #[test]
    fn a_profile_is_thirty_two_hex_digits() {
        assert!(valid_profile(PROFILE));
        assert!(!valid_profile("0123456789ABCDEF0123456789abcdef"));
        assert!(!valid_profile("0123456789abcdef"));
        assert!(!valid_profile("../../../../windows/system32/abcd"));
        assert!(!valid_profile(""));
    }

    #[test]
    fn a_profile_names_its_macos_store_byte_for_byte() {
        assert_eq!(store_id(PROFILE), [0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef, 0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef]);
    }

    #[test]
    fn a_window_label_is_known_by_its_profile() {
        assert!(is_social_window(&label(PROFILE)));
        assert!(!is_social_window("social-web-nope"));
        assert!(!is_social_window("main"));
        assert!(!is_social_window("assistant-gemini"));
    }

    #[test]
    fn an_x_window_loads_x_and_its_sign_in_helpers_only() {
        let site = site_of("x").unwrap();
        let load = |url: &str| may_load(site, &url.parse().unwrap());
        assert!(load("https://x.com/home"));
        assert!(load("https://pbs.twimg.com/media/a.jpg"));
        assert!(load("https://client-api.arkoselabs.com/fc/gc/"));
        assert!(load("https://accounts.google.com/gsi/button"));
        assert!(load("about:blank"));
        assert!(!load("http://x.com/home"));
        assert!(!load("https://evil-x.com/"));
        assert!(!load("https://x.com.evil.example/"));
        assert!(!load("file:///C:/Windows/win.ini"));
        assert!(!load("data:text/html,hi"));
    }

    #[test]
    fn an_x_window_starts_on_x_itself() {
        let site = site_of("x").unwrap();
        let open = |url: &str| may_open(site, &url.parse().unwrap());
        assert!(open("https://x.com/i/flow/login"));
        assert!(open("https://twitter.com/compose/post"));
        assert!(!open("https://accounts.google.com/"));
        assert!(!open("https://pbs.twimg.com/a.jpg"));
        assert!(!open("http://x.com/"));
        assert!(site_of("bluesky").is_err());
    }

    #[test]
    fn each_network_window_stays_on_its_own_site() {
        let open = |network: &str, url: &str| may_open(site_of(network).unwrap(), &url.parse().unwrap());
        let load = |network: &str, url: &str| may_load(site_of(network).unwrap(), &url.parse().unwrap());
        assert!(open("linkedin", "https://www.linkedin.com/feed/"));
        assert!(!open("linkedin", "https://www.facebook.com/"));
        assert!(open("facebook", "https://www.facebook.com/me"));
        assert!(open("instagram", "https://www.instagram.com/accounts/login/"));
        assert!(open("threads", "https://www.threads.com/login"));
        assert!(open("threads", "https://www.threads.net/"));
        assert!(open("tiktok", "https://www.tiktok.com/tiktokstudio/upload"));
        assert!(open("youtube", "https://studio.youtube.com/"));
        assert!(!open("youtube", "https://accounts.google.com/"));
        assert!(open("pinterest", "https://www.pinterest.com/pin-creation-tool/"));
        assert!(open("pinterest", "https://nl.pinterest.com/"));
        assert!(open("pinterest", "https://www.pinterest.co.uk/"));
        // Signing in passes through Google's and the puzzles' pages.
        assert!(load("youtube", "https://accounts.google.com/v3/signin/identifier"));
        assert!(load("threads", "https://www.instagram.com/accounts/login/"));
        assert!(load("linkedin", "https://client-api.arkoselabs.com/fc/gc/"));
        assert!(!load("linkedin", "https://www.facebook.com/"));
        assert!(!load("pinterest", "https://pinterest.com.evil.example/"));
    }

    #[test]
    fn the_signed_in_account_is_read_from_the_sites_cookie() {
        assert_eq!(user_id_in("u%3D1234567890", IdForm::Twid), "1234567890");
        assert_eq!(user_id_in("\"u=99\"", IdForm::Twid), "99");
        assert_eq!(user_id_in("v1%3A1", IdForm::Twid), "");
        assert_eq!(user_id_in("", IdForm::Twid), "");
        assert_eq!(user_id_in("100004567890123", IdForm::Digits), "100004567890123");
        assert_eq!(user_id_in("12a", IdForm::Digits), "");
        // Only the id before the colon: the session after it stays in Rust.
        assert_eq!(user_id_in("7012345678901234567%3Aabcdef0123456789", IdForm::BeforeColon), "7012345678901234567");
        assert_eq!(user_id_in("abc:def", IdForm::BeforeColon), "");
    }

    #[test]
    fn a_staged_file_name_is_plain() {
        assert!(valid_file_name("1-post-picture.png"));
        assert!(valid_file_name("video_2.mp4"));
        assert!(!valid_file_name("../evil.png"));
        assert!(!valid_file_name("a b.png"));
        assert!(!valid_file_name(".hidden"));
        assert!(!valid_file_name(""));
    }

    #[test]
    fn only_a_file_staged_for_the_profile_can_go_into_the_site() {
        let base = std::env::temp_dir().join(format!("osg-social-web-test-{}", std::process::id()));
        let staged = base.join(PROFILE);
        let other = base.join("other");
        std::fs::create_dir_all(&staged).unwrap();
        std::fs::create_dir_all(&other).unwrap();
        std::fs::write(staged.join("1-a.png"), b"x").unwrap();
        std::fs::write(other.join("2-b.png"), b"x").unwrap();
        assert!(staged_path(&staged, staged.join("1-a.png").to_str().unwrap()).is_ok());
        assert!(staged_path(&staged, other.join("2-b.png").to_str().unwrap()).is_err());
        assert!(staged_path(&staged, staged.join("..").join("other").join("2-b.png").to_str().unwrap()).is_err());
        assert!(staged_path(&staged, staged.join("missing.png").to_str().unwrap()).is_err());
        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn the_reader_runs_inside_a_function_of_its_own() {
        let script = reader_script("{\"q\":\"state\"}");
        assert!(script.starts_with("(function(){var osgReader;"));
        assert!(script.ends_with("return JSON.stringify(osgReader.read({\"q\":\"state\"}));})()"));
    }
}
