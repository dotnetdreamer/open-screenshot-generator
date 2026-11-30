// GitHub: one secret gist per project.
//
// Gists hold text, not binaries, so everything that is not the manifest travels
// base64 encoded in a file of its own: imported fonts, and since images were
// allowed here, uploaded screenshots too. Recordings are still refused with a
// pointer at Drive, because silently dropping a 40MB recording would be worse
// than not saving.
//
// The line between the two is GitHub's, not ours. A gist file past ten
// megabytes cannot be read back through the API at all -- the docs say clone
// the gist instead -- and base64 spends four bytes for every three, so anything
// over ~7.5MB raw would upload and then be unopenable. Screenshots sit far
// under that; recordings sit far over it. Per FILE, which is why each image
// gets its own rather than sharing one media.json: a project with forty
// screenshots is fine, and nothing caps the total but GitHub's 300 files.
//
// Auth differs by build for a reason unrelated to the webview engine:
//   web     - a popup sign-in brokered by the Cloudflare Worker in
//             workers/github-oauth. GitHub's token exchange needs a client
//             secret and its OAuth endpoints send no CORS headers, so the
//             browser cannot finish the flow alone; the Worker holds the
//             secret and does nothing else. With no Worker configured this
//             falls back to a pasted token, which still works.
//   desktop - the real device flow, which needs no secret at all. Requests go
//             through the Tauri HTTP bridge, which is not subject to CORS.
//
// The gist REST API itself (api.github.com) does send CORS headers, so reads
// and writes work from the browser once a token exists.

import { isTauri } from '@/lib/desktop';
import {
  AccountAuthError,
  AccountBlockedError,
  AccountCancelledError,
  StorageBusyError,
  whenNotBusy,
  type AccountSaveOptions,
  type Account,
  type AccountSession,
  type CloudProvider,
  type CloudProjectSummary,
  type LibraryRemote,
  type ProgressFn,
  type ProjectBundle,
  type ProjectManifest,
  type RemoteLibraryList,
  type RemoteLibraryState,
  type SignInOptions,
} from '../types';
import { deviceOfListFile, FENCE_TEXT, LEGACY_DEVICE, LEGACY_LIST, listFileName, readListFile } from '../libraryFiles';
import { bridgeFetch, formEncode, randomState, requestJson, throwConnectionFailure, throwIfSignInCancelled } from '../transport';
import { SyncRefusedError, type SyncFolder, type SyncRemote } from '@/lib/sync/types';
import {
  base64ToBlob,
  blobToBase64,
  decodeFontPayloads,
  encodeFontPayloads,
  fontBytes,
  formatBytes,
} from '../projectBundle';

const CLIENT_ID = process.env.NEXT_PUBLIC_GITHUB_CLIENT_ID ?? '';
/** Base URL of the sign-in Worker. Empty = fall back to a pasted token. */
const OAUTH_PROXY = (process.env.NEXT_PUBLIC_GITHUB_OAUTH_PROXY ?? '').replace(/\/$/, '');
/** Must match MESSAGE_SOURCE in workers/github-oauth/src/index.js. */
const MESSAGE_SOURCE = 'abs-github-oauth';
const API = 'https://api.github.com';
const MANIFEST_FILE = 'project.json';
/**
 * Imported fonts, base64 in their own gist file. A gist holds text only, which
 * rules out video, but a font is small enough to survive the encoding, and
 * keeping it out of project.json means the manifest stays readable in GitHub's
 * viewer. Absent unless the project uses an imported family.
 */
const FONTS_FILE = 'fonts.json';
/**
 * One uploaded image per file, base64, named by its media id.
 *
 * A file each rather than one bundle for two reasons. The ten megabyte ceiling
 * below is per FILE, so sharing one would make a project's tenth screenshot
 * fail because of the nine before it. And a save only rewrites the images that
 * changed, which a single blob-of-everything cannot do.
 */
const MEDIA_PREFIX = 'media-';
/** What a media file is called in the gist. `.b64` so GitHub shows it as text. */
function mediaFileName(id: string): string {
  return `${MEDIA_PREFIX}${id}.b64`;
}
/** The media id back out of a gist file name, or null for somebody else's file. */
function mediaIdFromFileName(name: string): string | null {
  if (!name.startsWith(MEDIA_PREFIX) || !name.endsWith('.b64')) return null;
  return name.slice(MEDIA_PREFIX.length, -'.b64'.length) || null;
}

/**
 * Ceiling on a single gist file, and the reason both caps below exist.
 *
 * GitHub truncates a file over 1MB in API responses, which `readGistFile`
 * already handles by following `raw_url`. Ten is the one that cannot be worked
 * around: past it the docs say the contents are not retrievable through the API
 * at all and the gist has to be cloned. A payload over this would upload
 * happily and then never open again, so it is refused before it goes up.
 */
const MAX_GIST_FILE_BYTES = 10 * 1024 * 1024;
/**
 * The same ceiling expressed in RAW bytes, which is what the user is shown.
 *
 * A gist carries blobs base64 encoded, four bytes on the wire for every three
 * of payload, so the raw figure has to be compared against three quarters of
 * the real limit or the guard passes something GitHub then refuses.
 */
const MAX_GIST_RAW_BYTES = Math.floor((MAX_GIST_FILE_BYTES * 3) / 4);
/**
 * GitHub returns at most 300 files per gist and tells you to clone for the
 * rest, so a project past that would come back missing its later screenshots.
 * The manifest and fonts.json take two of them.
 */
const MAX_GIST_FILES = 300;
const MAX_GIST_MEDIA_FILES = MAX_GIST_FILES - 2;
/** Marks a gist as ours, and carries the project id so re-saves overwrite. */
const DESCRIPTION_TAG = '[open-screenshot-generator]';
const API_VERSION_HEADERS = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
};

function authHeaders(session: AccountSession): Record<string, string> {
  return { ...API_VERSION_HEADERS, Authorization: `Bearer ${session.accessToken}` };
}

