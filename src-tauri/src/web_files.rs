//! Template pictures the app loads from the web instead of carrying.
//!
//! The desktop build carries the web editor's static export without the
//! pictures under data/projects, which are most of its size
//! (scripts/desktop-files.mjs). Those are listed in web-files.json, which the
//! app does carry. When the page asks for one, the same way the web editor asks
//! its server, this answers from the copy kept in the app's local data folder,
//! or downloads it from the web editor first and keeps it. Each picture
//! downloads once and works offline after that; without the internet, a
//! picture that was never downloaded is missing, as it is on the web.
//!
//! web-files.json gives each picture's sha256, and a download or a kept copy
//! counts only when it is exactly those bytes, so a damaged or different file
//! is downloaded again instead of shown. A shipped picture never changes under
//! its name (.agents/AGENTS.md, rule 89), which is what makes that safe.
//!
//! None of this runs on the UI thread. Tauri answers the page's requests in
//! tasks on its async runtime (tauri::protocol::tauri), and a download hands
//! its runtime thread back while it waits (`block_in_place`), so a slow or
//! missing network holds up only the picture that needs it.

use std::borrow::Cow;
use std::collections::HashMap;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::Duration;

use sha2::{Digest, Sha256};
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::{App, Assets, Context, Manager, Runtime};

/// The carried list of the pictures left out of the build.
const LIST: &str = "/web-files.json";
/// Where the web editor serves the same files.
const ORIGIN: &str = "https://editor.openscrgen.app";
/// Points downloads at another copy of the site, for testing.
const ORIGIN_ENV: &str = "OSG_WEB_FILES_URL";
/// The largest template picture is about 3 MB; nothing near this is real.
const MAX_BYTES: usize = 40 * 1024 * 1024;

/// Puts the downloadable pictures in front of the files the binary carries.
pub fn wrap<R: Runtime>(context: &mut Context<R>) {
    let carried = context.set_assets(Box::new(NoAssets));
    let list = carried.get(&AssetKey::from(LIST)).map(|bytes| parse_list(&bytes)).unwrap_or_default();
    let origin = std::env::var(ORIGIN_ENV)
        .ok()
        .map(|value| value.trim().trim_end_matches('/').to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| ORIGIN.to_string());
    let shared = SHARED.get_or_init(|| Arc::new(Shared { list, folder: OnceLock::new() })).clone();
    context.set_assets(Box::new(WebFiles { carried, shared, origin, downloading: Mutex::default() }));
}

/// The list and the folder, which the page's command reads too.
struct Shared {
    /// Each picture's path as web-files.json lists it, without a leading
    /// slash, and the sha256 of its bytes in lower-case hex.
    list: HashMap<String, String>,
    /// Where downloaded pictures are kept, known once the app is set up.
    folder: OnceLock<PathBuf>,
}

static SHARED: OnceLock<Arc<Shared>> = OnceLock::new();

impl Shared {
    /// Of `paths`, the pictures the build left out that aren't kept yet, or
    /// whose kept copy isn't exactly the picture.
    fn missing(&self, paths: Vec<String>) -> Vec<String> {
        if self.folder.get().is_none() {
            return Vec::new();
        }
        paths
            .into_iter()
            .filter(|path| {
                let key = path.trim_start_matches('/');
                self.list.contains_key(key) && self.kept(key).is_none()
            })
            .collect()
    }

    /// Whether `bytes` are exactly the picture the build listed under `path`.
    fn matches(&self, path: &str, bytes: &[u8]) -> bool {
        self.list.get(path).is_some_and(|expected| sha256_hex(bytes) == *expected)
    }

