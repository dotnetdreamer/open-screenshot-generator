//! Files the app loads from the web instead of carrying.
//!
//! The desktop build carries the web editor's static export without the
//! template pictures (under data/projects), the image library's pictures
//! (under elements/images) and, outside the App Store, the background
//! remover's engine, which are most of its size (scripts/desktop-files.mjs).
//! Those are listed in web-files.json, which the app does carry. When the page
//! asks for one, the same way the web editor asks its server, this answers from
//! the copy kept in the app's local data folder, or downloads it first and
//! keeps it. A file downloads from the address web-files.json gives for it,
//! when it gives one (the engine comes from its npm package, which never
//! changes for a version), and from the web editor otherwise or when that
//! fails. Each file downloads once and works offline after that; without the
//! internet, a file that was never downloaded is missing, as it is on the web.
//!
//! web-files.json gives each file's sha256, and a download or a kept copy
//! counts only when it is exactly those bytes, so a damaged or different file
//! is downloaded again instead of used. A shipped file never changes under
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
/// The largest file is the background remover's engine, about 29 MB.
const MAX_BYTES: usize = 40 * 1024 * 1024;

/// Puts the downloadable pictures in front of the files the binary carries.
pub fn wrap<R: Runtime>(context: &mut Context<R>) {
    let carried = context.set_assets(Box::new(NoAssets));
    let listed = carried.get(&AssetKey::from(LIST));
    let list = listed.as_deref().map(parse_list).unwrap_or_default();
    let sources = listed.as_deref().map(|bytes| parse_sources(bytes, &list)).unwrap_or_default();
    let overridden = std::env::var(ORIGIN_ENV)
        .ok()
        .map(|value| value.trim().trim_end_matches('/').to_string())
        .filter(|value| !value.is_empty());
    let origin = overridden.clone().unwrap_or_else(|| ORIGIN.to_string());
    let shared = SHARED
        .get_or_init(|| {
            Arc::new(Shared {
                list,
                folder: OnceLock::new(),
                gates: Mutex::default(),
                unkept: Mutex::default(),
                retry_after: Duration::from_secs(10),
                pages: Mutex::default(),
            })
        })
        .clone();
    context.set_assets(Box::new(WebFiles {
        carried,
        shared,
        origin,
        overridden: overridden.is_some(),
        sources,
        #[cfg(test)]
        received: Mutex::default(),
    }));
}

/// The list and the folder, which the page's command reads too.
struct Shared {
    /// Each picture's path as web-files.json lists it, without a leading
    /// slash, and the sha256 of its bytes in lower-case hex.
    list: HashMap<String, String>,
    /// Where downloaded pictures are kept, known once the app is set up.
    folder: OnceLock<PathBuf>,
    /// One gate per file, so it downloads once however many ask at a time,
    /// and the page can stop it (`abs_web_files_stop`).
    gates: Mutex<HashMap<String, Arc<Gate>>>,
    /// Files downloaded and checked that couldn't be written to `folder` (a
    /// full or read-only disk), oldest first: kept in memory for this run, up
    /// to UNKEPT_BYTES, so the app works on online without downloading them at
    /// every request, and written to the folder once it takes them.
    unkept: Mutex<Vec<Held>>,
    /// How long a held copy waits before writing it is tried again.
    retry_after: Duration,
    /// Each window's page, as `abs_web_files_page` names it: counted up when
    /// the window loads another page or closes (`forget`), so a word from a
    /// page that has gone is known for what it is.
    pages: Mutex<HashMap<String, u64>>,
}

/// A file held in memory because writing it failed, and when that was last tried.
struct Held {
    path: String,
    bytes: Arc<Vec<u8>>,
    tried: std::time::Instant,
}