async function githubJson<T>(
  session: AccountSession,
  path: string,
  init: RequestInit = {}
): Promise<T> {
  try {
    return await requestJson<T>(`${API}${path}`, {
      ...init,
      headers: { ...authHeaders(session), ...(init.headers as Record<string, string> | undefined) },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/HTTP 401/.test(message)) {
      throw new AccountAuthError('Your GitHub token is no longer valid. Please connect again.');
    }
    if (/HTTP 403/.test(message) && /rate limit/i.test(message)) {
      throw new Error('GitHub rate limit reached. Try again in a few minutes.');
    }
    if (/HTTP 404/.test(message)) {
      throw new Error('That gist no longer exists, or the token cannot see it (needs gist access).');
    }
    // "Gist cannot be updated": another change to the same gist is under way.
    if (/HTTP 409/.test(message)) throw new StorageBusyError();
    throw error;
  }
}

async function fetchAccount(accessToken: string, signal?: AbortSignal): Promise<Account> {
  const user = await requestJson<{ id: number; login: string; name?: string; email?: string; avatar_url?: string }>(
    `${API}/user`,
    { signal, headers: { ...API_VERSION_HEADERS, Authorization: `Bearer ${accessToken}` } }
  ).catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    if (/HTTP 401/.test(message)) throw new AccountAuthError('That GitHub token was rejected.');
    throw error;
  });
  throwIfSignInCancelled(signal);

  return {
    id: String(user.id),
    name: user.name || user.login,
    email: user.email ?? undefined,
    avatarUrl: user.avatar_url,
  };
}

// --- web popup sign-in ------------------------------------------------------

/** True when a sign-in Worker is configured, so the web build can show a real button. */
export function hasGithubLogin(): boolean {
  return !!OAUTH_PROXY;
}

/**
 * The scopes a sign-in asks GitHub for: always `gist`, which saving projects
 * needs, and whichever extra ones the caller names. Only scopes from this
 * list are passed on, and the sign-in Worker checks the same list.
 */
const EXTRA_SCOPES = new Set(['public_repo']);

export function githubScope(extra: string[] = []): string {
  return ['gist', ...extra.filter((scope) => EXTRA_SCOPES.has(scope))].join(' ');
}

function encodeState(payload: { n: string; o: string }): string {
  return btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Open GitHub in a popup and wait for the Worker to post the token back.
 *
 * A popup rather than a full-page redirect: this is an editor, and navigating
 * the whole tab away would throw out whatever the user has on the canvas.
 */
function signInWebPopup(options: SignInOptions = {}): Promise<AccountSession> {
  return new Promise((resolve, reject) => {
    throwIfSignInCancelled(options.signal);
    const nonce = randomState();
    const state = encodeState({ n: nonce, o: window.location.origin });
    const proxyOrigin = new URL(OAUTH_PROXY).origin;

    const opened = window.open(
      `${OAUTH_PROXY}/start?state=${encodeURIComponent(state)}&scope=${encodeURIComponent(githubScope(options.scopes))}`,
      'abs-github-signin',
      'width=620,height=780,menubar=no,toolbar=no'
    );
    if (!opened) {
      reject(new Error('Your browser blocked the sign-in window. Allow popups for this site and try again.'));
      return;
    }
    // Bound to a non-nullable local so the callbacks below can use it.
    const popup = opened;

    let settled = false;
    const accountController = new AbortController();
    let accountInFlight = false;
    // Set the moment a usable message arrives. The popup closes itself right
    // after posting, so without this the "did the user close it?" watchdog
    // races the account lookup and reports a cancellation on every success.
    let resultInFlight = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      clearInterval(closedTimer);
      clearTimeout(timeout);
      options.signal?.removeEventListener('abort', onAbort);
      if (accountInFlight) accountController.abort();
      fn();
    };

    function onMessage(event: MessageEvent) {
      if (settled || resultInFlight) return;
      // Only the Worker may deliver a token, and only for the sign-in we started.
      if (event.origin !== proxyOrigin) return;
      const data = event.data as { source?: string; nonce?: string; token?: string; error?: string };
      if (data?.source !== MESSAGE_SOURCE || data.nonce !== nonce) return;
      resultInFlight = true;

      if (data.error) {
        finish(() =>
          /denied|cancel/i.test(data.error!)
            ? reject(new AccountCancelledError('GitHub access was declined.'))
            : reject(new Error(data.error!))
        );
        return;
      }
      if (!data.token) {
        finish(() => reject(new Error('GitHub did not return a token.')));
        return;
      }
      const token = data.token;
      accountInFlight = true;
      fetchAccount(token, accountController.signal).then(
        (account) => {
          accountInFlight = false;
          finish(() => resolve({ provider: 'github', account, accessToken: token }));
        },
        (error) => {
          accountInFlight = false;
          finish(() => reject(error));
        }
      );
    }

    function onAbort() {
      finish(() => {
        popup.close();
        reject(new AccountCancelledError());
      });
    }

    // The popup cannot tell us it was dismissed, so watch for it disappearing.
    // A close that follows a delivered token is the normal ending, not a cancel.
    const closedTimer = setInterval(() => {
      if (popup.closed && !resultInFlight) finish(() => reject(new AccountCancelledError()));
    }, 500);

    const timeout = setTimeout(() => {
      finish(() => {
        popup.close();
        reject(new Error('The sign-in window timed out. Please try again.'));
      });
    }, 5 * 60 * 1000);

    window.addEventListener('message', onMessage);
    options.signal?.addEventListener('abort', onAbort, { once: true });
    if (options.signal?.aborted) onAbort();
  });
}

// --- desktop device flow ----------------------------------------------------

