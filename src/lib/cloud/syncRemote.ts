// This product's own server as a place to sync parts of the app to
// (src/lib/sync), for somebody signed in to it: the routes in
// infra/vps/pb-hooks/080_sync.pb.js.
//
// It is a place only while the box keeps synced data, which it does when its
// cloud is switched on (`cloud_projects_enabled`, the same switch as cloud
// projects). A box with it off answers 503, and the sync goes to the person's
// own Drive or GitHub instead. The answer is remembered for a while, so a box
// with the cloud off isn't asked on every sync.
//
// A remote keeps the sign-in it was made with for every request it makes, so
// a sync that started as one account never writes as another one signed in
// halfway through.

import { DISCOVER_URL, clearDiscoverSession, getDiscoverSession, isDiscoverConfigured } from '@/lib/discover/session';
import { SyncRefusedError, SyncSignInError, type SyncFolder, type SyncRemote } from '@/lib/sync/types';

/** How long "the cloud is off" is believed before the box is asked again. */
const OFF_FOR = 10 * 60 * 1000;
let offUntil = 0;

interface FolderAnswer {
  exists: boolean;
  /** `updated` is when the box last wrote the document (080_sync.pb.js syncFolderOf). */
  documents: Array<{ name: string; updated?: string }>;
  blobs: string[];
  maxBlobBytes?: number;
  maxBlobs?: number;
}

class CloudOffError extends Error {}

async function call(token: string, path: string, init: RequestInit = {}, options: { missingIsOff?: boolean } = {}): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${DISCOVER_URL}${path}`, { ...init, cache: 'no-store', headers: { Authorization: `Bearer ${token}`, ...((init.headers as Record<string, string>) ?? {}) } });
  } catch (error) {
    console.error('Social sync: the cloud could not be reached', error);
    throw new Error("The app's cloud couldn't be reached. The next sync tries again");
  }
  if (response.status === 401) {
    // A dead token turns every request into the same silent failure: dropped, as the cloud projects' client does.
    // Only this one: somebody who signed in again meanwhile keeps their new sign-in.
    if (getDiscoverSession()?.token === token) clearDiscoverSession();
    throw new SyncSignInError("Sign in to the app's cloud again");
  }
  // Switched off, or (for the folder) a box from before synced data, which doesn't know the route: no sync here.
  if (response.status === 503 || (options.missingIsOff && response.status === 404)) {
    offUntil = Date.now() + OFF_FOR;
    throw new CloudOffError('The cloud is switched off');
  }
  if (response.status === 413) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new SyncRefusedError(body?.error ? `${body.error[0].toUpperCase()}${body.error.slice(1)}` : 'The cloud is full');
  }
  if (!response.ok) {
    console.error('Social sync: the cloud answered', response.status, path);
    throw new Error(`The app's cloud answered with an error (${response.status}). The next sync tries again`);
  }
  return response;
}

const path = (namespace: string, rest = '') => `/api/openscreengen/sync/${encodeURIComponent(namespace)}${rest}`;

/** Documents as last downloaded or written, by account, name and the time the box wrote them: one that hasn't changed isn't downloaded again. */
const readDocuments = new Map<string, unknown>();

function rememberDocument(known: string, body: unknown): void {
  readDocuments.set(known, body);
  if (readDocuments.size > 40) readDocuments.delete(readDocuments.keys().next().value as string);
}

function folderOf(token: string, owner: string, namespace: string, answer: FolderAnswer): SyncFolder {
  const documents = answer.documents.map((entry) => entry.name);
  const written = new Map(answer.documents.map((entry) => [entry.name, entry.updated]));
  const blobs = new Set(answer.blobs);
  const known = (name: string, at: string | undefined) => (at ? `${owner}|${namespace}|${name}|${at}` : null);
  const upload = async (rest: string, blob: Blob, name: string, signal?: AbortSignal) => {
    const form = new FormData();
    form.append('file', blob, name);
    return (await (await call(token, path(namespace, rest), { method: 'POST', body: form, signal })).json().catch(() => ({}))) as { updated?: string };
  };
  return {
    documents,
    blobs,
    async readDocument(name, signal) {
      const key = known(name, written.get(name));
      if (key && readDocuments.has(key)) return structuredClone(readDocuments.get(key));
      const response = await call(token, path(namespace, `/documents/${encodeURIComponent(name)}`), { signal });
      const body: unknown = JSON.parse(await response.text());
      if (key) rememberDocument(key, body);
      return structuredClone(body);
    },
    async writeDocument(name, body, signal) {
      const text = JSON.stringify(body);
      const answer = await upload(`/documents/${encodeURIComponent(name)}`, new Blob([text], { type: 'application/json' }), name, signal);
      written.set(name, answer.updated);
      const key = known(name, answer.updated);
      if (key) rememberDocument(key, JSON.parse(text));
      if (!documents.includes(name)) documents.push(name);
    },
    async putBlob(key, blob, signal) {
      await upload(`/blobs/${encodeURIComponent(key)}`, blob, key, signal);
      blobs.add(key);
    },
    async getBlob(key, type, signal) {
      const response = await call(token, path(namespace, `/blobs/${encodeURIComponent(key)}`), { signal });
      const blob = await response.blob();
      return new Blob([blob], { type });
    },
    async removeBlobs(keys, signal) {
      const left: string[] = [];
      for (const key of keys) {
        try {
          await call(token, path(namespace, `/blobs/${encodeURIComponent(key)}`), { method: 'DELETE', signal });
          blobs.delete(key);
        } catch (error) {
          if (error instanceof SyncSignInError) throw error;
          left.push(key);
        }
      }
      return left;
    },
  };
}

/**
 * The cloud as a place to sync to, or null when this build has none, nobody
 * is signed in to it, or it has its cloud switched off.
 */
export async function serverSyncRemote(namespace: string, signal?: AbortSignal): Promise<SyncRemote | null> {
  const session = getDiscoverSession();
  if (!isDiscoverConfigured() || !session || Date.now() < offUntil) return null;
  const { token } = session;
  const owner = `server:${session.provider}:${session.accountId}`;
  let first: FolderAnswer;
  try {
    first = (await (await call(token, path(namespace), { signal }, { missingIsOff: true })).json()) as FolderAnswer;
  } catch (error) {
    if (error instanceof CloudOffError) return null;
    throw error;
  }
  // The answer that showed the cloud is on serves the first read; later reads ask again.
  let cached: FolderAnswer | null = first;
  const remote: SyncRemote = {
    place: 'server',
    label: "the app's cloud",
    owner,
    who: session.viewer?.name || `@${session.viewer?.handle ?? ''}`,
    maxBlobBytes: first.maxBlobBytes ?? 96 * 1024 * 1024,
    maxBlobs: first.maxBlobs ?? 2000,
    async read(name, readSignal) {
      const answer = name === namespace && cached ? cached : ((await (await call(token, path(name), { signal: readSignal })).json()) as FolderAnswer);
      cached = null;
      return answer.exists ? folderOf(token, owner, name, answer) : null;
    },
    async create(name, createSignal) {
      return folderOf(token, owner, name, (await (await call(token, path(name), { method: 'POST', signal: createSignal })).json()) as FolderAnswer);
    },
  };
  return remote;
}
