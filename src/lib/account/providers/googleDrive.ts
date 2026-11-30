// Google Drive: the media-capable target.
//
// Layout in the user's Drive:
//   Open Screenshot Generator/           <- one folder, created on first save
//     <project name>/                    <- one folder per project
//       project.json                     <- the manifest
//       media__<mediaId>                 <- one file per recording
//
// Scope is drive.file only: we can see files this app created and nothing
// else. That keeps us out of Google's sensitive-scope verification (and the
// CASA assessment that comes with it), and means connecting the app cannot
// expose the rest of someone's Drive.
//
// Auth differs by build, for reasons that are about origin, not engine:
//   web     - Google Identity Services token client. No secret, no redirect.
//             Tokens last ~1h and GIS can reissue silently while the user's
//             Google session is alive.
//   desktop - loopback + PKCE via the system browser (see transport.ts).
//             Returns a refresh token, so the sign-in survives restarts.
//             Google's token endpoint requires client_secret for a Desktop-app
//             client even with PKCE (it answers "client_secret is missing."
//             otherwise), so that build carries one. Google documents this as
//             expected for installed apps: the value ships inside every copy of
//             the binary and is not a secret in any real sense. What actually
//             protects the exchange is PKCE plus the loopback redirect, which
//             is why the web build must never be given this client.

import { isTauri } from '@/lib/desktop';
import {
  AccountAuthError,
  AccountCancelledError,
  type Account,
  type AccountSaveOptions,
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
import { bridgeFetch, createPkcePair, formEncode, randomState, requestJson, runLoopbackFlow, throwConnectionFailure, throwIfSignInCancelled } from '../transport';
import { SyncRefusedError, type SyncFolder, type SyncRemote } from '@/lib/sync/types';

const CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? '';
// No fallback to CLIENT_ID: Google rejects a 127.0.0.1 redirect on a Web
// client ("Error 400: redirect_uri_mismatch"), so borrowing the web id only
// moves the failure to after the user has already picked an account.
const DESKTOP_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_DESKTOP_CLIENT_ID ?? '';
const DESKTOP_CLIENT_SECRET = process.env.NEXT_PUBLIC_GOOGLE_DESKTOP_CLIENT_SECRET ?? '';

/**
 * Pasting the client id into the secret is the easy mistake to make: the two
 * sit next to each other in the Cloud Console and only the id is shown in full,
 * so the secret gets copied from the wrong field. Google then fails the token
 * exchange with "invalid client secret" — after the user has already picked an
 * account and granted consent, which reads as a bug in the app rather than a
 * typo in the build config.
 *
 * This tests for the wrong shape rather than requiring the right one: secrets
 * issued today start with "GOCSPX-", but older ones do not, and demanding that
 * prefix would reject working credentials.
 */
function looksLikeClientId(value: string): boolean {
  return value.endsWith('.apps.googleusercontent.com') || value === DESKTOP_CLIENT_ID;
}

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const SCOPES = `${DRIVE_SCOPE} openid email profile`;

/**
 * Google's consent screen has per-permission checkboxes ("granular consent"),
 * and it hands back a perfectly valid token even when the Drive box was left
 * unticked. Without this check the first Drive call fails with a bare
 * "Request had insufficient authentication scopes", which tells the user
 * nothing about what to do. Fail at sign-in instead, with instructions.
 */
function assertDriveGranted(granted: string | undefined): void {
  // An absent scope field means the provider did not report it; do not block on
  // that, the API call will surface any real problem.
  if (granted && !granted.split(/\s+/).includes(DRIVE_SCOPE)) {
    throw new Error(
      'Drive access was not granted. Sign in again and tick the checkbox that ' +
        'lets the app "see, edit, create and delete only the specific Drive files you use with this app".'
    );
  }
}
const GIS_SRC = 'https://accounts.google.com/gsi/client';
const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const ROOT_FOLDER_NAME = 'Open Screenshot Generator';
const MEDIA_PREFIX = 'media__';
const FONT_PREFIX = 'font__';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

// --- Google Identity Services (web) -----------------------------------------

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  /** Space-separated list of what the user ACTUALLY granted. */
  scope?: string;
  error?: string;
  error_description?: string;
}

interface TokenClient {
  requestAccessToken(overrides?: { prompt?: string }): void;
  callback: (response: TokenResponse) => void;
}

interface GoogleIdentityApi {
  accounts: {
    oauth2: {
      initTokenClient(config: {
        client_id: string;
        scope: string;
        prompt?: string;
        callback: (response: TokenResponse) => void;
        error_callback?: (error: { type?: string; message?: string }) => void;
      }): TokenClient;
      revoke(token: string, done: () => void): void;
    };
  };
}

let gisPromise: Promise<GoogleIdentityApi> | null = null;

function loadGis(): Promise<GoogleIdentityApi> {
  if (gisPromise) return gisPromise;
  gisPromise = new Promise((resolve, reject) => {
    if (typeof window === 'undefined') {
      reject(new Error('Google sign-in is only available in the browser.'));
      return;
    }
    const existing = (window as unknown as { google?: GoogleIdentityApi }).google;
    if (existing?.accounts?.oauth2) {
      resolve(existing);
      return;
    }
    const script = document.createElement('script');
    script.src = GIS_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      const api = (window as unknown as { google?: GoogleIdentityApi }).google;
      if (api?.accounts?.oauth2) resolve(api);
      else reject(new Error('Google sign-in failed to initialize.'));
    };
    script.onerror = () => {
      gisPromise = null; // let a later attempt retry the network load
      reject(new Error('Could not reach Google sign-in. Check your connection.'));
    };
    document.head.appendChild(script);
  });
  return gisPromise;
}