/// What `Shared::unkept` holds at most.
const UNKEPT_BYTES: usize = 128 * 1024 * 1024;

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

    /// `wanter` (a window's page, see `wanter`) no longer wants `paths`
    /// (abs_web_files_stop). Once nobody does, the downloads under way end and
    /// no other starts until someone asks again (`resume`); while another
    /// window still wants a file, its download goes on. A request the page
    /// made just before the stop can reach here after it, so a stop with
    /// nothing under way holds too.
    fn stop(&self, paths: &[String], wanter: &str) {
        let mut gates = self.gates.lock().unwrap_or_else(PoisonError::into_inner);
        if self.gone(wanter) {
            return;
        }
        for path in paths {
            let key = path.trim_start_matches('/');
            if !self.list.contains_key(key) {
                continue;
            }
            let gate = gates.entry(key.to_string()).or_default();
            let mut wanting = gate.wanting.lock().unwrap_or_else(PoisonError::into_inner);
            wanting.remove(wanter);
            if wanting.is_empty() {
                gate.stop_download();
            }
        }
    }

    /// `wanter`'s request for `paths` has ended (abs_web_files_release): it no
    /// longer wants them, so it doesn't keep another window's stop from ending
    /// a later download. A download nobody else wants ends here: the request
    /// may have ended because its page is going, a reload say, while the
    /// download it waited on goes on. Unlike a stop it holds nothing, since
    /// nobody was told no.
    fn release(&self, paths: &[String], wanter: &str) {
        let gates = self.gates.lock().unwrap_or_else(PoisonError::into_inner);
        if self.gone(wanter) {
            return;
        }
        for path in paths {
            if let Some(gate) = gates.get(path.trim_start_matches('/')) {
                let mut wanting = gate.wanting.lock().unwrap_or_else(PoisonError::into_inner);
                if wanting.remove(wanter) && wanting.is_empty() {
                    gate.end_download();
                }
            }
        }
    }

    /// The page in `window` is gone: the window closed, or it loaded another
    /// page. It can't stop or release what it wanted any more, so every page
    /// of the window lets go of it here, and a download only they wanted ends
    /// as their Stop would have ended it.
    fn forget(&self, window: &str) {
        let gates = self.gates.lock().unwrap_or_else(PoisonError::into_inner);
        // Under the gates' lock, so a word checked against the page (`gone`)
        // is either before this or after it, never between.
        *self.pages.lock().unwrap_or_else(PoisonError::into_inner).entry(window.to_string()).or_default() += 1;
        for gate in gates.values() {
            let mut wanting = gate.wanting.lock().unwrap_or_else(PoisonError::into_inner);
            let before = wanting.len();
            wanting.retain(|wanter| wanter.split('\n').next() != Some(window));
            if wanting.len() < before && wanting.is_empty() {
                gate.stop_download();
            }
        }
    }

    /// A request for `path` coming in. Taken first, so a stop while the kept
    /// copy is read and checked, or while the request waits its turn, still
    /// ends it.
    fn arrive(&self, path: &str) -> Arrival {
        let gate = {
            let mut gates = self.gates.lock().unwrap_or_else(PoisonError::into_inner);
            gates.entry(path.to_string()).or_default().clone()
        };
        let since = gate.stops.load(Ordering::Acquire);
        let before = gate.ended.load(Ordering::Acquire);
        Arrival { gate, since, before }
    }

    /// `wanter` wants `paths`, about to ask for them: they may download again
    /// after a stop (abs_web_files_resume).
    fn resume(&self, paths: &[String], wanter: &str) {
        let mut gates = self.gates.lock().unwrap_or_else(PoisonError::into_inner);
        // A page that has gone wants nothing: its word came late, held up on
        // the way, and would keep a later download alive after its Stop.
        if self.gone(wanter) {
            return;
        }
        for path in paths {
            let key = path.trim_start_matches('/');
            if !self.list.contains_key(key) {
                continue;
            }
            let gate = gates.entry(key.to_string()).or_default();
            gate.wanting.lock().unwrap_or_else(PoisonError::into_inner).insert(wanter.to_string());
            gate.held.store(false, Ordering::Release);
        }
    }

    /// The name of the page `window` shows now (abs_web_files_page).
    fn page_of(&self, window: &str) -> u64 {
        self.pages.lock().unwrap_or_else(PoisonError::into_inner).get(window).copied().unwrap_or(0)
    }

    /// Whether `wanter` is a page its window has left since it got its name
    /// (see `page_of`). One that didn't give a name it got here never is.
    fn gone(&self, wanter: &str) -> bool {
        let Some((window, page)) = wanter.split_once('\n') else { return false };
        page.parse::<u64>().is_ok_and(|page| page < self.page_of(window))
    }

    /// Whether `bytes` are exactly the picture the build listed under `path`.
    fn matches(&self, path: &str, bytes: &[u8]) -> bool {
        self.list.get(path).is_some_and(|expected| sha256_hex(bytes) == *expected)
    }

    /// The kept copy of `path`, when it is exactly the file this build
    /// lists: under its name with the content's hash (what this build writes),
    /// or under its plain name (what builds before wrote, read and never
    /// written over), or held in memory when it couldn't be written.
    fn kept(&self, path: &str) -> Option<Vec<u8>> {
        let expected = self.list.get(path)?;
        if let Some(bytes) = self.held(path) {
            return Some(bytes);
        }
        let folder = self.folder.get()?;
        [versioned_path(folder, path, expected), kept_path(folder, path)]
            .into_iter()
            .flatten()
            .find_map(|file| std::fs::read(file).ok().filter(|bytes| sha256_hex(bytes) == *expected))
    }

    /// The copy of `path` held in memory, if writing it failed this run.
    /// Asked for, it is written to the folder again, at most every
    /// `retry_after`, and once that works it is the folder's: a space freed
    /// meanwhile means the next launch has it offline.
    fn held(&self, path: &str) -> Option<Vec<u8>> {
        let (bytes, retry) = {
            let mut unkept = self.unkept.lock().unwrap_or_else(PoisonError::into_inner);
            let held = unkept.iter_mut().find(|held| held.path == path)?;
            let retry = held.tried.elapsed() >= self.retry_after;
            if retry {
                held.tried = std::time::Instant::now();
            }
            (held.bytes.clone(), retry)
        };
        if retry {
            let written = self
                .list
                .get(path)
                .zip(self.folder.get())
                .and_then(|(expected, folder)| versioned_path(folder, path, expected))
                .is_some_and(|file| keep(&file, &bytes).is_ok());
            if written {
                self.unkept.lock().unwrap_or_else(PoisonError::into_inner).retain(|held| held.path != path);
            }
        }
        Some(bytes.as_ref().clone())
    }

    /// Writes a downloaded, checked copy of `path` where this build looks for
    /// it first, or holds it in memory when that fails.
    fn keep_copy(&self, path: &str, bytes: &[u8]) {
        let Some(expected) = self.list.get(path) else { return };
        let written = self
            .folder
            .get()
            .and_then(|folder| versioned_path(folder, path, expected))
            .map(|file| keep(&file, bytes));
        match written {
            Some(Ok(())) => return,
            Some(Err(error)) => eprintln!("[web-files] could not keep {path}, holding it for this run: {error}"),
            None => eprintln!("[web-files] no folder to keep {path} in, holding it for this run"),
        }
        if bytes.len() > UNKEPT_BYTES {
            return;
        }
        let mut unkept = self.unkept.lock().unwrap_or_else(PoisonError::into_inner);
        unkept.retain(|held| held.path != path);
        while unkept.iter().map(|held| held.bytes.len()).sum::<usize>() + bytes.len() > UNKEPT_BYTES {
            unkept.remove(0);
        }
        unkept.push(Held { path: path.to_string(), bytes: Arc::new(bytes.to_vec()), tried: std::time::Instant::now() });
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

/// This window no longer wants `paths`: once no window does, their downloads
/// under way end, answering with nothing, and none starts until
/// `abs_web_files_resume`. The background remover's Stop, which stops its
/// engine with its model. A kept copy is still served.
#[tauri::command]
pub fn abs_web_files_stop<R: Runtime>(window: tauri::Window<R>, paths: Vec<String>, page: Option<String>) {
    if let Some(shared) = SHARED.get() {
        shared.stop(&paths, &wanter(window.label(), page.as_deref()));
    }
}

/// This window wants `paths` and is about to ask for them, so they may
/// download again after `abs_web_files_stop` (src/lib/onnxEngine.ts).
#[tauri::command]
pub fn abs_web_files_resume<R: Runtime>(window: tauri::Window<R>, paths: Vec<String>, page: Option<String>) {
    if let Some(shared) = SHARED.get() {
        shared.resume(&paths, &wanter(window.label(), page.as_deref()));
    }
}

/// This page's request for `paths` has ended, so it no longer wants them: a
/// download nobody else wants ends, and a stop from another window then ends
/// their next download (src/lib/onnxEngine.ts).
#[tauri::command]
pub fn abs_web_files_release<R: Runtime>(window: tauri::Window<R>, paths: Vec<String>, page: Option<String>) {
    if let Some(shared) = SHARED.get() {
        shared.release(&paths, &wanter(window.label(), page.as_deref()));
    }
}

/// The name of the page this window shows, which the page gives with its
/// calls above: a reload or another page in the window gets a new one, and a
/// call that arrives late from an old one is ignored (src/lib/onnxEngine.ts).
#[tauri::command]
pub fn abs_web_files_page<R: Runtime>(window: tauri::Window<R>) -> String {
    SHARED.get().map(|shared| shared.page_of(window.label()).to_string()).unwrap_or_default()
}

/// The page in `window` is gone, closed or replaced by another (lib.rs): what
/// it wanted, it no longer does.
pub fn window_gone(window: &str) {
    if let Some(shared) = SHARED.get() {
        shared.forget(window);
    }
}

struct WebFiles<R: Runtime> {
    carried: Box<dyn Assets<R>>,
    shared: Arc<Shared>,
    origin: String,
    /// Whether OSG_WEB_FILES_URL set `origin`, for a test.
    overridden: bool,
    /// Path to the address to try before the web editor (web-files.json).
    sources: HashMap<String, String>,
    /// Run when a download's bytes are in and about to be checked, so a test
    /// can come in at that moment.
    #[cfg(test)]
    received: Mutex<Option<Box<dyn Fn() + Send>>>,
}

/// A file's downloads: one at a time, how the last one ended, and the page's
/// stops (`abs_web_files_stop`).
#[derive(Default)]
struct Gate {
    turn: Mutex<()>,
    /// Downloads of this file that have ended.
    ended: AtomicU64,
    /// Whether the last one ended without the file.
    failed: AtomicBool,
    /// `stops` when the request behind the last one came in. Its failure
    /// answers only requests that came in before any later stop.
    last_since: AtomicU64,
    /// Stops asked for. A request that came in before the latest one ends.
    stops: AtomicU64,
    /// Wakes a download waiting on the network when a stop comes in.
    stopped: tokio::sync::Notify,
    /// Set by a stop and cleared by a resume: no download starts in between.
    held: AtomicBool,
    /// The pages that said they want the file (`resume`), as `wanter` names
    /// them, and haven't let go of it: by `stop`, by `release` once their
    /// request ended, or by closing or loading another page (`forget`). A
    /// stop ends the download only once none does.
    wanting: Mutex<std::collections::HashSet<String>>,
}

impl Gate {
    /// Ends the download under way, answering with nothing.
    fn end_download(&self) {
        self.stops.fetch_add(1, Ordering::AcqRel);
        self.stopped.notify_waiters();
    }

    /// Ends the download under way and holds the file until someone asks for
    /// it again (`resume`).
    fn stop_download(&self) {
        self.held.store(true, Ordering::Release);
        self.end_download();
    }
}

/// Who wants a file: a window's page, when the page names itself, so a late
/// word from the page a reload replaced can't speak for the new one; else the
/// window. Window labels have no line breaks.
fn wanter(window: &str, page: Option<&str>) -> String {
    match page {
        Some(page) if !page.is_empty() => format!("{window}\n{page}"),
        _ => window.to_string(),
    }
}

/// What a download listens to for the page's stop.
struct Stop<'a> {
    gate: &'a Gate,
    /// `stops` when the request came in.
    since: u64,
}