    /// The kept copy of `path`, when it is exactly the picture.
    fn kept(&self, path: &str) -> Option<Vec<u8>> {
        let file = kept_path(self.folder.get()?, path)?;
        let bytes = std::fs::read(file).ok()?;
        self.matches(path, &bytes).then_some(bytes)
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Of the template pictures the page names, the ones to download: left out of
/// the build and not kept yet. The page asks for just those once per launch,
/// for the pictures its saved projects use (templatePictures.ts).
#[tauri::command]
pub async fn abs_web_files_missing(paths: Vec<String>) -> Vec<String> {
    let Some(shared) = SHARED.get() else { return Vec::new() };
    tauri::async_runtime::spawn_blocking(move || shared.missing(paths)).await.unwrap_or_default()
}

struct WebFiles<R: Runtime> {
    carried: Box<dyn Assets<R>>,
    shared: Arc<Shared>,
    origin: String,
    /// One gate per picture, so it downloads once however many ask at a time.
    downloading: Mutex<HashMap<String, Arc<Gate>>>,
}

/// A picture's downloads: one at a time, and how the last one ended.
#[derive(Default)]
struct Gate {
    turn: Mutex<()>,
    /// Downloads of this picture that have ended.
    ended: AtomicU64,
    /// Whether the last one ended without a picture.
    failed: AtomicBool,
}

impl<R: Runtime> Assets<R> for WebFiles<R> {
    fn setup(&self, app: &App<R>) {
        self.carried.setup(app);
        if let Ok(dir) = app.path().app_local_data_dir() {
            let _ = self.shared.folder.set(dir.join("web-files"));
        }
    }

    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        if let Some(bytes) = self.carried.get(key) {
            return Some(bytes);
        }
        let path = key.as_ref().trim_start_matches('/');
        if !self.shared.list.contains_key(path) {
            return None;
        }
        self.kept_or_downloaded(path).map(Cow::Owned)
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        self.carried.iter()
    }

    fn csp_hashes(&self, html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        self.carried.csp_hashes(html_path)
    }
}

impl<R: Runtime> WebFiles<R> {
    fn kept_or_downloaded(&self, path: &str) -> Option<Vec<u8>> {
        let gate = self.gate(path);
        let before = gate.ended.load(Ordering::Acquire);
        if let Some(bytes) = self.shared.kept(path) {
            return Some(bytes);
        }
        let waited = off_the_runtime(|| {
            // The page often asks for a picture several times at once (the
            // canvas and an export), so a request that comes in while another
            // downloads it waits and takes that download's answer: the copy it
            // kept, or its failure. Only a request made after a failure has
            // ended tries again, so a burst of requests for a picture the
            // network can't reach costs one attempt, and coming back online
            // works at the next request.
            let _turn = gate.turn.lock().unwrap_or_else(PoisonError::into_inner);
            if gate.ended.load(Ordering::Acquire) != before {
                if gate.failed.load(Ordering::Acquire) {
                    return None;
                }
                if let Some(bytes) = self.shared.kept(path) {
                    return Some(bytes);
                }
            }
            let url = format!("{}/{}", self.origin, encode_path(path));
            let answer = match finish(download(url.clone())) {
                Ok(bytes) if self.shared.matches(path, &bytes) => {
                    if let Some(file) = self.shared.folder.get().and_then(|folder| kept_path(folder, path)) {
                        if let Err(error) = keep(&file, &bytes) {
                            eprintln!("[web-files] could not keep {path}: {error}");
                        }
                    }
                    Some(bytes)
                }
                Ok(_) => {
                    eprintln!("[web-files] {url} did not send the picture this build lists");
                    None
                }
                Err(error) => {
                    eprintln!("[web-files] {url}: {error}");
                    None
                }
            };
            gate.failed.store(answer.is_none(), Ordering::Release);
            gate.ended.fetch_add(1, Ordering::AcqRel);
            answer
        });
        waited.unwrap_or_else(|error| {
            eprintln!("[web-files] {path}: {error}");
            None
        })
    }

    fn gate(&self, path: &str) -> Arc<Gate> {
        let mut gates = self.downloading.lock().unwrap_or_else(PoisonError::into_inner);
        gates.entry(path.to_string()).or_default().clone()
    }
}

/// Stands in for a moment while `wrap` swaps the carried files out.
struct NoAssets;

impl<R: Runtime> Assets<R> for NoAssets {
    fn get(&self, _key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        None
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::empty())
    }

    fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

#[derive(serde::Deserialize)]
struct List {
    /// Path to the sha256 of the picture's bytes.
    files: HashMap<String, String>,
}

fn parse_list(bytes: &[u8]) -> HashMap<String, String> {
    match serde_json::from_slice::<List>(bytes) {
        Ok(list) => list
            .files
            .into_iter()
            .filter(|(path, sha)| {
                is_safe_path(path) && sha.len() == 64 && sha.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            })
            .collect(),
        Err(error) => {
            eprintln!("[web-files] web-files.json does not read: {error}");
            HashMap::new()
        }
    }
}

/// A relative path of plain names: no `..`, no root, no backslash, nothing empty.
fn is_safe_path(path: &str) -> bool {
    !path.is_empty()
        && !path.contains('\\')
        && !path.contains(':')
        && path.split('/').all(|part| !part.is_empty() && part != "." && part != "..")
}

fn kept_path(folder: &Path, path: &str) -> Option<PathBuf> {
    is_safe_path(path).then(|| path.split('/').fold(folder.to_path_buf(), |dir, part| dir.join(part)))
}

/// Written beside its final name and then renamed, so a copy that is there is whole.
fn keep(file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let dir = file.parent().ok_or_else(|| std::io::Error::other("no folder"))?;
    std::fs::create_dir_all(dir)?;
    let name = file.file_name().and_then(|name| name.to_str()).unwrap_or("picture");
    let part = dir.join(format!(".{name}.{}.{:?}.part", std::process::id(), std::thread::current().id()));
    std::fs::write(&part, bytes)?;
    std::fs::rename(&part, file).inspect_err(|_| {
        let _ = std::fs::remove_file(&part);
    })
}

/// Each name percent-encoded, the slashes between them kept.
fn encode_path(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    for byte in path.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~' | b'/') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(120))
            .user_agent(concat!("OpenScreenshotGenerator/", env!("CARGO_PKG_VERSION")))
            .build()
            .unwrap_or_default()
    })
}

async fn download(url: String) -> Result<Vec<u8>, String> {
    let mut response = client().get(&url).send().await.map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!("answered {}", response.status()));
    }
    if response.content_length().is_some_and(|length| length > MAX_BYTES as u64) {
        return Err("is too big for a template picture".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| error.to_string())? {
        bytes.extend_from_slice(&chunk);
        if bytes.len() > MAX_BYTES {
            return Err("is too big for a template picture".into());
        }
    }
    Ok(bytes)
}

/// Runs work that may wait, from the synchronous `Assets::get`. On Tauri's
/// runtime, where the page's requests are answered, the thread is handed over
/// for blocking work first, so the runtime keeps serving everything else.
fn off_the_runtime<T>(work: impl FnOnce() -> T) -> Result<T, String> {
    use tokio::runtime::{Handle, RuntimeFlavor};
    match Handle::try_current() {
        Ok(handle) if handle.runtime_flavor() == RuntimeFlavor::MultiThread => Ok(tokio::task::block_in_place(work)),
        Ok(_) => Err("asked from a runtime that cannot wait".into()),
        Err(_) => Ok(work()),
    }
}