/** One access token from GIS. `prompt: ''` reuses consent when we already have it. */
function requestWebToken(
  prompt: string,
  signal?: AbortSignal
): Promise<{ token: string; expiresIn: number; scope?: string }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => finish(() => reject(new AccountCancelledError()));
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) {
      onAbort();
      return;
    }
    loadGis()
      .then((api) => {
        if (settled) return;
        const client = api.accounts.oauth2.initTokenClient({
          client_id: CLIENT_ID,
          scope: SCOPES,
          prompt,
          callback: (response) => {
            if (settled) return;
            if (response.error || !response.access_token) {
              // popup_closed / access_denied are the user backing out, not faults.
              if (/popup_closed|access_denied|user_cancel/i.test(response.error ?? '')) {
                finish(() => reject(new AccountCancelledError()));
              } else {
                finish(() => reject(new Error(response.error_description ?? response.error ?? 'Google sign-in failed.')));
              }
              return;
            }
            const token = response.access_token;
            finish(() => resolve({
              token,
              expiresIn: response.expires_in ?? 3600,
              scope: response.scope,
            }));
          },
          error_callback: (error) => {
            if (/popup_closed|popup_failed_to_open/i.test(error.type ?? '')) {
              finish(() => reject(new AccountCancelledError()));
            } else {
              finish(() => reject(new Error(error.message ?? 'Google sign-in failed.')));
            }
          },
        });
        client.requestAccessToken({ prompt });
      })
      .catch((error) => finish(() => reject(error)));
  });
}

// --- desktop loopback -------------------------------------------------------

async function signInDesktop(options: SignInOptions = {}): Promise<AccountSession> {
  throwIfSignInCancelled(options.signal);
  const { verifier, challenge } = await createPkcePair();
  throwIfSignInCancelled(options.signal);
  const state = randomState();

  const { code, redirectUri } = await runLoopbackFlow(
    (redirect) =>
      `https://accounts.google.com/o/oauth2/v2/auth?${formEncode({
        client_id: DESKTOP_CLIENT_ID,
        redirect_uri: redirect,
        response_type: 'code',
        scope: SCOPES,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        // Required to get a refresh token back on the first consent.
        access_type: 'offline',
        prompt: 'consent',
      })}`,
    { expectedState: state, signal: options.signal }
  );

  const tokens = await requestJson<{
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
  }>('https://oauth2.googleapis.com/token', {
    signal: options.signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formEncode({
      client_id: DESKTOP_CLIENT_ID,
      client_secret: DESKTOP_CLIENT_SECRET,
      code,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    }),
  });

  const account = await fetchAccount(tokens.access_token, options.signal);
  throwIfSignInCancelled(options.signal);
  return {
    provider: 'google',
    account,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
  };
}

async function refreshDesktopToken(session: AccountSession): Promise<AccountSession> {
  if (!session.refreshToken) throw new AccountAuthError('Your Google sign-in expired.');
  const tokens = await requestJson<{ access_token: string; expires_in?: number }>(
    'https://oauth2.googleapis.com/token',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formEncode({
        client_id: DESKTOP_CLIENT_ID,
        client_secret: DESKTOP_CLIENT_SECRET,
        refresh_token: session.refreshToken,
        grant_type: 'refresh_token',
      }),
    }
  ).catch(() => {
    // A revoked or expired refresh token is unrecoverable; re-prompt.
    throw new AccountAuthError('Your Google sign-in expired. Please connect again.');
  });

  return {
    ...session,
    accessToken: tokens.access_token,
    expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
  };
}

// --- Drive REST -------------------------------------------------------------