impl Stop<'_> {
    /// Resolves once a stop has come in since the download began.
    async fn signalled(&self) {
        loop {
            // Made before the check, so a stop between the two still wakes it.
            let notified = self.gate.stopped.notified();
            if self.gate.stops.load(Ordering::Acquire) != self.since {
                return;
            }
            notified.await;
        }
    }
}

const STOPPED: &str = "stopped";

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

/// A request for a file as it came in: what it measures stops and other
/// downloads against.
struct Arrival {
    gate: Arc<Gate>,
    /// `stops` when it came in.
    since: u64,
    /// `ended` when it came in.
    before: u64,
}

impl<R: Runtime> WebFiles<R> {
    fn kept_or_downloaded(&self, path: &str) -> Option<Vec<u8>> {
        self.answer(path, self.shared.arrive(path))
    }

    fn answer(&self, path: &str, arrival: Arrival) -> Option<Vec<u8>> {
        let Arrival { gate, since, before } = arrival;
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
                // A failure answers only the requests made before any stop
                // that came after its own request. One made after such a stop,
                // a try again say, goes on to its own download below: the
                // failure may be the stop, or bytes that failed their check
                // while the stop came in.
                if gate.failed.load(Ordering::Acquire) && gate.last_since.load(Ordering::Acquire) == since {
                    return None;
                }
                if let Some(bytes) = self.shared.kept(path) {
                    return Some(bytes);
                }
            }
            let mut answer = None;
            let stop = || gate.held.load(Ordering::Acquire) || gate.stops.load(Ordering::Acquire) != since;
            for url in download_urls(&self.origin, self.overridden, self.sources.get(path), path) {
                if stop() {
                    break;
                }
                match finish(download(url.clone(), Stop { gate: &gate, since })) {
                    Ok(bytes) => {
                        #[cfg(test)]
                        self.bytes_received();
                        if self.shared.matches(path, &bytes) {
                            self.shared.keep_copy(path, &bytes);
                            answer = Some(bytes);
                            break;
                        }
                        eprintln!("[web-files] {url} did not send the file this build lists");
                    }
                    Err(error) if error == STOPPED => break,
                    Err(error) => eprintln!("[web-files] {url}: {error}"),
                }
            }
            gate.failed.store(answer.is_none(), Ordering::Release);
            gate.last_since.store(since, Ordering::Release);
            gate.ended.fetch_add(1, Ordering::AcqRel);
            answer
        });
        waited.unwrap_or_else(|error| {
            eprintln!("[web-files] {path}: {error}");
            None
        })
    }

    #[cfg(test)]
    fn bytes_received(&self) {
        if let Some(hook) = self.received.lock().unwrap_or_else(PoisonError::into_inner).as_ref() {
            hook();
        }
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
    /// Path to the sha256 of the file's bytes.
    files: HashMap<String, String>,
    /// Path to the address to download it from first, for files that don't
    /// come from the web editor.
    #[serde(default)]
    sources: HashMap<String, String>,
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

/// The download addresses web-files.json gives, kept only for listed files and
/// only when they are https.
fn parse_sources(bytes: &[u8], files: &HashMap<String, String>) -> HashMap<String, String> {
    serde_json::from_slice::<List>(bytes)
        .map(|list| {
            list.sources
                .into_iter()
                .filter(|(path, url)| files.contains_key(path) && url.starts_with("https://") && !url.chars().any(char::is_whitespace))
                .collect()
        })
        .unwrap_or_default()
}

/// Where to download `path` from, in order: the address the list gives for
/// it, then the web editor. OSG_WEB_FILES_URL, set for a test, replaces both.
fn download_urls(origin: &str, overridden: bool, source: Option<&String>, path: &str) -> Vec<String> {
    let site = format!("{origin}/{}", encode_path(path));
    if overridden {
        return vec![site];
    }
    source.cloned().into_iter().chain(std::iter::once(site)).collect()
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

/// Where this build keeps its copy of `path`: the plain name with the start
/// of the content's sha256 after it. A build with another version of the file
/// (a newer engine) keeps its own beside it, so going back to an older build
/// still finds that one's copy offline.
fn versioned_path(folder: &Path, path: &str, sha: &str) -> Option<PathBuf> {
    let file = kept_path(folder, path)?;
    let name = file.file_name()?.to_str()?.to_string();
    Some(file.with_file_name(format!("{name}.{}", sha.get(..16)?)))
}

/// Written beside its final name and then renamed, so a copy that is there is whole.
fn keep(file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    keep_with(file, bytes, |part, bytes| std::fs::write(part, bytes))
}

/// `keep`, writing the part with `write`: one that fails partway, on a full
/// disk say, leaves no part behind.
fn keep_with(file: &Path, bytes: &[u8], write: impl FnOnce(&Path, &[u8]) -> std::io::Result<()>) -> std::io::Result<()> {
    let dir = file.parent().ok_or_else(|| std::io::Error::other("no folder"))?;
    std::fs::create_dir_all(dir)?;
    let name = file.file_name().and_then(|name| name.to_str()).unwrap_or("picture");
    let part = dir.join(format!(".{name}.{}.{:?}.part", std::process::id(), std::thread::current().id()));
    if let Err(error) = write(&part, bytes) {
        let _ = std::fs::remove_file(&part);
        return Err(error);
    }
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
            // A stall ends a download, a slow line doesn't: the engine is
            // 29 MB, more than two minutes' work on a slow connection.
            .read_timeout(Duration::from_secs(30))
            .timeout(Duration::from_secs(15 * 60))
            .user_agent(concat!("OpenScreenshotGenerator/", env!("CARGO_PKG_VERSION")))
            .build()
            .unwrap_or_default()
    })
}