/// Drives a download to its end inside `off_the_runtime`: on the runtime's
/// handle when the thread was handed over from it, else on Tauri's runtime.
fn finish<T>(future: impl Future<Output = T>) -> T {
    match tokio::runtime::Handle::try_current() {
        Ok(handle) => handle.block_on(future),
        Err(_) => tauri::async_runtime::block_on(future),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_plain_relative_paths_are_downloaded_or_kept() {
        assert!(is_safe_path("data/projects/amoura-dating-screen-1.png"));
        assert!(is_safe_path("data/projects/previews/amoura-dating.png"));
        for bad in ["", "/data/x.png", "data//x.png", "data/../x.png", "./x.png", "data\\x.png", "C:/x.png", "data/x.png/"] {
            assert!(!is_safe_path(bad), "{bad}");
        }
        let folder = Path::new("/tmp/web-files");
        assert_eq!(
            kept_path(folder, "data/projects/a.png").unwrap(),
            folder.join("data").join("projects").join("a.png")
        );
        assert!(kept_path(folder, "data/../../etc/passwd").is_none());
    }

    #[test]
    fn the_list_drops_anything_that_is_not_a_plain_path_with_a_sha256() {
        let sha = "a".repeat(64);
        let list = parse_list(
            format!(
                r#"{{"files":{{"data/projects/a.png":"{sha}","../b.png":"{sha}","data/projects/c d.png":"{sha}","data/projects/short.png":"abc","data/projects/upper.png":"{upper}"}}}}"#,
                upper = "A".repeat(64)
            )
            .as_bytes(),
        );
        assert!(list.contains_key("data/projects/a.png"));
        assert!(list.contains_key("data/projects/c d.png"));
        assert!(!list.contains_key("../b.png"));
        assert!(!list.contains_key("data/projects/short.png"));
        assert!(!list.contains_key("data/projects/upper.png"));
        assert!(parse_list(b"not json").is_empty());
        // The list as the build wrote it before it carried hashes is no list.
        assert!(parse_list(br#"{"files":["data/projects/a.png"]}"#).is_empty());
    }

    #[test]
    fn only_the_exact_bytes_the_build_listed_count() {
        let shared = shared_for(std::env::temp_dir().join("osg-web-files-exact"));
        assert!(shared.matches("data/projects/a.png", PNG));
        let mut changed = PNG.to_vec();
        changed[20] ^= 0x01; // inside the header, start and end intact
        assert!(!shared.matches("data/projects/a.png", &changed));
        assert!(!shared.matches("data/projects/a.png", b"\x89PNG\r\n\x1a\n"));
        assert!(!shared.matches("data/projects/a.png", OTHER_PNG));
        assert!(!shared.matches("data/projects/not-listed.png", PNG));
    }

    #[test]
    fn names_are_encoded_and_slashes_kept() {
        assert_eq!(encode_path("data/projects/a b+c.png"), "data/projects/a%20b%2Bc.png");
        assert_eq!(encode_path("data/projects/x-1_2.png"), "data/projects/x-1_2.png");
    }

    const PNG: &[u8] = include_bytes!("../../public/data/projects/owedly-brand-popreel.png");
    const OTHER_PNG: &[u8] = include_bytes!("../../public/data/projects/owedly-brand-storella.png");

    fn shared_for(folder: PathBuf) -> Shared {
        Shared {
            list: HashMap::from([("data/projects/a.png".to_string(), sha256_hex(PNG))]),
            folder: OnceLock::from(folder),
        }
    }

    /// A stand-in for the website that answers every request after `delay`
    /// and counts them: with the picture while `up` holds, otherwise with an
    /// error page.
    fn slow_site(delay: Duration, up: Arc<AtomicBool>) -> (String, Arc<std::sync::atomic::AtomicUsize>) {
        site_sending(delay, up, PNG)
    }

    fn site_sending(delay: Duration, up: Arc<AtomicBool>, body: &'static [u8]) -> (String, Arc<std::sync::atomic::AtomicUsize>) {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let counted = hits.clone();
        std::thread::spawn(move || {
            for request in server.incoming_requests() {
                counted.fetch_add(1, Ordering::SeqCst);
                let up = up.load(Ordering::SeqCst);
                std::thread::spawn(move || {
                    std::thread::sleep(delay);
                    let _ = if up {
                        request.respond(tiny_http::Response::from_data(body.to_vec()))
                    } else {
                        request.respond(tiny_http::Response::from_string("<!DOCTYPE html>404").with_status_code(404))
                    };
                });
            }
        });
        (format!("http://127.0.0.1:{port}"), hits)
    }

    fn site_up() -> Arc<AtomicBool> {
        Arc::new(AtomicBool::new(true))
    }

    fn ask_at_once(files: &Arc<WebFiles<tauri::Wry>>, times: usize) -> Vec<Option<Vec<u8>>> {
        let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
        runtime.block_on(async {
            let asks: Vec<_> = (0..times)
                .map(|_| {
                    let files = files.clone();
                    tokio::spawn(async move { files.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned) })
                })
                .collect();
            let mut answers = Vec::new();
            for ask in asks {
                answers.push(ask.await.unwrap());
            }
            answers
        })
    }

    fn web_files(origin: String, name: &str) -> Arc<WebFiles<tauri::Wry>> {
        let folder = std::env::temp_dir().join(format!("osg-web-files-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        Arc::new(WebFiles { carried: Box::new(NoAssets), shared: Arc::new(shared_for(folder)), origin, downloading: Mutex::default() })
    }

    #[test]
    fn a_picture_asked_for_six_times_at_once_downloads_once() {
        let (origin, hits) = slow_site(Duration::from_millis(400), site_up());
        let files = web_files(origin, "once");
        let answers = ask_at_once(&files, 6);
        assert!(answers.iter().all(|answer| answer.as_deref() == Some(PNG)));
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        assert_eq!(std::fs::read(files.shared.folder.get().unwrap().join("data/projects/a.png")).unwrap(), PNG);
        let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());
    }

    #[test]
    fn a_burst_of_requests_for_an_unreachable_picture_costs_one_attempt_and_the_next_request_tries_again() {
        let up = Arc::new(AtomicBool::new(false));
        let (origin, hits) = slow_site(Duration::from_millis(400), up.clone());
        let files = web_files(origin, "burst");
        let answers = ask_at_once(&files, 6);
        assert!(answers.iter().all(Option::is_none));
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        assert!(!files.shared.folder.get().unwrap().join("data/projects/a.png").exists());
        // Back online: the next request downloads it.
        up.store(true, Ordering::SeqCst);
        assert_eq!(ask_at_once(&files, 1)[0].as_deref(), Some(PNG));
        assert_eq!(hits.load(Ordering::SeqCst), 2);
        let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());
    }

    #[test]
    fn a_kept_copy_that_is_not_exactly_the_picture_is_downloaded_again() {
        let (origin, hits) = slow_site(Duration::from_millis(10), site_up());
        let files = web_files(origin, "torn");
        let kept = files.shared.folder.get().unwrap().join("data/projects/a.png");
        keep(&kept, PNG).unwrap();
        let mut changed = PNG.to_vec();
        changed[PNG.len() / 2] ^= 1;
        for damaged in [&PNG[..8], changed.as_slice()] {
            assert!(files.shared.missing(vec!["/data/projects/a.png".into()]).is_empty());
            let modified = std::fs::metadata(&kept).unwrap().modified().unwrap();
            std::fs::write(&kept, damaged).unwrap();
            std::fs::File::options().write(true).open(&kept).unwrap().set_modified(modified).unwrap();
            assert_eq!(files.shared.missing(vec!["/data/projects/a.png".into()]), vec!["/data/projects/a.png"]);
            let before = hits.load(Ordering::SeqCst);
            assert_eq!(ask_at_once(&files, 1)[0].as_deref(), Some(PNG));
            assert_eq!(hits.load(Ordering::SeqCst), before + 1);
            assert_eq!(std::fs::read(&kept).unwrap(), PNG);
            assert!(files.shared.missing(vec!["/data/projects/a.png".into()]).is_empty());
        }
        let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());
    }

    #[test]
    fn a_download_that_is_not_the_listed_picture_is_neither_shown_nor_kept() {
        let (origin, hits) = site_sending(Duration::from_millis(10), site_up(), OTHER_PNG);
        let files = web_files(origin, "other");
        assert_eq!(ask_at_once(&files, 1)[0], None);
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        assert!(!files.shared.folder.get().unwrap().join("data/projects/a.png").exists());
        let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());
    }

    #[test]
    fn a_waiting_download_leaves_the_runtime_free_for_other_work() {
        let (origin, hits) = slow_site(Duration::from_millis(1500), site_up());
        let files = web_files(origin, "free");
        // One worker: if the download held it, nothing else could run.
        let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(1).enable_all().build().unwrap();
        runtime.block_on(async {
            let ask = {
                let files = files.clone();
                tokio::spawn(async move { files.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned) })
            };
            while hits.load(Ordering::SeqCst) == 0 {
                std::thread::sleep(Duration::from_millis(5));
            }
            let asked = std::time::Instant::now();
            let other = tokio::spawn(async move { asked.elapsed() }).await.unwrap();
            assert!(other < Duration::from_millis(500), "other work waited {other:?}");
            assert_eq!(ask.await.unwrap().as_deref(), Some(PNG));
        });
        let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());
    }

    #[test]
    fn the_page_is_told_only_the_listed_pictures_not_kept_yet() {
        let folder = std::env::temp_dir().join(format!("osg-web-files-missing-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        let shared = Shared {
            list: HashMap::from([
                ("data/projects/a.png".to_string(), sha256_hex(PNG)),
                ("data/projects/b.png".to_string(), sha256_hex(OTHER_PNG)),
            ]),
            folder: OnceLock::from(folder.clone()),
        };
        keep(&folder.join("data/projects/a.png"), PNG).unwrap();
        let asked = ["/data/projects/a.png", "/data/projects/b.png", "/data/projects/not-listed.png", "/data/../x.png"];
        assert_eq!(shared.missing(asked.iter().map(|path| path.to_string()).collect()), vec!["/data/projects/b.png"]);
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn a_kept_picture_is_written_whole_under_its_name() {
        let dir = std::env::temp_dir().join(format!("osg-web-files-test-{}", std::process::id()));
        let file = dir.join("data").join("projects").join("a.png");
        keep(&file, b"\x89PNG\r\n\x1a\nbody").unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"\x89PNG\r\n\x1a\nbody");
        let leftovers: Vec<_> = std::fs::read_dir(file.parent().unwrap())
            .unwrap()
            .filter_map(|entry| entry.ok())
            .filter(|entry| entry.file_name().to_string_lossy().ends_with(".part"))
            .collect();
        assert!(leftovers.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