async function fetchAccount(accessToken: string, signal?: AbortSignal): Promise<Account> {
  const info = await requestJson<{
    sub: string;
    name?: string;
    email?: string;
    picture?: string;
  }>('https://openidconnect.googleapis.com/v1/userinfo', {
    signal,
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  throwIfSignInCancelled(signal);
  return {
    id: info.sub,
    name: info.name ?? info.email ?? 'Google account',
    email: info.email,
    avatarUrl: info.picture,
  };
}

function authHeaders(session: AccountSession): Record<string, string> {
  return { Authorization: `Bearer ${session.accessToken}` };
}

/** Map Drive's 401/403 onto the "sign in again" path the UI understands. */
async function driveJson<T>(session: AccountSession, url: string, init: RequestInit = {}): Promise<T> {
  try {
    return await requestJson<T>(url, {
      ...init,
      headers: { ...authHeaders(session), ...(init.headers as Record<string, string> | undefined) },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/HTTP 401/.test(message)) {
      throw new AccountAuthError('Your Google sign-in expired. Please connect again.');
    }
    // Google's wording for "this token lacks the scope" is opaque, and the only
    // way out is a fresh consent, so say that instead of relaying it.
    if (/insufficient authentication scope|insufficientPermissions|ACCESS_TOKEN_SCOPE/i.test(message)) {
      throw new AccountAuthError(
        'This sign-in did not include Drive access. Sign in again and allow the Drive permission.'
      );
    }
    throw error;
  }
}

async function findOrCreateFolder(
  session: AccountSession,
  name: string,
  parentId?: string
): Promise<string> {
  const clauses = [
    `name = '${escapeQuery(name)}'`,
    `mimeType = '${FOLDER_MIME}'`,
    'trashed = false',
    parentId ? `'${parentId}' in parents` : "'root' in parents",
  ];
  const query = encodeURIComponent(clauses.join(' and '));
  const found = await driveJson<{ files: { id: string }[] }>(
    session,
    `${DRIVE_API}/files?q=${query}&fields=files(id)&pageSize=1`
  );
  if (found.files?.[0]) return found.files[0].id;

  const created = await driveJson<{ id: string }>(session, `${DRIVE_API}/files?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      mimeType: FOLDER_MIME,
      parents: parentId ? [parentId] : undefined,
    }),
  });
  return created.id;
}

function escapeQuery(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Upload (or replace) one file via a multipart request.
 *
 * Asks for `version` back as well as the id, because that is the stamp an
 * unattended push compares against next time. Google documents it as
 * monotonically increasing and moving on "every change made to the file on the
 * server, even those not visible to the user", which is exactly the property
 * wanted: it is allowed to be pessimistic (a spurious bump costs one prompt) and
 * must never be optimistic (a missed bump loses somebody's work). It is an
 * int64 in a string, so it is only ever compared for equality here, never parsed
 * and never ordered.
 */
async function uploadFile(
  session: AccountSession,
  options: {
    name: string;
    parentId: string;
    blob: Blob;
    mimeType: string;
    existingId?: string;
    appProperties?: Record<string, string>;
    signal?: AbortSignal;
  }
): Promise<{ id: string; version?: string }> {
  const metadata: Record<string, unknown> = { name: options.name };
  if (!options.existingId) metadata.parents = [options.parentId];
  if (options.appProperties) metadata.appProperties = options.appProperties;

  const boundary = `abs${Math.random().toString(36).slice(2)}`;
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
    JSON.stringify(metadata),
    `\r\n--${boundary}\r\nContent-Type: ${options.mimeType}\r\n\r\n`,
    options.blob,
    `\r\n--${boundary}--\r\n`,
  ]);

  const fields = 'fields=id,version';
  const url = options.existingId
    ? `${DRIVE_UPLOAD}/${options.existingId}?uploadType=multipart&${fields}`
    : `${DRIVE_UPLOAD}?uploadType=multipart&${fields}`;

  const result = await driveJson<{ id: string; version?: string }>(session, url, {
    method: options.existingId ? 'PATCH' : 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
    signal: options.signal,
  });
  return { id: result.id, version: result.version };
}

/** The file's current version stamp, when an upload response did not carry one. */
async function readVersion(session: AccountSession, fileId: string): Promise<string | undefined> {
  const file = await driveJson<{ version?: string }>(
    session,
    `${DRIVE_API}/files/${fileId}?fields=version`
  );
  return file.version;
}

/** One file in a folder, as listChildren reads it. */
interface DriveChild {
  id: string;
  name: string;
  size?: string;
  /** Keys this app set on the file, which only this app's sign-ins can read. */
  appProperties?: Record<string, string>;
  /** Drive's own count of the file's changes, as a string. */
  version?: string;
}

/**
 * Every file in a project folder, following Drive's paging to the end.
 *
 * The paging is not an optimisation. This listing is what tells `saveProject`
 * which blobs are already up there, and Drive allows two files with the same
 * name in one folder, so a listing that stops early does not error: it silently
 * re-creates a file that already exists. The first casualty is not a recording
 * but `project.json` itself, because a miss there means the manifest is POSTed
 * as a second file and `loadProject`, which takes the first match by name, can
 * then reopen the project at whichever copy Drive hands back. `pageSize` is a
 * ceiling and not a promise, so this can happen at any folder size, not only
 * past 200 files.
 */
async function listChildren(
  session: AccountSession,
  parentId: string,
  signal?: AbortSignal
): Promise<DriveChild[]> {
  const query = encodeURIComponent(`'${parentId}' in parents and trashed = false`);
  const files: DriveChild[] = [];
  let pageToken: string | undefined;
  do {
    const page: string = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const result = await driveJson<{
      files?: DriveChild[];
      nextPageToken?: string;
    }>(
      session,
      `${DRIVE_API}/files?q=${query}&fields=files(id,name,size,appProperties,version),nextPageToken&pageSize=200${page}`,
      { signal }
    );
    files.push(...(result.files ?? []));
    pageToken = result.nextPageToken;
  } while (pageToken);
  return files;
}

async function downloadBlob(session: AccountSession, fileId: string, signal?: AbortSignal): Promise<Blob> {
  const doFetch = await bridgeFetch();
  const url = `${DRIVE_API}/files/${fileId}?alt=media`;
  const response = await doFetch(url, {
    cache: 'no-store',
    headers: authHeaders(session),
    signal,
  }).catch(throwConnectionFailure(url));
  if (!response.ok) {
    if (response.status === 401) throw new AccountAuthError('Your Google sign-in expired.');
    throw new Error(`Could not download from Drive (HTTP ${response.status}).`);
  }
  return response.blob().catch(throwConnectionFailure(url));
}

// --- provider ---------------------------------------------------------------

export const googleDriveProvider: CloudProvider = {
  id: 'google',
  label: 'Google',
  supportsVideo: true,
  get configHint() {
    if (!isTauri()) {
      return 'Google sign-in needs NEXT_PUBLIC_GOOGLE_CLIENT_ID to be set at build time. See docs/ACCOUNT-SYNC.md.';
    }
    if (DESKTOP_CLIENT_SECRET && looksLikeClientId(DESKTOP_CLIENT_SECRET)) {
      return 'NEXT_PUBLIC_GOOGLE_DESKTOP_CLIENT_SECRET holds a client id, not a client secret. Open the Desktop-app client in Google Cloud Console and copy its "Client secret" field, which does not end in .apps.googleusercontent.com, then rebuild. See docs/ACCOUNT-SYNC.md.';
    }
    return 'Google sign-in on desktop needs NEXT_PUBLIC_GOOGLE_DESKTOP_CLIENT_SECRET and NEXT_PUBLIC_GOOGLE_DESKTOP_CLIENT_ID (a Desktop-app OAuth client) set at build time. See docs/ACCOUNT-SYNC.md.';
  },

  // Desktop checks the secret too, so a build with one missing or miscopied
  // says so up front instead of sending the user through consent and failing
  // the exchange.
  isConfigured() {
    if (!isTauri()) return !!CLIENT_ID;
    return !!(DESKTOP_CLIENT_ID && DESKTOP_CLIENT_SECRET && !looksLikeClientId(DESKTOP_CLIENT_SECRET));
  },

  async signIn(options: SignInOptions = {}): Promise<AccountSession> {
    throwIfSignInCancelled(options.signal);
    if (!this.isConfigured()) throw new Error(this.configHint);
    if (isTauri()) return signInDesktop(options);

    const { token, expiresIn, scope } = await requestWebToken('consent', options.signal);
    throwIfSignInCancelled(options.signal);
    assertDriveGranted(scope);
    const account = await fetchAccount(token, options.signal);
    throwIfSignInCancelled(options.signal);
    return {
      provider: 'google',
      account,
      accessToken: token,
      expiresAt: Date.now() + expiresIn * 1000,
    };
  },

  async signOut(session: AccountSession): Promise<void> {
    try {
      if (!isTauri()) {
        const api = await loadGis();
        await new Promise<void>((resolve) => api.accounts.oauth2.revoke(session.accessToken, resolve));
        return;
      }
      await requestJson('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formEncode({ token: session.refreshToken ?? session.accessToken }),
      });
    } catch {
      // Revocation is best effort; the local session is cleared regardless.
    }
  },

  async ensureFreshSession(session: AccountSession): Promise<AccountSession> {
    const stillValid = session.expiresAt && session.expiresAt - Date.now() > 60_000;
    if (stillValid) return session;

    if (isTauri()) return refreshDesktopToken(session);

    // Web has no refresh token: ask GIS for a new one without a prompt. This
    // works while the user's Google session is alive, which is the common case.
    try {
      const { token, expiresIn, scope } = await requestWebToken('');
      assertDriveGranted(scope);
      return { ...session, accessToken: token, expiresAt: Date.now() + expiresIn * 1000 };
    } catch (error) {
      if (error instanceof AccountCancelledError) throw error;
      throw new AccountAuthError('Your Google sign-in expired. Please connect again.');
    }
  },

  async listProjects(session: AccountSession): Promise<CloudProjectSummary[]> {
    const rootId = await findOrCreateFolder(session, ROOT_FOLDER_NAME);
    const query = encodeURIComponent(
      `'${rootId}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`
    );
    // Paged to the end for the same reason listChildren is, with a different
    // casualty: a truncated list makes `findAccountProject` answer "not saved"
    // for a project that IS saved, and the overwrite prompt is then skipped on
    // the very copy it exists to protect.
    type Folder = { id: string; name: string; modifiedTime: string; appProperties?: Record<string, string> };
    const folders: Folder[] = [];
    let pageToken: string | undefined;
    do {
      const page: string = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      const result = await driveJson<{ files?: Folder[]; nextPageToken?: string }>(
        session,
        `${DRIVE_API}/files?q=${query}&fields=files(id,name,modifiedTime,appProperties),nextPageToken&orderBy=modifiedTime desc&pageSize=100${page}`
      );
      folders.push(...(result.files ?? []));
      pageToken = result.nextPageToken;
    } while (pageToken);

    return folders.map((file) => ({
      remoteId: file.id,
      projectId: file.appProperties?.absProjectId ?? file.id,
      name: file.name,
      modifiedAt: new Date(file.modifiedTime),
    }));
  },

  async saveProject(
    session: AccountSession,
    bundle: ProjectBundle,
    onProgress?: ProgressFn,
    options: AccountSaveOptions = {}
  ): Promise<CloudProjectSummary> {
    const { sweepOrphans = true, renameTo = bundle.manifest.name, knownRemoteId } = options;

    // A caller that already knows the folder skips the search entirely, which
    // is two requests: the root lookup and the appProperties query. That is the
    // difference between a five request push and a three request one, and it is
    // the whole reason the link row exists.
    let folderId = knownRemoteId;
    let folderIsNew = false;
    if (!folderId) {
      onProgress?.('Opening your Drive folder', 0);
      const rootId = await findOrCreateFolder(session, ROOT_FOLDER_NAME);

      // Match on our project id, not the folder name, so renaming a project in
      // the app updates the same folder instead of orphaning it.
      const query = encodeURIComponent(
        `'${rootId}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false and appProperties has { key='absProjectId' and value='${escapeQuery(bundle.manifest.id)}' }`
      );
      const existing = await driveJson<{ files: { id: string }[] }>(
        session,
        `${DRIVE_API}/files?q=${query}&fields=files(id)&pageSize=1`
      );
      folderId = existing.files?.[0]?.id;

      if (!folderId) {
        const created = await driveJson<{ id: string }>(session, `${DRIVE_API}/files?fields=id`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: bundle.manifest.name,
            mimeType: FOLDER_MIME,
            parents: [rootId],
            appProperties: { absProjectId: bundle.manifest.id },
          }),
        });
        folderId = created.id;
        folderIsNew = true;
      }
    }

    // The rename used to fire on every save whether or not the name had moved.
    // A wasted write is the small cost; the real one is that it bumps the
    // FOLDER's modifiedTime, so the folder cannot be used to tell whether the
    // document changed. A folder just created already carries the right name.
    if (renameTo && !folderIsNew) {
      await driveJson(session, `${DRIVE_API}/files/${folderId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: renameTo }),
      });
    }

    const children = folderIsNew ? [] : await listChildren(session, folderId);
    const byName = new Map(children.map((child) => [child.name, child.id]));

    const total = bundle.media.length + bundle.fonts.length + 1;
    onProgress?.('Uploading project', 1 / total);
    const manifestFile = await uploadFile(session, {
      name: 'project.json',
      parentId: folderId,
      blob: new Blob([JSON.stringify(bundle.manifest)], { type: 'application/json' }),
      mimeType: 'application/json',
      existingId: byName.get('project.json'),
    });

    for (const [index, item] of bundle.media.entries()) {
      const fileName = `${MEDIA_PREFIX}${item.meta.id}`;
      // Same id means the same recording, so skip anything already uploaded.
      if (byName.has(fileName)) continue;
      onProgress?.(`Uploading media ${index + 1} of ${bundle.media.length}`, (index + 2) / total);
      await uploadFile(session, {
        name: fileName,
        parentId: folderId,
        blob: item.blob,
        mimeType: item.meta.mimeType || 'application/octet-stream',
      });
    }

    for (const [index, font] of bundle.fonts.entries()) {
      const fileName = `${FONT_PREFIX}${font.meta.id}`;
      if (byName.has(fileName)) continue;
      onProgress?.(
        `Uploading font ${index + 1} of ${bundle.fonts.length}`,
        (bundle.media.length + index + 2) / total
      );
      await uploadFile(session, {
        name: fileName,
        parentId: folderId,
        blob: font.blob,
        mimeType: font.meta.mimeType || 'application/octet-stream',
      });
    }

    // Drop blobs the project no longer references so Drive does not accumulate
    // dead recordings and fonts across saves. Skipped for an unattended push:
    // the decision is made from a local IndexedDB read, and a browser that
    // evicted its media table would have this delete the only copies left.
    if (sweepOrphans) {
      const keep = new Set([
        ...bundle.media.map((item) => `${MEDIA_PREFIX}${item.meta.id}`),
        ...bundle.fonts.map((font) => `${FONT_PREFIX}${font.meta.id}`),
      ]);
      for (const child of children) {
        const owned = child.name.startsWith(MEDIA_PREFIX) || child.name.startsWith(FONT_PREFIX);
        if (owned && !keep.has(child.name)) {
          await driveJson(session, `${DRIVE_API}/files/${child.id}`, { method: 'DELETE' }).catch(() => {});
        }
      }
    }

    onProgress?.('Saved', 1);
    // The upload response is asked for `version` and normally carries it. The
    // follow up read is the fallback, and it is a slightly weaker stamp: a write
    // from another device landing in the gap would be read back as ours and go
    // unnoticed until the one after it. Better than storing no stamp at all,
    // which would make the very next push report a conflict with itself.
    const stamp = manifestFile.version ?? (await readVersion(session, manifestFile.id).catch(() => undefined));
    return {
      remoteId: folderId,
      projectId: bundle.manifest.id,
      name: bundle.manifest.name,
      modifiedAt: new Date(),
      documentId: manifestFile.id,
      stamp: stamp ?? null,
    };
  },

  /**
   * project.json's version, in one request when the link row knows its id.
   *
   * Deliberately the document and never the folder: every save that renames
   * moves the folder's timestamp, so a folder based stamp would report a
   * conflict with the last thing this very device did.
   */
  async readRemoteStamp(
    session: AccountSession,
    remote: { remoteId: string; documentId?: string }
  ): Promise<{ stamp: string; modifiedAt: Date; documentId?: string } | null> {
    try {
      let documentId = remote.documentId;
      if (!documentId) {
        const children = await listChildren(session, remote.remoteId);
        documentId = children.find((child) => child.name === 'project.json')?.id;
        if (!documentId) return null;
      }
      const file = await driveJson<{ version?: string; modifiedTime?: string; trashed?: boolean }>(
        session,
        `${DRIVE_API}/files/${documentId}?fields=version,modifiedTime,trashed`
      );
      // A trashed copy is not a copy. Drive keeps a trashed file readable by id
      // until it is purged, so files.get answers 200 for something the user
      // deleted, and without this the syncer would keep pushing into the trash:
      // every other lookup here filters `trashed = false`, so listChildren
      // would come back empty, project.json would be POSTed as a NEW file
      // rather than PATCHed, and every blob would be re-uploaded on every tick.
      // `trashed` is true for a file inside a trashed parent too, which is the
      // case that actually happens (somebody deletes the project folder).
      if (file.trashed) return null;
      // No version means the answer cannot be trusted, and an unverifiable
      // remote is treated exactly like a missing one: stop, do not push.
      if (!file.version) return null;
      // Handed back so a caller that had to resolve it once can store it and
      // skip the folder listing on every push after this one.
      return {
        stamp: file.version,
        modifiedAt: file.modifiedTime ? new Date(file.modifiedTime) : new Date(),
        documentId,
      };
    } catch (error) {
      if (error instanceof AccountAuthError) throw error;
      // Gone, or trashed, or no longer ours to see. All the same answer.
      if (/HTTP 404/.test(error instanceof Error ? error.message : String(error))) return null;
      throw error;
    }
  },

  async loadProject(
    session: AccountSession,
    remoteId: string,
    onProgress?: ProgressFn
  ): Promise<ProjectBundle> {
    onProgress?.('Opening project', 0);
    const children = await listChildren(session, remoteId);
    const manifestFile = children.find((child) => child.name === 'project.json');
    if (!manifestFile) throw new Error('This Drive folder has no project.json.');

    const manifestBlob = await downloadBlob(session, manifestFile.id);
    const manifest = JSON.parse(await manifestBlob.text()) as ProjectManifest;

    const media: ProjectBundle['media'] = [];
    const metas = manifest.media ?? [];
    for (const [index, meta] of metas.entries()) {
      const file = children.find((child) => child.name === `${MEDIA_PREFIX}${meta.id}`);
      if (!file) continue; // uploaded from a build that skipped media
      onProgress?.(`Downloading media ${index + 1} of ${metas.length}`, (index + 1) / (metas.length + 1));
      media.push({ meta, blob: await downloadBlob(session, file.id) });
    }

    // Absent on anything saved before fonts travelled with a project, and on
    // any project that only uses built-in families.
    const fonts: ProjectBundle['fonts'] = [];
    for (const meta of manifest.fonts ?? []) {
      const file = children.find((child) => child.name === `${FONT_PREFIX}${meta.id}`);
      if (!file) continue;
      onProgress?.(`Downloading font ${meta.family}`);
      fonts.push({ meta, blob: await downloadBlob(session, file.id) });
    }

    onProgress?.('Loaded', 1);
    return { manifest, media, fonts, missingMedia: [] };
  },

  async deleteProject(session: AccountSession, remoteId: string): Promise<void> {
    await driveJson(session, `${DRIVE_API}/files/${remoteId}`, { method: 'DELETE' });
  },
};

// --- the user's pictures ------------------------------------------------------
//
// One folder at the top of the user's Drive, beside the projects' folder rather
// than inside it: every folder in that one is listed as a project, by this
// build and by every build already installed. The pictures are real image
// files named after the picture ("Logo.png", "Logo (photo).jpg", "Logo
// (mask).png"), so the user can find and open them in Drive. Each file's media
// id is in its appProperties, and a changed cut is a new id, so a file never
// has to be overwritten. A file named `image__<media id>` with no appProperties
// is found by its name. A sync renames a file whose picture was renamed, and
// gives an `image__` file its picture's name and the appProperties. The photos
// and masks travel, so a cut can be changed after a restore on another
// computer. Beside them, each computer's list of the pictures and library.json
// (src/lib/account/libraryFiles.ts).

const LIBRARY_FOLDER_NAME = 'Open Screenshot Generator images';
/** The start of a picture file's name when the name is its media id. */
const LIBRARY_FILE_PREFIX = 'image__';
/** The appProperties key holding a picture file's media id. */
const LIBRARY_MEDIA_KEY = 'absMedia';

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

/** A file name a person reads in Drive: the picture's name and its kind of file. */
function libraryFileName(name: string | undefined, mediaId: string, mimeType: string): string {
  // The characters Windows refuses, in case the folder is downloaded.
  const stem = (name ?? '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || mediaId;
  return `${stem}.${EXTENSIONS[mimeType] ?? 'png'}`;
}

/** The media id a file in the pictures folder holds, or null for any other file. */
function libraryMediaId(child: DriveChild): string | null {
  const named = child.appProperties?.[LIBRARY_MEDIA_KEY];
  if (named) return named;
  return child.name.startsWith(LIBRARY_FILE_PREFIX) ? child.name.slice(LIBRARY_FILE_PREFIX.length) : null;
}

/** A file in the pictures folder, as the state's `files` keeps it (keyed by media id, or by the name of a list). */
interface LibraryFile {
  fileId: string;
  name: string;
  /** Whether its appProperties hold its media id. A file named `image__<id>` may not. */
  tagged: boolean;
}

function libraryFile(state: RemoteLibraryState, key: string): LibraryFile | undefined {
  return state.files.get(key) as LibraryFile | undefined;
}

/** Drive's answer was 404: the file is gone already. */
const isGone = (error: unknown) => error instanceof Error && /\(HTTP 404\)$/.test(error.message);

async function libraryFolder(session: AccountSession): Promise<string | null> {
  const query = encodeURIComponent(
    `mimeType = '${FOLDER_MIME}' and trashed = false and 'root' in parents and appProperties has { key='absLibrary' and value='1' }`
  );
  const found = await driveJson<{ files: { id: string }[] }>(session, `${DRIVE_API}/files?q=${query}&fields=files(id)&pageSize=1`);
  return found.files?.[0]?.id ?? null;
}

async function libraryState(session: AccountSession, folderId: string): Promise<RemoteLibraryState> {
  const children = await listChildren(session, folderId);
  const files = new Map<string, unknown>();
  const mediaIds = new Set<string>();
  const lists: RemoteLibraryList[] = [];
  const unreadable: string[] = [];
  let fenced = false;
  for (const child of children) {
    const id = libraryMediaId(child);
    if (id) {
      mediaIds.add(id);
      files.set(id, { fileId: child.id, name: child.name, tagged: !!child.appProperties?.[LIBRARY_MEDIA_KEY] } satisfies LibraryFile);
      continue;
    }
    if (child.name !== LEGACY_LIST && !deviceOfListFile(child.name)) continue;
    // Drive lets two files share a name: the first library.json is the one
    // the note goes in, and every one is read.
    if (!files.has(child.name)) files.set(child.name, { fileId: child.id, name: child.name, tagged: false } satisfies LibraryFile);
    const read = readListFile(child.name, await (await downloadBlob(session, child.id)).text());
    if (read.kind === 'list') lists.push(read.list);
    else if (read.kind === 'fence') fenced = true;
    else unreadable.push(child.name);
  }
  return { lists, fenced, unreadable, mediaIds, handle: folderId, files };
}

/**
 * The picture files in the folder's part of the Drive trash, by media id. A
 * backup that would send one of them again takes it out of the trash instead:
 * another computer put it there going by an older list, and its own check puts
 * it back too, so sending a second copy left the folder with two files of one
 * picture (a real two-computer backup did, 20 Nov 2026).
 */
async function trashedLibraryFiles(session: AccountSession, folderId: string): Promise<Map<string, DriveChild>> {
  const query = encodeURIComponent(`'${folderId}' in parents and trashed = true`);
  const found = new Map<string, DriveChild>();
  let pageToken: string | undefined;
  do {
    const page = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const result = await driveJson<{ files?: DriveChild[]; nextPageToken?: string }>(
      session,
      `${DRIVE_API}/files?q=${query}&fields=files(id,name,appProperties),nextPageToken&pageSize=200${page}`
    );
    for (const child of result.files ?? []) {
      const id = libraryMediaId(child);
      if (id && !found.has(id)) found.set(id, child);
    }
    pageToken = result.nextPageToken;
  } while (pageToken);
  return found;
}

/** Writes a small JSON file into the pictures folder, over the one of that name when there is one. */
async function writeLibraryJson(session: AccountSession, state: RemoteLibraryState, name: string, text: string): Promise<LibraryFile> {
  if (!state.handle) throw new Error('The pictures folder is missing from Drive');
  const written = await uploadFile(session, {
    name,
    parentId: state.handle,
    blob: new Blob([text], { type: 'application/json' }),
    mimeType: 'application/json',
    existingId: libraryFile(state, name)?.fileId,
  });
  return { fileId: written.id, name, tagged: false };
}

export const googleDriveLibrary: LibraryRemote = {
  keepsSources: true,

  async read(session) {
    const folderId = await libraryFolder(session);
    if (!folderId) return { lists: [], fenced: false, unreadable: [], mediaIds: new Set(), handle: null, files: new Map() };
    return libraryState(session, folderId);
  },

  async refresh(session, state) {
    return state.handle ? libraryState(session, state.handle) : googleDriveLibrary.read(session);
  },

  async upload(session, state, files, options = {}) {
    const { onProgress } = options;
    let start = state;
    if (!start.handle) {
      const created = await driveJson<{ id: string }>(session, `${DRIVE_API}/files?fields=id`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: LIBRARY_FOLDER_NAME, mimeType: FOLDER_MIME, appProperties: { absLibrary: '1' } }),
      });
      // A new folder has no list from before to keep, so the note goes in
      // first: a build from before that finds the folder stops at it.
      start = { ...state, handle: created.id, files: new Map(state.files) };
      start.files.set(LEGACY_LIST, await writeLibraryJson(session, start, LEGACY_LIST, FENCE_TEXT));
      start.fenced = true;
    }
    const folderId = start.handle as string;
    const next: RemoteLibraryState = { ...start, mediaIds: new Set(start.mediaIds), files: new Map(start.files) };
    const todo = files.filter((file) => !next.mediaIds.has(file.mediaId));
    // A new folder has nothing in the trash.
    const trashed = todo.length && state.handle ? await trashedLibraryFiles(session, folderId) : new Map<string, DriveChild>();
    for (const [index, file] of todo.entries()) {
      onProgress?.(`Sending picture ${index + 1} of ${todo.length}`, (index + 1) / (todo.length + 1));
      const inTrash = trashed.get(file.mediaId);
      if (inTrash) {
        try {
          // Same media id, same bytes: the file comes back, and the rename
          // after the list is written gives it the picture's name.
          await driveJson(session, `${DRIVE_API}/files/${inTrash.id}?fields=id`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ trashed: false }),
          });
          next.mediaIds.add(file.mediaId);
          next.files.set(file.mediaId, { fileId: inTrash.id, name: inTrash.name, tagged: !!inTrash.appProperties?.[LIBRARY_MEDIA_KEY] } satisfies LibraryFile);
          continue;
        } catch (error) {
          if (error instanceof AccountAuthError) throw error;
          console.error('Taking a picture file out of the Drive trash failed; it goes up again', file.mediaId, error);
        }
      }
      const name = libraryFileName(file.name, file.mediaId, file.mimeType);
      const uploaded = await uploadFile(session, {
        name,
        parentId: folderId,
        blob: file.blob,
        mimeType: file.mimeType,
        appProperties: { [LIBRARY_MEDIA_KEY]: file.mediaId },
      });
      next.mediaIds.add(file.mediaId);
      next.files.set(file.mediaId, { fileId: uploaded.id, name, tagged: true } satisfies LibraryFile);
    }
    return next;
  },

  async writeList(session, state, list, options = {}) {
    const name = listFileName(list.device);
    const files = new Map(state.files);
    files.set(name, await writeLibraryJson(session, state, name, JSON.stringify(list)));
    let { fenced } = state;
    // The list first: library.json's pictures are in it by now, so the note
    // can take their place.
    if (options.fence && !fenced) {
      files.set(LEGACY_LIST, await writeLibraryJson(session, { ...state, files }, LEGACY_LIST, FENCE_TEXT));
      fenced = true;
    }
    const lists = [...state.lists.filter((other) => other.device !== list.device && !(fenced && other.device === LEGACY_DEVICE)), list];
    return { ...state, lists, fenced, files };
  },

  async download(session, state, mediaId) {
    const file = libraryFile(state, mediaId);
    if (!file) throw new Error('A picture is missing from Drive');
    return downloadBlob(session, file.fileId);
  },

  async rename(session, state, files) {
    const next = new Map(state.files);
    const left: string[] = [];
    for (const { mediaId, mimeType, name } of files) {
      const file = libraryFile(state, mediaId);
      const wanted = libraryFileName(name, mediaId, mimeType);
      if (!file || (file.name === wanted && file.tagged)) continue;
      try {
        // The media id goes into appProperties in the same call, since a file
        // named `image__<id>` is found by its name until then.
        await driveJson(session, `${DRIVE_API}/files/${file.fileId}?fields=id`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: wanted, appProperties: { [LIBRARY_MEDIA_KEY]: mediaId } }),
        });
        next.set(mediaId, { ...file, name: wanted, tagged: true } satisfies LibraryFile);
      } catch (error) {
        if (error instanceof AccountAuthError) throw error;
        console.error('Renaming a picture file in Drive failed', mediaId, error);
        left.push(mediaId);
      }
    }
    return { state: { ...state, files: next }, left };
  },

  async remove(session, state, mediaIds) {
    const left: string[] = [];
    for (const mediaId of mediaIds) {
      const file = libraryFile(state, mediaId);
      if (!file) continue;
      try {
        // Into the trash rather than deleted: Drive keeps it there for 30
        // days, so a picture deleted by mistake on any computer can still be
        // got back. A DELETE would remove it for good.
        await driveJson(session, `${DRIVE_API}/files/${file.fileId}?fields=id`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ trashed: true }),
        });
      } catch (error) {
        if (error instanceof AccountAuthError) throw error;
        if (isGone(error)) continue;
        console.error('Moving a picture file to the Drive trash failed', mediaId, error);
        left.push(mediaId);
      }
    }
    return left;
  },

  async restore(session, from, mediaIds) {
    const left: string[] = [];
    for (const mediaId of mediaIds) {
      // The trash keeps the file under the same id, which `from` read.
      const file = libraryFile(from, mediaId);
      if (!file) {
        left.push(mediaId);
        continue;
      }
      try {
        await driveJson(session, `${DRIVE_API}/files/${file.fileId}?fields=id`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ trashed: false }),
        });
      } catch (error) {
        if (error instanceof AccountAuthError) throw error;
        console.error('Taking a picture file out of the Drive trash failed', mediaId, error);
        left.push(mediaId);
      }
    }
    return left;
  },
};

// --- synced parts of the app (src/lib/sync) -------------------------------------
//
// One folder per namespace ("social") at the top of the Drive, found by an
// app property only this app's sign-ins can read, as the pictures' folder is.
// Documents are JSON files by name; a blob is `blob__<key>`. A blob taken out
// goes to the Drive trash, where the person can still get it back.

const SYNC_BLOB_PREFIX = 'blob__';
/** As big as a file in the Social media library can be. */
const SYNC_MAX_BLOB_BYTES = 500 * 1024 * 1024;

/**
 * The namespace's folders, oldest first. There is one, unless two computers
 * synced for the first time at once and each made one: then every computer
 * writes to the oldest and reads them all.
 */
async function syncFolderIds(session: AccountSession, namespace: string, signal?: AbortSignal): Promise<string[]> {
  const query = encodeURIComponent(`mimeType = '${FOLDER_MIME}' and trashed = false and 'root' in parents and appProperties has { key='absSync' and value='${escapeQuery(namespace)}' }`);
  const found = await driveJson<{ files?: { id: string; createdTime?: string }[] }>(session, `${DRIVE_API}/files?q=${query}&fields=files(id,createdTime)&orderBy=createdTime&pageSize=20`, { signal });
  return (found.files ?? []).sort((a, b) => (a.createdTime ?? '').localeCompare(b.createdTime ?? '') || a.id.localeCompare(b.id)).map((file) => file.id);
}

/**
 * Documents as last downloaded or written, by file and version: one that
 * hasn't changed since isn't downloaded again, and one written here is
 * checked at the next sync without a download.
 */
const syncDocuments = new Map<string, unknown>();

function rememberDriveDocument(id: string, version: string | undefined, body: unknown): void {
  if (!version) return;
  syncDocuments.set(`${id}:${version}`, body);
  // The latest of a few computers is all a sync asks for again.
  if (syncDocuments.size > 40) syncDocuments.delete(syncDocuments.keys().next().value as string);
}

async function readDriveDocument(session: AccountSession, id: string, version: string | undefined, signal?: AbortSignal): Promise<unknown> {
  const known = version ? `${id}:${version}` : null;
  if (known && syncDocuments.has(known)) return structuredClone(syncDocuments.get(known));
  const body: unknown = JSON.parse(await (await downloadBlob(session, id, signal)).text());
  rememberDriveDocument(id, version, body);
  return structuredClone(body);
}

async function driveSyncFolder(session: AccountSession, folderIds: string[], signal?: AbortSignal): Promise<SyncFolder> {
  const home = folderIds[0];
  const listings: DriveChild[][] = [];
  for (const id of folderIds) listings.push(await listChildren(session, id, signal));
  // The oldest folder's files by name, which writes replace; every copy of each document; where each blob is.
  const homeByName = new Map(listings[0].map((child) => [child.name, child.id]));
  const copies = new Map<string, Array<{ id: string; version?: string }>>();
  const blobAt = new Map<string, string>();
  for (const children of listings) {
    for (const child of children) {
      if (child.name.endsWith('.json')) copies.set(child.name, [...(copies.get(child.name) ?? []), { id: child.id, version: child.version }]);
      else if (child.name.startsWith(SYNC_BLOB_PREFIX) && !blobAt.has(child.name.slice(SYNC_BLOB_PREFIX.length))) blobAt.set(child.name.slice(SYNC_BLOB_PREFIX.length), child.id);
    }
  }
  const documents = [...copies.keys()];
  const blobs = new Set(blobAt.keys());
  const upload = async (name: string, blob: Blob, mimeType: string, signal?: AbortSignal) => {
    const written = await uploadFile(session, { name, parentId: home, blob, mimeType, existingId: homeByName.get(name), signal });
    homeByName.set(name, written.id);
    return written;
  };
  return {
    documents,
    blobs,
    async readDocument(name, signal) {
      // The newest copy, by when its computer wrote it.
      let newest: unknown = null;
      let newestAt = -Infinity;
      for (const copy of copies.get(name) ?? []) {
        const body = await readDriveDocument(session, copy.id, copy.version, signal);
        const at = typeof (body as { writtenAt?: unknown } | null)?.writtenAt === 'number' ? (body as { writtenAt: number }).writtenAt : 0;
        if (newest === null || at > newestAt) {
          newest = body;
          newestAt = at;
        }
      }
      return newest;
    },
    async writeDocument(name, body, signal) {
      const text = JSON.stringify(body);
      const written = await upload(name, new Blob([text], { type: 'application/json' }), 'application/json', signal);
      copies.set(name, [{ id: written.id, version: written.version }]);
      rememberDriveDocument(written.id, written.version, JSON.parse(text));
      if (!documents.includes(name)) documents.push(name);
    },
    async putBlob(key, blob, signal) {
      if (blob.size > SYNC_MAX_BLOB_BYTES) throw new SyncRefusedError('That file is bigger than the app keeps in sync');
      const written = await upload(`${SYNC_BLOB_PREFIX}${key}`, blob, blob.type || 'application/octet-stream', signal);
      blobAt.set(key, written.id);
      blobs.add(key);
    },
    async getBlob(key, type, signal) {
      const id = blobAt.get(key);
      if (!id) throw new Error('That file is missing from Drive');
      const blob = await downloadBlob(session, id, signal);
      return blob.type === type ? blob : new Blob([blob], { type });
    },
    async removeBlobs(keys, signal) {
      const left: string[] = [];
      for (const key of keys) {
        const id = blobAt.get(key);
        if (!id) continue;
        try {
          await driveJson(session, `${DRIVE_API}/files/${id}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }), signal });
          blobAt.delete(key);
          blobs.delete(key);
        } catch (error) {
          if (error instanceof AccountAuthError) throw error;
          console.error('Moving a synced file to the Drive trash failed', key, error);
          left.push(key);
        }
      }
      return left;
    },
  };
}

/** The person's Google Drive as a place to sync parts of the app to. */
export function googleDriveSyncRemote(session: AccountSession): SyncRemote {
  return {
    place: 'google',
    label: 'Google Drive',
    owner: `google:${session.account.id}`,
    who: session.account.email ?? session.account.name,
    maxBlobBytes: SYNC_MAX_BLOB_BYTES,
    maxBlobs: Infinity,
    async read(namespace, signal) {
      const ids = await syncFolderIds(session, namespace, signal);
      return ids.length > 0 ? driveSyncFolder(session, ids, signal) : null;
    },
    async create(namespace, signal) {
      const known = await syncFolderIds(session, namespace, signal);
      if (known.length > 0) return driveSyncFolder(session, known, signal);
      const created = await driveJson<{ id: string }>(session, `${DRIVE_API}/files?fields=id`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: `Open Screenshot Generator ${namespace}`, mimeType: FOLDER_MIME, appProperties: { absSync: namespace } }),
        signal,
      });
      return driveSyncFolder(session, [created.id], signal);
    },
  };
}