async function signInDesktop(options: SignInOptions = {}): Promise<AccountSession> {
  throwIfSignInCancelled(options.signal);
  if (!CLIENT_ID) throw new Error('GitHub device sign-in needs NEXT_PUBLIC_GITHUB_CLIENT_ID.');

  const start = await requestJson<{
    device_code: string;
    user_code: string;
    verification_uri: string;
    expires_in: number;
    interval: number;
  }>('https://github.com/login/device/code', {
    signal: options.signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: formEncode({ client_id: CLIENT_ID, scope: githubScope(options.scopes) }),
  });

  throwIfSignInCancelled(options.signal);
  options.onUserCode?.({ userCode: start.user_code, verificationUri: start.verification_uri });

  const deadline = Date.now() + start.expires_in * 1000;
  let intervalMs = Math.max(start.interval, 5) * 1000;

  while (Date.now() < deadline) {
    throwIfSignInCancelled(options.signal);
    await sleep(intervalMs, options.signal);

    const poll = await requestJson<{
      access_token?: string;
      error?: string;
      interval?: number;
    }>('https://github.com/login/oauth/access_token', {
      signal: options.signal,
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: formEncode({
        client_id: CLIENT_ID,
        device_code: start.device_code,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
    });

    throwIfSignInCancelled(options.signal);
    if (poll.access_token) {
      const account = await fetchAccount(poll.access_token, options.signal);
      throwIfSignInCancelled(options.signal);
      return { provider: 'github', account, accessToken: poll.access_token };
    }
    switch (poll.error) {
      case 'authorization_pending':
        break; // keep waiting
      case 'slow_down':
        intervalMs += (poll.interval ?? 5) * 1000;
        break;
      case 'access_denied':
        throw new AccountCancelledError('GitHub access was declined.');
      case 'expired_token':
        throw new Error('The sign-in code expired. Please try again.');
      default:
        if (poll.error) throw new Error(`GitHub sign-in failed: ${poll.error}`);
    }
  }
  throw new Error('The sign-in code expired. Please try again.');
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    throwIfSignInCancelled(signal);
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(new AccountCancelledError());
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// --- gist helpers -----------------------------------------------------------

interface GistFile {
  filename: string;
  size?: number;
  truncated?: boolean;
  content?: string;
  raw_url?: string;
}

interface Gist {
  id: string;
  description?: string;
  updated_at: string;
  /** In both the list and a single read. Synced parts of the app use only secret gists. */
  public?: boolean;
  created_at?: string;
  files: Record<string, GistFile>;
  /**
   * Revisions, newest first, on a single gist read. Absent from the list
   * endpoint, so it is only ever there after `GET /gists/{id}`, and it is the
   * fallback for the stamp when the commits endpoint cannot be reached.
   */
  history?: { version: string; committed_at?: string }[];
}

function describe(manifest: ProjectManifest): string {
  return `${manifest.name} ${DESCRIPTION_TAG}#${manifest.id}`;
}

function projectIdOf(gist: Gist): string | null {
  const match = gist.description?.match(/\[open-screenshot-generator\]#(.+)$/);
  return match ? match[1] : null;
}

function nameOf(gist: Gist): string {
  const description = gist.description ?? '';
  const index = description.indexOf(DESCRIPTION_TAG);
  const name = index > 0 ? description.slice(0, index).trim() : description;
  return name || 'Untitled project';
}

/**
 * Gist responses truncate files over ~1MB, and a project with inlined images
 * clears that easily, so fall back to the raw URL when GitHub says so.
 */
/**
 * Every gist on the account, following GitHub's paging to the end.
 *
 * The same correctness point the Drive listing makes, and it is not about
 * speed: a truncated list makes `findAccountProject` answer "not saved" for a
 * project that IS saved, so the overwrite prompt is skipped, and the lookup
 * inside `saveProject` then POSTs a SECOND gist on top of the first. The user
 * who is most exposed is the one with the most gists.
 *
 * `githubJson` hands back only the parsed body, so there is no Link header to
 * follow: stop on a short page. The upper bound is a backstop, not a limit
 * anybody should reach.
 */
async function listOwnGists(session: AccountSession, signal?: AbortSignal): Promise<Gist[]> {
  const all: Gist[] = [];
  for (let page = 1; page <= 30; page += 1) {
    const batch = await githubJson<Gist[]>(session, `/gists?per_page=100&page=${page}`, { signal });
    if (!batch?.length) break;
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

async function readGistFile(file: GistFile, signal?: AbortSignal): Promise<string> {
  if (file.content && !file.truncated) return file.content;
  if (!file.raw_url) throw new Error('This gist is missing its project data.');
  const doFetch = await bridgeFetch();
  // Same reason requestJson sets it: a raw gist URL is served cacheable, and a
  // stale one here means opening the document as it was, not as it is.
  const response = await doFetch(file.raw_url, { cache: 'no-store', signal }).catch(throwConnectionFailure(file.raw_url));
  if (!response.ok) throw new Error(`Could not read the gist contents (HTTP ${response.status}).`);
  return response.text().catch(throwConnectionFailure(file.raw_url));
}

// --- provider ---------------------------------------------------------------

export const githubProvider: CloudProvider = {
  id: 'github',
  label: 'GitHub',
  supportsVideo: false,
  configHint: 'GitHub device sign-in needs NEXT_PUBLIC_GITHUB_CLIENT_ID. See docs/ACCOUNT-SYNC.md.',

  isConfigured() {
    // Web always works: with a Worker it is a real login, without one the user
    // can still paste a token.
    return isTauri() ? !!CLIENT_ID : true;
  },

  async signIn(options: SignInOptions = {}): Promise<AccountSession> {
    throwIfSignInCancelled(options.signal);
    if (isTauri() && CLIENT_ID) return signInDesktop(options);

    // A pasted token always wins when one is supplied, so the fallback stays
    // available even where the Worker is configured.
    const token = options.token?.trim();
    if (token) {
      const account = await fetchAccount(token, options.signal);
      throwIfSignInCancelled(options.signal);
      return { provider: 'github', account, accessToken: token };
    }

    if (!isTauri() && hasGithubLogin()) return signInWebPopup(options);
    throw new Error('Paste a GitHub token with gist access to continue.');
  },

  async signOut(): Promise<void> {
    // Nothing to revoke: a PAT is owned by the user and a device-flow grant is
    // revoked from GitHub settings. Clearing the local session is enough.
  },

  async ensureFreshSession(session: AccountSession): Promise<AccountSession> {
    return session; // GitHub tokens here do not expire on a timer
  },

  async listProjects(session: AccountSession): Promise<CloudProjectSummary[]> {
    const gists = await listOwnGists(session);
    return gists
      .filter((gist) => gist.description?.includes(DESCRIPTION_TAG))
      .map((gist) => ({
        remoteId: gist.id,
        projectId: projectIdOf(gist) ?? gist.id,
        name: nameOf(gist),
        modifiedAt: new Date(gist.updated_at),
        size: gist.files?.[MANIFEST_FILE]?.size,
      }));
  },

  async saveProject(
    session: AccountSession,
    bundle: ProjectBundle,
    onProgress?: ProgressFn,
    options: AccountSaveOptions = {}
  ): Promise<CloudProjectSummary> {
    // Defaults match what the Save button has always done, so the manual path
    // reads as it did before an unattended one existed.
    const { sweepOrphans = true } = options;

    // Recordings, and only recordings. This refusal is the feature: it is the
    // difference between telling somebody their video cannot go here and
    // silently saving a project whose video elements are dead on the other
    // side. Images used to share it, which was wrong -- a 200KB screenshot was
    // being turned away for a limit only a 40MB recording reaches.
    const videos = bundle.media.filter((item) => item.meta.mimeType.startsWith('video/'));
    if (videos.length) {
      const size = videos.reduce((sum, item) => sum + item.blob.size, 0);
      throw new AccountBlockedError(
        `This project has ${videos.length} screen recording${videos.length > 1 ? 's' : ''} ` +
          `(${formatBytes(size)}). A gist cannot hold video. ` +
          'Connect Google Drive to save it with them'
      );
    }

    const images = bundle.media.filter((item) => !item.meta.mimeType.startsWith('video/'));

    // Named rather than counted, because "one of your images is too big" sends
    // the user hunting through forty of them.
    const tooBig = images.find((item) => item.blob.size > MAX_GIST_RAW_BYTES);
    if (tooBig) {
      throw new AccountBlockedError(
        `"${tooBig.meta.name}" is ${formatBytes(tooBig.blob.size)}, over the ` +
          `${formatBytes(MAX_GIST_RAW_BYTES)} a gist can hold in one file. ` +
          'Connect Google Drive to save it, or replace that file with a smaller one'
      );
    }

    if (images.length > MAX_GIST_MEDIA_FILES) {
      throw new AccountBlockedError(
        `This project has ${images.length} images, and a gist holds ${MAX_GIST_MEDIA_FILES}. ` +
          'Connect Google Drive to save it whole'
      );
    }

    if (fontBytes(bundle) > MAX_GIST_RAW_BYTES) {
      throw new AccountBlockedError(
        `This project's imported fonts come to ${formatBytes(fontBytes(bundle))}. ` +
          'That is too much for a gist. Connect Google Drive to save it with its fonts'
      );
    }

    // A known gist id is never re-derived from a listing, which is what removes
    // the case where a user with more than 100 gists falls off the end of it and
    // a second copy of their project gets created instead. Whether the gist is
    // then READ is a separate question, answered just below.
    let existing: Gist | undefined;
    // Whether `existing.files` is the gist's real file list or an empty stand
    // in. Only a real one can sweep dead files or notice a missing image, so
    // the two paths below differ in whether they pay to get one.
    let knowsRemoteFiles = false;
    if (options.knownRemoteId) {
      existing = { id: options.knownRemoteId, updated_at: '', files: {} };
      // A save somebody clicked reads the gist first, and pays for it: this
      // response carries every file's content, so an image heavy project pulls
      // its own screenshots back down to learn their names. That buys the two
      // things only a real file list can do -- sweeping images the project
      // stopped using, and re-sending one that has gone missing upstream -- and
      // it is one request against the hundred item listing the other branch
      // runs. An unattended push never comes through here: it sets
      // sweepOrphans false precisely so a timer stays cheap and touches
      // nothing it was not told about.
      if (sweepOrphans) {
        onProgress?.('Checking the gist', 0.1);
        existing = await githubJson<Gist>(session, `/gists/${options.knownRemoteId}`);
        knowsRemoteFiles = true;
      }
    } else {
      knowsRemoteFiles = true;
      onProgress?.('Looking for an existing gist', 0.1);
      const gists = await listOwnGists(session);
      existing = gists.find((gist) => projectIdOf(gist) === bundle.manifest.id);
    }

    const files: Record<string, { content: string } | null> = {
      [MANIFEST_FILE]: { content: JSON.stringify(bundle.manifest) },
    };
    if (bundle.fonts.length) {
      onProgress?.('Encoding fonts', 0.3);
      files[FONTS_FILE] = {
        content: JSON.stringify({ fontData: await encodeFontPayloads(bundle.fonts) }),
      };
    } else if (existing?.files?.[FONTS_FILE]) {
      // The project dropped its last imported font; null deletes the file.
      // Only reachable when the gist was actually read, so a font removal is
      // tidied up by a save somebody clicked and never by an unattended one.
      files[FONTS_FILE] = null;
    }

    // What is already up there.
    //
    // The two sources are not equal and are deliberately not merged. A real
    // file list is the truth, so a manual save REPAIRS: an image the link row
    // claims was pushed but which is no longer in the gist gets sent again.
    // Merging the hint in would suppress exactly that upload and leave the
    // manifest pointing at a file nobody will ever find. The hint is only
    // trusted where there is nothing better, and there the cost of it being
    // stale is one blank image until the next save by hand puts it right.
    const alreadyThere = new Set<string>();
    if (knowsRemoteFiles) {
      for (const name of Object.keys(existing?.files ?? {})) {
        const id = mediaIdFromFileName(name);
        if (id) alreadyThere.add(id);
      }
    } else {
      for (const id of options.knownMediaIds ?? []) alreadyThere.add(id);
    }

    // Skipping what is already up is the same call Drive makes, and for a
    // stronger reason here: a blob is immutable under its id (an edited image
    // is a new asset row, not new bytes under the old id), so a file already
    // present is by definition the right one. Without this an unattended push
    // would base64 and re-upload every screenshot in the project every minute.
    const toEncode = images.filter((item) => !alreadyThere.has(item.meta.id));
    for (const [index, item] of toEncode.entries()) {
      onProgress?.(
        `Encoding image ${index + 1} of ${toEncode.length}`,
        0.3 + 0.2 * ((index + 1) / toEncode.length)
      );
      files[mediaFileName(item.meta.id)] = { content: await blobToBase64(item.blob) };
    }

    // Drop images the project stopped using, so a gist does not accumulate dead
    // screenshots. Skipped unattended for the reason sweepOrphans exists: the
    // list is decided from a local IndexedDB read, a gist file delete does not
    // go to a trash, and a browser that evicted its media table would have this
    // remove the last copies. Only reachable on the slow path anyway, which is
    // the only one that knows what files the gist actually has.
    if (sweepOrphans && knowsRemoteFiles) {
      const keep = new Set(images.map((item) => item.meta.id));
      for (const name of Object.keys(existing?.files ?? {})) {
        const id = mediaIdFromFileName(name);
        if (id && !keep.has(id)) files[name] = null;
      }
    }

    const payload = { description: describe(bundle.manifest), files };

    onProgress?.('Uploading project', 0.5);
    const saved = existing
      ? await githubJson<Gist>(session, `/gists/${existing.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
      : await githubJson<Gist>(session, '/gists', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, public: false }),
        });

    onProgress?.('Saved', 1);
    // Every gist write is a git commit, so the sha of the one just made is the
    // stamp. The write response normally carries it at the front of `history`
    // and it costs nothing; the follow up read is the fallback for when it does
    // not, and it is worth the extra request because a null stamp here is not a
    // small loss: it would leave `link.stamp` null forever, and the conflict
    // check is written to skip a null rather than block on one, so GitHub would
    // silently degrade to last writer wins.
    let stamp = saved.history?.[0]?.version ?? null;
    if (!stamp) {
      stamp =
        (await githubJson<{ version: string }[]>(session, `/gists/${saved.id}/commits?per_page=1`)
          .then((commits) => commits?.[0]?.version ?? null)
          .catch(() => null));
    }
    return {
      remoteId: saved.id,
      projectId: bundle.manifest.id,
      name: bundle.manifest.name,
      modifiedAt: new Date(saved.updated_at ?? Date.now()),
      stamp,
    };
  },

  /**
   * The gist's HEAD revision sha.
   *
   * Two ways to the same answer, and the commits endpoint is asked first
   * because it is the one that stays small: a gist edited all day has a long
   * history, and `GET /gists/{id}` would carry the whole document back with it
   * every time this is called. GitHub does not document the ordering of
   * /commits, so this was checked against a live gist rather than read out of
   * the docs: `per_page=1` returns the newest, matching `history[0]`.
   *
   * Like Drive, this can only notice a clobber, never prevent one. A gist PATCH
   * accepts no precondition, so read-then-write is a race with a real window.
   */
  async readRemoteStamp(
    session: AccountSession,
    remote: { remoteId: string }
  ): Promise<{ stamp: string; modifiedAt: Date } | null> {
    try {
      const commits = await githubJson<{ version: string; committed_at?: string }[]>(
        session,
        `/gists/${remote.remoteId}/commits?per_page=1`
      );
      const head = commits?.[0];
      if (head?.version) {
        return {
          stamp: head.version,
          modifiedAt: head.committed_at ? new Date(head.committed_at) : new Date(),
        };
      }
      const gist = await githubJson<Gist>(session, `/gists/${remote.remoteId}`);
      const first = gist.history?.[0];
      if (!first?.version) return null;
      return { stamp: first.version, modifiedAt: new Date(gist.updated_at || Date.now()) };
    } catch (error) {
      if (error instanceof AccountAuthError) throw error;
      // githubJson turns a 404 into its own sentence, so match on that too.
      const message = error instanceof Error ? error.message : String(error);
      if (/HTTP 404|no longer exists/.test(message)) return null;
      throw error;
    }
  },

  async loadProject(
    session: AccountSession,
    remoteId: string,
    onProgress?: ProgressFn
  ): Promise<ProjectBundle> {
    onProgress?.('Downloading project', 0.3);
    const gist = await githubJson<Gist>(session, `/gists/${remoteId}`);
    const file = gist.files?.[MANIFEST_FILE];
    if (!file) throw new Error('This gist does not contain a project.');

    const manifest = JSON.parse(await readGistFile(file)) as ProjectManifest;

    // Absent on every gist written before images travelled, where the manifest
    // carries an empty media list anyway because the save refused to run at
    // all. A meta whose file is missing is skipped rather than failing the
    // open, the same way Drive handles a folder saved by an older build: the
    // element renders empty, which beats not opening the project.
    const media: ProjectBundle['media'] = [];
    const metas = manifest.media ?? [];
    for (const [index, meta] of metas.entries()) {
      const mediaFile = gist.files?.[mediaFileName(meta.id)];
      if (!mediaFile) continue;
      onProgress?.(`Downloading image ${index + 1} of ${metas.length}`, 0.3 + 0.3 * ((index + 1) / metas.length));
      try {
        media.push({ meta, blob: base64ToBlob(await readGistFile(mediaFile), meta.mimeType) });
      } catch (error) {
        console.error(`Could not read "${meta.name}" from this gist`, error);
      }
    }

    // Absent on gists written before fonts travelled, and on projects that only
    // use built-in families.
    let fonts: ProjectBundle['fonts'] = [];
    const fontsFile = gist.files?.[FONTS_FILE];
    if (fontsFile && manifest.fonts?.length) {
      onProgress?.('Downloading fonts', 0.7);
      try {
        const parsed = JSON.parse(await readGistFile(fontsFile)) as {
          fontData?: Record<string, string>;
        };
        fonts = decodeFontPayloads(manifest.fonts, parsed.fontData);
      } catch (error) {
        // A project that opens with the wrong typeface beats one that does not
        // open at all.
        console.error('Could not read the fonts stored with this gist', error);
      }
    }

    onProgress?.('Loaded', 1);
    return { manifest, media, fonts, missingMedia: [] };
  },

  async deleteProject(session: AccountSession, remoteId: string): Promise<void> {
    await githubJson(session, `/gists/${remoteId}`, { method: 'DELETE' });
  },
};

// --- the user's pictures ------------------------------------------------------
//
// One secret gist for every picture, apart from the projects' gists. Its tag
// is not DESCRIPTION_TAG and does not contain it, so no build lists it as a
// project. Only the finished pictures travel: a gist holds 300 files of at most
// 7.5 MB each once base64 is paid for, and the photos and masks would take two
// more files a picture. A cut restored from a gist can still be erased with the
// brush, from its own transparency. Beside them, each computer's list of the
// pictures and library.json (src/lib/account/libraryFiles.ts), which count
// against the 300 files as well.

const LIBRARY_TAG = '[open-screenshot-generator-images]';
const LIBRARY_DESCRIPTION = `Open Screenshot Generator images ${LIBRARY_TAG}`;
/** Base64 sent per request, kept well under what GitHub takes in one body. */
const LIBRARY_BATCH_BYTES = 6 * 1024 * 1024;

async function libraryGist(session: AccountSession): Promise<Gist | null> {
  const found = (await listOwnGists(session)).find((gist) => gist.description?.includes(LIBRARY_TAG));
  return found ? githubJson<Gist>(session, `/gists/${found.id}`) : null;
}

/** The pictures' gist as the library sees it: the files by media id, and the lists, read. */
async function stateOf(gist: Gist): Promise<RemoteLibraryState> {
  const files = new Map<string, unknown>();
  const mediaIds = new Set<string>();
  const lists: RemoteLibraryList[] = [];
  const unreadable: string[] = [];
  let fenced = false;
  for (const [name, file] of Object.entries(gist.files ?? {})) {
    const id = mediaIdFromFileName(name);
    if (id) {
      mediaIds.add(id);
      files.set(id, file);
      continue;
    }
    if (name !== LEGACY_LIST && !deviceOfListFile(name)) continue;
    files.set(name, file);
    const read = readListFile(name, await readGistFile(file));
    if (read.kind === 'list') lists.push(read.list);
    else if (read.kind === 'fence') fenced = true;
    else unreadable.push(name);
  }
  return { lists, fenced, unreadable, mediaIds, handle: gist.id, files };
}

/** One change to the pictures' gist, a moment later while another computer's change is under way. */
function patchGist(session: AccountSession, handle: string, files: Record<string, { content: string } | null>, signal?: AbortSignal): Promise<Gist> {
  const body = JSON.stringify({ files });
  return whenNotBusy(() => githubJson<Gist>(session, `/gists/${handle}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body, signal }));
}

export const githubLibrary: LibraryRemote = {
  keepsSources: false,

  async read(session) {
    const gist = await libraryGist(session);
    if (!gist) return { lists: [], fenced: false, unreadable: [], mediaIds: new Set(), handle: null, files: new Map() };
    return stateOf(gist);
  },

  async refresh(session, state) {
    return state.handle ? stateOf(await githubJson<Gist>(session, `/gists/${state.handle}`)) : githubLibrary.read(session);
  },

  async upload(session, state, files, options = {}) {
    const { onProgress, kept, device } = options;
    const todo = files.filter((file) => !state.mediaIds.has(file.mediaId));
    const tooBig = todo.find((file) => file.blob.size > MAX_GIST_RAW_BYTES);
    if (tooBig) {
      throw new AccountBlockedError(
        `One picture is ${formatBytes(tooBig.blob.size)}, over the ${formatBytes(MAX_GIST_RAW_BYTES)} a gist holds in one file. Back up to Google Drive instead`
      );
    }
    // Counted as the gist will be once the sync is done: a changed picture's
    // new file in, its old one out. Counting both would refuse a change to
    // any picture once the gist is full. library.json and each computer's
    // list take a file each, this computer's included.
    const lists = new Set([...state.files.keys()].filter((name) => deviceOfListFile(name)));
    if (device) lists.add(listFileName(device));
    const room = MAX_GIST_FILES - 1 - Math.max(1, lists.size);
    const after = new Set(kept ? [...state.mediaIds].filter((id) => kept.has(id)) : state.mediaIds);
    for (const file of todo) after.add(file.mediaId);
    if (todo.length && after.size > room) {
      throw new AccountBlockedError(`A gist holds ${room} pictures. Back up to Google Drive to keep more`);
    }
    let handle = state.handle;
    let { fenced } = state;
    if (!handle) {
      // A new gist has no list from before to keep, so library.json starts
      // as the note: a build from before that finds the gist stops at it.
      const created = await githubJson<Gist>(session, '/gists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: LIBRARY_DESCRIPTION, public: false, files: { [LEGACY_LIST]: { content: FENCE_TEXT } } }),
      });
      handle = created.id;
      fenced = true;
    }
    const mediaIds = new Set(state.mediaIds);
    let batch: Record<string, { content: string }> = {};
    let batchBytes = 0;
    let sent = 0;
    const flush = async () => {
      if (!Object.keys(batch).length) return;
      // Another computer backing up the same gist this moment: its change
      // takes a second or two, and the same files go again after it.
      await patchGist(session, handle as string, batch);
      batch = {};
      batchBytes = 0;
    };
    for (const file of todo) {
      const content = await blobToBase64(file.blob);
      if (batchBytes + content.length > LIBRARY_BATCH_BYTES) await flush();
      batch[mediaFileName(file.mediaId)] = { content };
      batchBytes += content.length;
      mediaIds.add(file.mediaId);
      sent += 1;
      onProgress?.(`Sending picture ${sent} of ${todo.length}`, sent / (todo.length + 1));
    }
    await flush();
    if (!todo.length && handle === state.handle) return state;
    // The file list again, so a download right after finds the new files.
    const fresh = await stateOf(await githubJson<Gist>(session, `/gists/${handle}`));
    return { ...fresh, fenced: fresh.fenced || fenced, mediaIds: new Set([...mediaIds, ...fresh.mediaIds]) };
  },

  async writeList(session, state, list, options = {}) {
    if (!state.handle) throw new Error('The pictures gist is missing');
    const name = listFileName(list.device);
    // One change, so the note never takes library.json's place before the
    // list that took in its pictures is there.
    const fence = !!options.fence && !state.fenced;
    const written = await patchGist(session, state.handle, {
      [name]: { content: JSON.stringify(list) },
      ...(fence ? { [LEGACY_LIST]: { content: FENCE_TEXT } } : {}),
    });
    const files = new Map(state.files);
    const file = written?.files?.[name];
    if (file) files.set(name, file);
    const fenced = state.fenced || fence;
    const lists = [...state.lists.filter((other) => other.device !== list.device && !(fenced && other.device === LEGACY_DEVICE)), list];
    return { ...state, lists, fenced, files };
  },

  async download(_session, state, mediaId, mimeType) {
    const file = state.files.get(mediaId) as GistFile | undefined;
    if (!file) throw new Error('A picture is missing from the gist');
    return base64ToBlob(await readGistFile(file), mimeType || 'image/png');
  },

  async remove(session, state, mediaIds) {
    if (!state.handle || mediaIds.length === 0) return [];
    const files: Record<string, null> = {};
    for (const id of mediaIds) files[mediaFileName(id)] = null;
    // One request takes them all out, so when it fails they are all still there.
    try {
      await patchGist(session, state.handle, files);
      return [];
    } catch (error) {
      if (error instanceof AccountAuthError) throw error;
      console.error('Taking pictures out of the gist failed', error);
      return mediaIds;
    }
  },

  async restore(session, from, mediaIds) {
    if (!from.handle || mediaIds.length === 0) return [];
    const left: string[] = [];
    let batch: Record<string, { content: string }> = {};
    let ids: string[] = [];
    let batchBytes = 0;
    const flush = async () => {
      if (!ids.length) return;
      try {
        await patchGist(session, from.handle as string, batch);
      } catch (error) {
        if (error instanceof AccountAuthError) throw error;
        console.error('Putting pictures back into the gist failed', error);
        left.push(...ids);
      }
      batch = {};
      ids = [];
      batchBytes = 0;
    };
    for (const mediaId of mediaIds) {
      // The file as `from` read it: its text came with the gist, or its raw
      // address names that version of the gist, which GitHub keeps.
      const file = from.files.get(mediaId) as GistFile | undefined;
      let content: string;
      try {
        if (!file) throw new Error('Not read before');
        content = await readGistFile(file);
      } catch (error) {
        if (error instanceof AccountAuthError) throw error;
        console.error('Reading a picture taken out of the gist failed', mediaId, error);
        left.push(mediaId);
        continue;
      }
      if (batchBytes + content.length > LIBRARY_BATCH_BYTES) await flush();
      batch[mediaFileName(mediaId)] = { content };
      ids.push(mediaId);
      batchBytes += content.length;
    }
    await flush();
    return left;
  },

  async dropLists(session, state, devices) {
    if (!state.handle || devices.length === 0) return;
    await patchGist(session, state.handle, Object.fromEntries(devices.map((device) => [listFileName(device), null])));
  },
};

// --- synced parts of the app (src/lib/sync) -------------------------------------
//
// Two secret gists per namespace ("social"), apart from the projects and the
// pictures (their tags contain neither of theirs, so no build lists them as a
// project or reads them as the pictures): one holds each computer's document,
// the other the files' bytes, base64 in `blob-<key>.b64` as a picture is, so
// the same 7.5 MB ceiling and 300 file count hold. A README says what each
// gist is, as a gist can't be made empty.
//
// A sync reads the gist list, which names every file and its address without
// the contents, and downloads a document only when it changed: its `raw_url`
// names the revision. Read whole, a gist carries up to a megabyte of every
// file, and the files gist would bring every picture at every sync. A
// document written here is kept by the address GitHub gave it, so checking
// it at the next sync downloads nothing unless something else changed it.

const SYNC_README = 'This gist keeps Open Screenshot Generator the same on your computers. The app writes it; editing it by hand can lose data.\n';
const SYNC_FILES_README = 'This gist holds the pictures and videos Open Screenshot Generator keeps the same on your computers. The app writes it; editing it by hand can lose data.\n';
const syncTag = (namespace: string) => `[open-screenshot-generator-sync:${namespace}]`;
const syncFilesTag = (namespace: string) => `[open-screenshot-generator-sync:${namespace}:files]`;
const syncBlobName = (key: string) => `blob-${key}.b64`;
const syncBlobKey = (name: string) => (name.startsWith('blob-') && name.endsWith('.b64') ? name.slice('blob-'.length, -'.b64'.length) || null : null);

/** Documents as last downloaded or written, by the address of that revision, which never changes. */
const syncDocuments = new Map<string, unknown>();

function rememberSyncDocument(address: string | undefined, body: unknown): void {
  if (!address) return;
  syncDocuments.set(address, body);
  // The latest of a few computers is all a sync asks for again.
  if (syncDocuments.size > 40) syncDocuments.delete(syncDocuments.keys().next().value as string);
}

async function readSyncDocument(file: GistFile, signal?: AbortSignal): Promise<unknown> {
  const address = file.raw_url;
  if (address && syncDocuments.has(address)) return structuredClone(syncDocuments.get(address));
  const body: unknown = JSON.parse(await readGistFile(file, signal));
  rememberSyncDocument(address, body);
  return structuredClone(body);
}

/**
 * A folder over the person's sync gists: documents in `documentsGists`,
 * blobs in `filesGists`, each oldest first. Writes go to the oldest of each,
 * so every computer writes to the same one; reads look at all of them, as two
 * computers syncing for the first time at once can each make one.
 */
function syncFolderOf(session: AccountSession, namespace: string, documentsGists: Gist[], filesGists: Gist[]): SyncFolder {
  const home = documentsGists[0];
  // Every copy of each document; a computer whose first sync made a second gist wrote its first one there.
  const copies = new Map<string, GistFile[]>();
  for (const gist of documentsGists) {
    for (const [name, file] of Object.entries(gist.files ?? {})) if (name.endsWith('.json')) copies.set(name, [...(copies.get(name) ?? []), file]);
  }
  const documents = [...copies.keys()];
  let files: Gist | null = filesGists[0] ?? null;
  const blobAt = new Map<string, { gist: string; file: GistFile }>();
  for (const gist of filesGists) {
    for (const [name, file] of Object.entries(gist.files ?? {})) {
      const key = syncBlobKey(name);
      if (key && !blobAt.has(key)) blobAt.set(key, { gist: gist.id, file });
    }
  }
  const blobs = new Set(blobAt.keys());
  return {
    documents,
    blobs,
    async readDocument(name, signal) {
      // The newest copy, by when its computer wrote it.
      let newest: unknown = null;
      let newestAt = -Infinity;
      for (const file of copies.get(name) ?? []) {
        const body = await readSyncDocument(file, signal);
        const at = typeof (body as { writtenAt?: unknown } | null)?.writtenAt === 'number' ? (body as { writtenAt: number }).writtenAt : 0;
        if (newest === null || at > newestAt) {
          newest = body;
          newestAt = at;
        }
      }
      return newest;
    },
    async writeDocument(name, body, signal) {
      const content = JSON.stringify(body);
      // GitHub turns down a bigger file, in words that wouldn't help: say what to do instead.
      if (new TextEncoder().encode(content).length > MAX_GIST_FILE_BYTES) throw new SyncRefusedError('What you sync has grown past the 10 MB a GitHub gist holds. Sign in with Google Drive under Account to keep syncing');
      const written = await patchGist(session, home.id, { [name]: { content } }, signal);
      const file = written?.files?.[name];
      if (file) {
        copies.set(name, [file]);
        rememberSyncDocument(file.raw_url, JSON.parse(content));
      }
      if (!documents.includes(name)) documents.push(name);
    },
    async putBlob(key, blob, signal) {
      if (blob.size > MAX_GIST_RAW_BYTES) throw new SyncRefusedError(`A file of ${formatBytes(blob.size)} is over the ${formatBytes(MAX_GIST_RAW_BYTES)} a gist holds`);
      const change = { [syncBlobName(key)]: { content: await blobToBase64(blob) } };
      // The files gist is made with the first file, so a calendar without pictures never has one.
      const written = files
        ? await patchGist(session, files.id, change, signal)
        : await githubJson<Gist>(session, '/gists', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ description: `Open Screenshot Generator ${namespace} files ${syncFilesTag(namespace)}`, public: false, files: { 'README.md': { content: SYNC_FILES_README }, ...change } }),
            signal,
          });
      files = written ?? files;
      const file = written?.files?.[syncBlobName(key)];
      if (file && files) blobAt.set(key, { gist: files.id, file });
      blobs.add(key);
    },
    async getBlob(key, type, signal) {
      const at = blobAt.get(key);
      if (!at) throw new Error('That file is missing from the gist');
      return base64ToBlob(await readGistFile(at.file, signal), type);
    },
    async removeBlobs(keys, signal) {
      const left: string[] = [];
      // From whichever gist holds each, in one change per gist.
      for (const gist of filesGists) {
        const here = keys.filter((key) => gist.files?.[syncBlobName(key)]);
        if (here.length === 0) continue;
        try {
          await patchGist(session, gist.id, Object.fromEntries(here.map((key) => [syncBlobName(key), null])), signal);
          for (const key of here) {
            blobs.delete(key);
            blobAt.delete(key);
          }
        } catch (error) {
          if (error instanceof AccountAuthError) throw error;
          console.error('Taking files out of the sync gist failed', error);
          left.push(...here);
        }
      }
      return left;
    },
  };
}

/**
 * The person's sync gists for a tag: secret ones only, so nothing synced ever
 * lands in a public gist that happens to carry the tag, oldest first.
 */
function syncGists(all: Gist[], tag: string): Gist[] {
  return all.filter((gist) => gist.public === false && gist.description?.includes(tag)).sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.id.localeCompare(b.id));
}