async fn download(url: String, stop: Stop<'_>) -> Result<Vec<u8>, String> {
    let mut response = tokio::select! {
        answer = client().get(&url).send() => answer.map_err(|error| error.to_string())?,
        () = stop.signalled() => return Err(STOPPED.into()),
    };
    if !response.status().is_success() {
        return Err(format!("answered {}", response.status()));
    }
    if response.content_length().is_some_and(|length| length > MAX_BYTES as u64) {
        return Err("is bigger than any file this app downloads".into());
    }
    let mut bytes = Vec::new();
    loop {
        let chunk = tokio::select! {
            chunk = response.chunk() => chunk.map_err(|error| error.to_string())?,
            () = stop.signalled() => return Err(STOPPED.into()),
        };
        let Some(chunk) = chunk else { break };
        bytes.extend_from_slice(&chunk);
        if bytes.len() > MAX_BYTES {
            return Err("is bigger than any file this app downloads".into());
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
            gates: Mutex::default(),
            unkept: Mutex::default(),
            retry_after: Duration::ZERO,
            pages: Mutex::default(),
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

    /// Whether no copy of a.png is kept, under either name.
    fn nothing_kept(files: &WebFiles<tauri::Wry>) -> bool {
        let folder = files.shared.folder.get().unwrap();
        !folder.join("data/projects/a.png").exists()
            && !versioned_path(folder, "data/projects/a.png", &sha256_hex(PNG)).unwrap().exists()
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
        web_files_from(origin, true, HashMap::new(), name)
    }

    fn web_files_from(origin: String, overridden: bool, sources: HashMap<String, String>, name: &str) -> Arc<WebFiles<tauri::Wry>> {
        let folder = std::env::temp_dir().join(format!("osg-web-files-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        Arc::new(WebFiles {
            carried: Box::new(NoAssets),
            shared: Arc::new(shared_for(folder)),
            origin,
            overridden,
            sources,
            received: Mutex::default(),
        })
    }

    #[test]
    fn a_stopped_download_ends_at_once_and_the_next_request_downloads_again() {
        let (origin, hits) = slow_site(Duration::from_secs(5), site_up());
        let files = web_files(origin, "stop");
        let asking = files.clone();
        let started = std::time::Instant::now();
        let ask = std::thread::spawn(move || asking.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned));
        std::thread::sleep(Duration::from_millis(300));
        files.shared.stop(&["/data/projects/a.png".to_string()], "main");
        assert_eq!(ask.join().unwrap(), None, "a stopped download answers with nothing");
        assert!(started.elapsed() < Duration::from_secs(2), "it ended at the stop, not when the site answered");
        assert!(nothing_kept(&files));
        assert_eq!(hits.load(Ordering::SeqCst), 1);

        // Asked for again, the next request downloads.
        files.shared.resume(&["/data/projects/a.png".to_string()], "main");
        let (origin, _) = slow_site(Duration::ZERO, site_up());
        let again = web_files_from(origin, true, HashMap::new(), "stop-again");
        assert_eq!(again.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned).as_deref(), Some(PNG));
        let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());
        let _ = std::fs::remove_dir_all(again.shared.folder.get().unwrap());
    }

    #[test]
    fn a_stop_holds_the_file_until_it_is_asked_for_again() {
        let (origin, hits) = slow_site(Duration::ZERO, site_up());
        let files = web_files(origin, "stop-hold");
        let path = "/data/projects/a.png".to_string();
        // A request the page made just before its stop can reach here after it.
        files.shared.stop(std::slice::from_ref(&path), "main");
        assert_eq!(files.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned), None);
        assert_eq!(hits.load(Ordering::SeqCst), 0, "nothing downloads after a stop");
        assert!(nothing_kept(&files));

        files.shared.resume(std::slice::from_ref(&path), "main");
        assert_eq!(files.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned).as_deref(), Some(PNG));
        assert_eq!(hits.load(Ordering::SeqCst), 1, "asked for again, it downloads");
        // A stop with the file kept still lets the kept copy through.
        files.shared.stop(std::slice::from_ref(&path), "main");
        assert_eq!(files.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned).as_deref(), Some(PNG));
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());
    }

    #[test]
    fn a_failure_from_before_a_stop_is_not_shared_with_a_request_made_after_it() {
        // A download whose request came in before a stop ends without the
        // file after a request made after it came in: the stop ended it, or
        // its bytes failed their check while the stop came in. That request
        // downloads for itself.
        let path = "data/projects/a.png";
        let (origin, hits) = slow_site(Duration::ZERO, site_up());
        let files = web_files(origin, "after-stop");
        let first = files.shared.arrive(path);
        files.shared.stop(&["/data/projects/a.png".to_string()], "main");
        files.shared.resume(&["/data/projects/a.png".to_string()], "main");
        let retry = files.shared.arrive(path);
        first.gate.failed.store(true, Ordering::Release);
        first.gate.last_since.store(first.since, Ordering::Release);
        first.gate.ended.fetch_add(1, Ordering::AcqRel);
        assert_eq!(files.answer(path, retry).as_deref(), Some(PNG), "it downloads for itself");
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());

        // With no stop in between, a failure answers every request that waited for it.
        let (origin, hits) = slow_site(Duration::ZERO, site_up());
        let failed = web_files(origin, "after-failure");
        let first = failed.shared.arrive(path);
        let waiting = failed.shared.arrive(path);
        first.gate.failed.store(true, Ordering::Release);
        first.gate.last_since.store(first.since, Ordering::Release);
        first.gate.ended.fetch_add(1, Ordering::AcqRel);
        assert_eq!(failed.answer(path, waiting), None);
        assert_eq!(hits.load(Ordering::SeqCst), 0, "no second attempt in the same burst");
        let _ = std::fs::remove_dir_all(failed.shared.folder.get().unwrap());
    }

    /// A stand-in for the website that answers its requests with `bodies` in
    /// turn, the last one from then on, and counts them.
    fn site_answering(bodies: Vec<&'static [u8]>) -> (String, Arc<std::sync::atomic::AtomicUsize>) {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let counted = hits.clone();
        std::thread::spawn(move || {
            for request in server.incoming_requests() {
                let turn = counted.fetch_add(1, Ordering::SeqCst);
                let body = bodies[turn.min(bodies.len() - 1)];
                let _ = request.respond(tiny_http::Response::from_data(body.to_vec()));
            }
        });
        (format!("http://127.0.0.1:{port}"), hits)
    }

    #[test]
    fn a_stop_while_bytes_that_fail_their_check_are_checked_lets_a_try_again_ask_the_site() {
        // The first answer is an outdated file. Stop and Resume come in while
        // it is checked, and so does the try again, before the first request
        // has ended: the try again asks the site itself.
        let (origin, hits) = site_answering(vec![OTHER_PNG, PNG]);
        let files = web_files(origin, "stop-while-checking");
        let path = "data/projects/a.png";
        let retry: Arc<Mutex<Option<Arrival>>> = Arc::default();
        let (shared, came) = (files.shared.clone(), retry.clone());
        *files.received.lock().unwrap() = Some(Box::new(move || {
            if came.lock().unwrap().is_some() {
                return;
            }
            shared.stop(&["/data/projects/a.png".to_string()], "main");
            shared.resume(&["/data/projects/a.png".to_string()], "main");
            *came.lock().unwrap() = Some(shared.arrive(path));
        }));
        assert_eq!(files.get(&AssetKey::from(path)).map(Cow::into_owned), None, "the outdated file failed its check");
        let retry = retry.lock().unwrap().take().expect("the try again came in while the first was checked");
        assert_eq!(files.answer(path, retry).as_deref(), Some(PNG), "the try again downloaded");
        assert_eq!(hits.load(Ordering::SeqCst), 2, "it sent a request of its own");
        let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());
    }

    #[test]
    fn a_stop_from_one_window_leaves_the_download_another_window_wants() {
        let (origin, hits) = slow_site(Duration::from_millis(800), site_up());
        let files = web_files(origin, "two-windows");
        let path = "/data/projects/a.png".to_string();
        files.shared.resume(std::slice::from_ref(&path), "main");
        files.shared.resume(std::slice::from_ref(&path), "project-2");
        let asking = files.clone();
        let started = std::time::Instant::now();
        let ask = std::thread::spawn(move || asking.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned));
        std::thread::sleep(Duration::from_millis(200));
        // One window stops; the other still wants the file.
        files.shared.stop(std::slice::from_ref(&path), "main");
        assert_eq!(ask.join().unwrap().as_deref(), Some(PNG), "the download went on for the other window");
        assert!(started.elapsed() >= Duration::from_millis(700));
        assert_eq!(hits.load(Ordering::SeqCst), 1);

        // Once the last window that wants it stops, the next download ends at once.
        let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());
        let (origin, _) = slow_site(Duration::from_secs(5), site_up());
        let alone = web_files(origin, "last-window");
        alone.shared.resume(std::slice::from_ref(&path), "project-2");
        let asking = alone.clone();
        let started = std::time::Instant::now();
        let ask = std::thread::spawn(move || asking.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned));
        std::thread::sleep(Duration::from_millis(200));
        alone.shared.stop(std::slice::from_ref(&path), "project-2");
        assert_eq!(ask.join().unwrap(), None);
        assert!(started.elapsed() < Duration::from_secs(2));
        let _ = std::fs::remove_dir_all(alone.shared.folder.get().unwrap());
    }

    /// The audit's case: a window's request failed and the window closed, so
    /// it never stopped. Another window's Stop must still end its own download.
    #[test]
    fn a_window_that_let_go_does_not_keep_another_windows_stop_from_ending_the_download() {
        let path = "/data/projects/a.png".to_string();
        for (how, let_go) in [
            ("its request ended", (|shared: &Shared| shared.release(&["/data/projects/a.png".to_string()], "project-1")) as fn(&Shared)),
            ("it closed", |shared: &Shared| shared.forget("project-1")),
        ] {
            let (origin, hits) = slow_site(Duration::from_secs(5), site_up());
            let files = web_files(origin, "let-go");
            // The first window wanted the file and never stopped it.
            files.shared.resume(std::slice::from_ref(&path), "project-1");
            let_go(&files.shared);
            files.shared.resume(std::slice::from_ref(&path), "main");
            let asking = files.clone();
            let started = std::time::Instant::now();
            let ask = std::thread::spawn(move || asking.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned));
            std::thread::sleep(Duration::from_millis(200));
            files.shared.stop(std::slice::from_ref(&path), "main");
            assert_eq!(ask.join().unwrap(), None, "{how}: the stop ended the download");
            assert!(started.elapsed() < Duration::from_secs(2), "{how}: at once");
            assert!(files.shared.kept("data/projects/a.png").is_none(), "{how}: nothing kept");
            assert_eq!(hits.load(Ordering::SeqCst), 1);
            let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());
        }
    }

    /// A window that closes or reloads mid-download ends a download only it
    /// wanted, and leaves one another window still wants.
    #[test]
    fn a_window_that_goes_ends_only_the_downloads_no_other_window_wants() {
        let path = "/data/projects/a.png".to_string();
        let (origin, _) = slow_site(Duration::from_secs(5), site_up());
        let alone = web_files(origin, "gone-alone");
        alone.shared.resume(std::slice::from_ref(&path), "project-1");
        let asking = alone.clone();
        let started = std::time::Instant::now();
        let ask = std::thread::spawn(move || asking.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned));
        std::thread::sleep(Duration::from_millis(200));
        alone.shared.forget("project-1");
        assert_eq!(ask.join().unwrap(), None, "nobody wants it any more");
        assert!(started.elapsed() < Duration::from_secs(2));
        let _ = std::fs::remove_dir_all(alone.shared.folder.get().unwrap());

        let (origin, hits) = slow_site(Duration::from_millis(800), site_up());
        let shared_by_two = web_files(origin, "gone-one-of-two");
        shared_by_two.shared.resume(std::slice::from_ref(&path), "project-1");
        shared_by_two.shared.resume(std::slice::from_ref(&path), "main");
        let asking = shared_by_two.clone();
        let ask = std::thread::spawn(move || asking.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned));
        std::thread::sleep(Duration::from_millis(200));
        shared_by_two.shared.forget("project-1");
        assert_eq!(ask.join().unwrap().as_deref(), Some(PNG), "the other window still wanted it");
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        // A window that wanted nothing changes nothing when it goes.
        shared_by_two.shared.forget("project-3");
        assert!(!shared_by_two.shared.gates.lock().unwrap()["data/projects/a.png"].held.load(Ordering::Acquire));
        let _ = std::fs::remove_dir_all(shared_by_two.shared.folder.get().unwrap());
    }

    /// A reload replaces the page mid-download. Its request ends first and
    /// its word that it ended (release) can come before the window's page
    /// hook (forget), or the hook can come first: either way a download
    /// nobody else wants ends, and nothing is kept.
    #[test]
    fn a_page_replaced_mid_download_ends_a_download_nobody_else_wants() {
        let path = "/data/projects/a.png".to_string();
        for (how, goes) in [
            ("its release came first", (|shared: &Shared| shared.release(&["/data/projects/a.png".to_string()], &wanter("main", Some("old-page")))) as fn(&Shared)),
            ("the page hook came first", |shared: &Shared| shared.forget("main")),
        ] {
            let (origin, hits) = slow_site(Duration::from_secs(5), site_up());
            let files = web_files(origin, "page-replaced");
            files.shared.resume(std::slice::from_ref(&path), &wanter("main", Some("old-page")));
            let asking = files.clone();
            let started = std::time::Instant::now();
            let ask = std::thread::spawn(move || asking.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned));
            std::thread::sleep(Duration::from_millis(200));
            goes(&files.shared);
            files.shared.forget("main");
            assert_eq!(ask.join().unwrap(), None, "{how}: the download ended");
            assert!(started.elapsed() < Duration::from_secs(2), "{how}: at once");
            assert!(files.shared.kept("data/projects/a.png").is_none(), "{how}: nothing kept");
            assert_eq!(hits.load(Ordering::SeqCst), 1);
            let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());
        }
    }

    /// A word from the page a reload replaced that comes late, after the new
    /// page asked for the file, speaks only for the old page.
    #[test]
    fn a_late_word_from_a_replaced_page_leaves_the_new_pages_download_alone() {
        let path = "/data/projects/a.png".to_string();
        let (origin, hits) = slow_site(Duration::from_millis(800), site_up());
        let files = web_files(origin, "late-word");
        files.shared.resume(std::slice::from_ref(&path), &wanter("main", Some("old-page")));
        files.shared.forget("main");
        files.shared.resume(std::slice::from_ref(&path), &wanter("main", Some("new-page")));
        let asking = files.clone();
        let ask = std::thread::spawn(move || asking.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned));
        std::thread::sleep(Duration::from_millis(200));
        files.shared.release(std::slice::from_ref(&path), &wanter("main", Some("old-page")));
        files.shared.stop(std::slice::from_ref(&path), &wanter("main", Some("old-page")));
        assert_eq!(ask.join().unwrap().as_deref(), Some(PNG), "the new page's download went on");
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        // Its own release, once its request ended, holds nothing back.
        files.shared.release(std::slice::from_ref(&path), &wanter("main", Some("new-page")));
        assert!(!files.shared.gates.lock().unwrap()["data/projects/a.png"].held.load(Ordering::Acquire));
        let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());
    }

    /// The audit's held-up call: an old page's Resume that arrives after its
    /// window loaded another page registers nothing, and neither does its
    /// late Stop, so the new page's own Stop still ends its download.
    #[test]
    fn a_word_that_arrives_after_its_page_has_gone_changes_nothing() {
        let path = "/data/projects/a.png".to_string();
        let (origin, hits) = slow_site(Duration::from_secs(5), site_up());
        let files = web_files(origin, "late-resume");
        let old = wanter("main", Some(&files.shared.page_of("main").to_string()));
        files.shared.forget("main");
        let new = wanter("main", Some(&files.shared.page_of("main").to_string()));
        assert_ne!(old, new, "the reload is another page");
        files.shared.resume(std::slice::from_ref(&path), &old);
        files.shared.resume(std::slice::from_ref(&path), &new);
        files.shared.stop(std::slice::from_ref(&path), &old);
        assert!(!files.shared.gates.lock().unwrap()["data/projects/a.png"].held.load(Ordering::Acquire), "the old page's stop held nothing");
        let asking = files.clone();
        let started = std::time::Instant::now();
        let ask = std::thread::spawn(move || asking.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned));
        std::thread::sleep(Duration::from_millis(200));
        files.shared.stop(std::slice::from_ref(&path), &new);
        assert_eq!(ask.join().unwrap(), None, "the new page's stop ended it");
        assert!(started.elapsed() < Duration::from_secs(2));
        assert!(files.shared.kept("data/projects/a.png").is_none(), "nothing kept");
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());
    }

    #[test]
    fn a_page_names_itself_within_its_window() {
        assert_eq!(wanter("main", Some("p1")), "main\np1");
        assert_eq!(wanter("main", Some("")), "main");
        assert_eq!(wanter("project-2", None), "project-2");
    }

    #[test]
    fn a_try_again_straight_after_stop_and_resume_downloads() {
        let (origin, hits) = slow_site(Duration::from_millis(1500), site_up());
        let files = web_files(origin, "try-again");
        let path = "/data/projects/a.png".to_string();
        let first = files.clone();
        let stopped = std::thread::spawn(move || first.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned));
        std::thread::sleep(Duration::from_millis(300));
        files.shared.stop(std::slice::from_ref(&path), "main");
        files.shared.resume(std::slice::from_ref(&path), "main");
        let again = files.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned);
        assert_eq!(stopped.join().unwrap(), None, "the stopped request answers with nothing");
        assert_eq!(again.as_deref(), Some(PNG), "the request after Resume downloads");
        assert_eq!(hits.load(Ordering::SeqCst), 2);
        let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());
    }

    /// The kept copy is a pipe here, so reading it waits for the test: a stop
    /// comes in while the request checks an outdated copy, and a resume after
    /// it (a new try by the page) doesn't bring the old request back.
    #[cfg(unix)]
    #[test]
    fn a_stop_while_the_kept_copy_is_checked_ends_that_request() {
        use std::io::Write;
        let (origin, hits) = slow_site(Duration::ZERO, site_up());
        let files = web_files(origin, "stop-checking");
        let path = "/data/projects/a.png".to_string();
        let kept = kept_path(files.shared.folder.get().unwrap(), "data/projects/a.png").unwrap();
        std::fs::create_dir_all(kept.parent().unwrap()).unwrap();
        assert!(std::process::Command::new("mkfifo").arg(&kept).status().unwrap().success());
        let asking = files.clone();
        let ask = std::thread::spawn(move || asking.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned));
        // Opening the pipe to write waits until the request opens it to read.
        let mut pipe = std::fs::OpenOptions::new().write(true).open(&kept).unwrap();
        files.shared.stop(std::slice::from_ref(&path), "main");
        files.shared.resume(std::slice::from_ref(&path), "main");
        pipe.write_all(OTHER_PNG).unwrap();
        drop(pipe);
        assert_eq!(ask.join().unwrap(), None, "the request the stop came in on ends");
        assert_eq!(hits.load(Ordering::SeqCst), 0, "and downloads nothing");
        let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());
    }

    #[test]
    fn sources_are_https_addresses_of_listed_files() {
        let sha = sha256_hex(PNG);
        let json = format!(
            r#"{{"files":{{"cutout/ort/e.wasm":"{sha}","data/projects/a.png":"{sha}"}},"sources":{{"cutout/ort/e.wasm":"https://cdn.example/e.wasm","data/projects/a.png":"http://cdn.example/a.png","data/projects/gone.png":"https://cdn.example/gone.png"}}}}"#
        );
        let files = parse_list(json.as_bytes());
        let sources = parse_sources(json.as_bytes(), &files);
        assert_eq!(sources, HashMap::from([("cutout/ort/e.wasm".to_string(), "https://cdn.example/e.wasm".to_string())]));
        let spaced = format!(r#"{{"files":{{"e.wasm":"{sha}"}},"sources":{{"e.wasm":"https://cdn.example/e .wasm"}}}}"#);
        assert!(parse_sources(spaced.as_bytes(), &parse_list(spaced.as_bytes())).is_empty());
        let plain = format!(r#"{{"files":{{"data/projects/a.png":"{sha}"}}}}"#);
        assert_eq!(parse_list(plain.as_bytes()).len(), 1, "a list without sources still reads");
        assert!(parse_sources(plain.as_bytes(), &parse_list(plain.as_bytes())).is_empty());
    }

    #[test]
    fn a_file_tries_its_own_address_first_and_a_test_site_replaces_every_address() {
        let source = "https://cdn.example/e.wasm".to_string();
        let site = "https://editor.openscrgen.app";
        assert_eq!(download_urls(site, false, Some(&source), "cutout/ort/e.wasm"), vec![source.clone(), format!("{site}/cutout/ort/e.wasm")]);
        assert_eq!(download_urls(site, false, None, "data/projects/a b.png"), vec![format!("{site}/data/projects/a%20b.png")]);
        assert_eq!(download_urls("http://127.0.0.1:9123", true, Some(&source), "cutout/ort/e.wasm"), vec!["http://127.0.0.1:9123/cutout/ort/e.wasm".to_string()]);
    }

    #[test]
    fn a_file_whose_own_address_fails_comes_from_the_site_and_one_whose_address_works_never_asks_it() {
        let path = "data/projects/a.png";
        let (down, down_hits) = site_sending(Duration::ZERO, Arc::new(AtomicBool::new(false)), PNG);
        let (site, site_hits) = slow_site(Duration::ZERO, site_up());
        let files = web_files_from(site, false, HashMap::from([(path.to_string(), format!("{down}/a.png"))]), "fallback");
        assert_eq!(files.get(&AssetKey::from(path)).map(Cow::into_owned).as_deref(), Some(PNG));
        assert_eq!((down_hits.load(Ordering::SeqCst), site_hits.load(Ordering::SeqCst)), (1, 1));
        let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());

        let (wrong, _) = site_sending(Duration::ZERO, site_up(), OTHER_PNG);
        let (site, site_hits) = slow_site(Duration::ZERO, site_up());
        let files = web_files_from(site, false, HashMap::from([(path.to_string(), format!("{wrong}/a.png"))]), "wrong-source");
        assert_eq!(files.get(&AssetKey::from(path)).map(Cow::into_owned).as_deref(), Some(PNG), "a source with other bytes doesn't count");
        assert_eq!(site_hits.load(Ordering::SeqCst), 1);
        let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());

        let (source, source_hits) = slow_site(Duration::ZERO, site_up());
        let (site, site_hits) = slow_site(Duration::ZERO, site_up());
        let files = web_files_from(site, false, HashMap::from([(path.to_string(), format!("{source}/a.png"))]), "source");
        assert_eq!(files.get(&AssetKey::from(path)).map(Cow::into_owned).as_deref(), Some(PNG));
        assert_eq!((source_hits.load(Ordering::SeqCst), site_hits.load(Ordering::SeqCst)), (1, 0));
        let _ = std::fs::remove_dir_all(files.shared.folder.get().unwrap());
    }

    #[test]
    fn a_picture_asked_for_six_times_at_once_downloads_once() {
        let (origin, hits) = slow_site(Duration::from_millis(400), site_up());
        let files = web_files(origin, "once");
        let answers = ask_at_once(&files, 6);
        assert!(answers.iter().all(|answer| answer.as_deref() == Some(PNG)));
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        let kept = versioned_path(files.shared.folder.get().unwrap(), "data/projects/a.png", &sha256_hex(PNG)).unwrap();
        assert_eq!(std::fs::read(kept).unwrap(), PNG);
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
        assert!(nothing_kept(&files));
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
        let kept = versioned_path(files.shared.folder.get().unwrap(), "data/projects/a.png", &sha256_hex(PNG)).unwrap();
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
    fn a_newer_version_is_kept_beside_the_older_build_s_copy() {
        // An older build kept OTHER_PNG under the plain name; this build lists PNG.
        let (origin, hits) = slow_site(Duration::ZERO, site_up());
        let files = web_files(origin, "versions");
        let folder = files.shared.folder.get().unwrap().clone();
        let plain = folder.join("data/projects/a.png");
        keep(&plain, OTHER_PNG).unwrap();
        assert_eq!(files.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned).as_deref(), Some(PNG));
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        assert_eq!(std::fs::read(versioned_path(&folder, "data/projects/a.png", &sha256_hex(PNG)).unwrap()).unwrap(), PNG);
        assert_eq!(std::fs::read(&plain).unwrap(), OTHER_PNG, "the older build's copy is left as it was");

        // Back on the older build, offline: its copy is there.
        let (down, down_hits) = slow_site(Duration::ZERO, Arc::new(AtomicBool::new(false)));
        let older: Arc<WebFiles<tauri::Wry>> = Arc::new(WebFiles {
            carried: Box::new(NoAssets),
            shared: Arc::new(Shared {
                list: HashMap::from([("data/projects/a.png".to_string(), sha256_hex(OTHER_PNG))]),
                folder: OnceLock::from(folder.clone()),
                gates: Mutex::default(),
                unkept: Mutex::default(),
                retry_after: Duration::ZERO,
                pages: Mutex::default(),
            }),
            origin: down,
            overridden: true,
            sources: HashMap::new(),
            received: Mutex::default(),
        });
        assert_eq!(older.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned).as_deref(), Some(OTHER_PNG));
        assert_eq!(down_hits.load(Ordering::SeqCst), 0, "nothing asked of the network");
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn a_file_that_cannot_be_written_is_held_for_the_run() {
        let (origin, hits) = slow_site(Duration::ZERO, site_up());
        let files = web_files(origin, "unwritable");
        // A file where the folder should be: nothing can be written under it.
        let folder = files.shared.folder.get().unwrap().clone();
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::write(&folder, b"not a folder").unwrap();
        assert_eq!(files.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned).as_deref(), Some(PNG));
        assert!(files.shared.missing(vec!["/data/projects/a.png".into()]).is_empty(), "it counts as here");
        assert_eq!(files.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned).as_deref(), Some(PNG));
        assert_eq!(hits.load(Ordering::SeqCst), 1, "downloaded once for the run");

        // The folder can be written again: the next time the copy is asked
        // for, it goes there, so the next launch has it offline.
        std::fs::remove_file(&folder).unwrap();
        assert!(files.shared.missing(vec!["/data/projects/a.png".into()]).is_empty());
        let kept = versioned_path(&folder, "data/projects/a.png", &sha256_hex(PNG)).unwrap();
        assert_eq!(std::fs::read(&kept).unwrap(), PNG, "written to the folder");
        assert!(files.shared.unkept.lock().unwrap().is_empty(), "and no longer held");
        // The next launch, offline: the copy comes from the folder.
        let (down, down_hits) = slow_site(Duration::ZERO, Arc::new(AtomicBool::new(false)));
        let next_launch: Arc<WebFiles<tauri::Wry>> = Arc::new(WebFiles {
            carried: Box::new(NoAssets),
            shared: Arc::new(shared_for(folder.clone())),
            origin: down,
            overridden: true,
            sources: HashMap::new(),
            received: Mutex::default(),
        });
        assert_eq!(next_launch.get(&AssetKey::from("data/projects/a.png")).map(Cow::into_owned).as_deref(), Some(PNG));
        assert_eq!(down_hits.load(Ordering::SeqCst), 0, "nothing asked of the network");
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn a_write_that_fails_partway_leaves_no_part_behind() {
        let dir = std::env::temp_dir().join(format!("osg-web-files-part-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let file = dir.join("data").join("projects").join("a.png");
        let failed = keep_with(&file, PNG, |part, bytes| {
            std::fs::write(part, &bytes[..bytes.len() / 2])?;
            Err(std::io::Error::other("no space left on the disk"))
        });
        assert!(failed.is_err());
        let left: Vec<_> = std::fs::read_dir(file.parent().unwrap()).unwrap().flatten().map(|entry| entry.file_name()).collect();
        assert!(left.is_empty(), "nothing left in the folder: {left:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_download_that_is_not_the_listed_picture_is_neither_shown_nor_kept() {
        let (origin, hits) = site_sending(Duration::from_millis(10), site_up(), OTHER_PNG);
        let files = web_files(origin, "other");
        assert_eq!(ask_at_once(&files, 1)[0], None);
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        assert!(nothing_kept(&files));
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
            gates: Mutex::default(),
            unkept: Mutex::default(),
            retry_after: Duration::ZERO,
            pages: Mutex::default(),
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