/** The person's gists as a place to sync parts of the app to. */
export function githubSyncRemote(session: AccountSession): SyncRemote {
  const find = async (namespace: string, signal?: AbortSignal) => {
    const all = await listOwnGists(session, signal);
    return { documents: syncGists(all, syncTag(namespace)), files: syncGists(all, syncFilesTag(namespace)) };
  };
  return {
    place: 'github',
    label: 'GitHub',
    owner: `github:${session.account.id}`,
    who: session.account.name,
    maxBlobBytes: MAX_GIST_RAW_BYTES,
    // The files gist's README takes one.
    maxBlobs: MAX_GIST_FILES - 1,
    async read(namespace, signal) {
      const found = await find(namespace, signal);
      return found.documents.length > 0 ? syncFolderOf(session, namespace, found.documents, found.files) : null;
    },
    async create(namespace, signal) {
      const found = await find(namespace, signal);
      if (found.documents.length > 0) return syncFolderOf(session, namespace, found.documents, found.files);
      const created = await githubJson<Gist>(session, '/gists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: `Open Screenshot Generator ${namespace} ${syncTag(namespace)}`, public: false, files: { 'README.md': { content: SYNC_README } } }),
        signal,
      });
      return syncFolderOf(session, namespace, [created], found.files);
    },
  };
}
