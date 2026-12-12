// The one door between the cloud-projects UI and the backend.
//
// Same shape and same box as src/lib/discover/api.ts, and it shares that
// module's base URL and bearer token deliberately: a person who signed in to
// share a design is already signed in to save one. What it does NOT share is the
// permission model. Every route here needs a token, and the server checks the
// row's owner against it:
//
//   listProjects  GET    /api/openscreengen/projects
//   saveProject   POST   /api/openscreengen/projects                        (multipart)
//   getProject    GET    /api/openscreengen/projects/:id
//   deleteProject DELETE /api/openscreengen/projects/:id
//   setShared     PUT    /api/openscreengen/projects/:id/share
//   fetchDoc      GET    /api/openscreengen/projects/:id/doc
//   uploadAsset   POST   /api/openscreengen/projects/:id/assets             (multipart)
//   fetchAsset    GET    /api/openscreengen/projects/:id/assets/:assetId
//
// and three that take a share slug instead of a token, for a project whose owner
// switched link sharing on:
//
//   getShared     GET    /api/openscreengen/shared/:slug
//   fetchSharedDoc    GET /api/openscreengen/shared/:slug/doc
//   fetchSharedAsset  GET /api/openscreengen/shared/:slug/assets/:assetId
//
// With NEXT_PUBLIC_DISCOVER_URL unset there is no backend, every read answers
// empty and every write throws CloudDisabledError, so a fork of this repo builds
// and runs exactly as before.

import {
  DISCOVER_URL,
  authHeadersFor,
  clearRefusedSession,
  getDiscoverSession,
  isDiscoverConfigured,
  type DiscoverSession,
} from '@/lib/discover/session';
import {
  CloudDisabledError,
  CloudRequestError,
  CloudSignInRequiredError,
  type CloudProject,
  type CloudSaveResult,
  type CloudVisibility,
} from './types';

/** 200 projects a page, so 10,000 projects at most in one listing. */
const MAX_LIST_PAGES = 50;

/**
 * One request, with the two failures that mean something teased apart.
 *
 * It goes out as `session`: the one signed in when it is called, unless the
 * caller pins an earlier one so that several requests all go out as the same
 * account. A 401 drops that session on its way past, exactly as the Discover
 * client does: a community session outlives the storage sign-in it came from,
 * and a client that keeps sending a dead token turns every button into the same
 * silent failure. Only while it is still the one signed in, though: a refusal
 * that comes back after a switch of accounts must not sign out the new one.
 */
async function request<T>(
  path: string,
  init: RequestInit = {},
  session: DiscoverSession | null = getDiscoverSession()
): Promise<T> {
  if (!isDiscoverConfigured()) throw new CloudDisabledError();

  let response: Response;
  try {
    response = await fetch(`${DISCOVER_URL}${path}`, {
      ...init,
      headers: { ...authHeadersFor(session), ...((init.headers as Record<string, string>) ?? {}) },
    });
  } catch {
    throw new CloudRequestError('The cloud could not be reached.', 0);
  }

  if (response.status === 401) {
    clearRefusedSession(session);
    throw new CloudSignInRequiredError();
  }

  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new CloudRequestError(
      typeof payload.error === 'string' ? payload.error : fallbackReason(response.status),
      response.status,
      payload
    );
  }
  return payload as T;
}

/**
 * Words for a refusal that came without the box's own, such as a proxy in
 * front of it turning a body down for size with a page of HTML.
 */
function fallbackReason(status: number): string {
  return status === 413 ? 'that is too large for cloud storage' : 'That did not work.';
}

/**
 * A binary read. Not `request`, because these answer with bytes rather than JSON
 * and a 60MB recording must never be parsed as one. Goes out as `session`, or
 * with no account at all for a shared project's bytes.
 */
async function requestBlob(path: string, session: DiscoverSession | null): Promise<Blob> {
  if (!isDiscoverConfigured()) throw new CloudDisabledError();

  let response: Response;
  try {
    response = await fetch(`${DISCOVER_URL}${path}`, {
      headers: authHeadersFor(session),
    });
  } catch {
    throw new CloudRequestError('The cloud could not be reached.', 0);
  }

  if (response.status === 401) {
    clearRefusedSession(session);
    throw new CloudSignInRequiredError();
  }
  if (!response.ok) {
    // The body is JSON on an error and bytes on success, so the message is only
    // worth reaching for on the failing branch.
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    throw new CloudRequestError(
      typeof payload.error === 'string' ? payload.error : 'That file could not be read.',
      response.status
    );
  }
  return response.blob();
}

/** A write, refused early when there is nobody to attribute it to. */
function requireSession(session: DiscoverSession | null): void {
  if (!isDiscoverConfigured()) throw new CloudDisabledError();
  if (!session) throw new CloudSignInRequiredError();
}

export interface CloudSaveInput {
  /** The editor's own project id. Unique per account on the server. */
  projectId: string;
  name: string;
  boards: number;
  formatVersion: number;
  /** project.json, gzipped when the browser could. */
  doc: Blob;
  docEncoding: 'none' | 'gzip';
  /**
   * Every blob the document references, so the server can say what it lacks,
   * with the bytes each one is. The server checks the plan's limits against the
   * project as it will be once every file is in, before it changes anything.
   */
  manifestAssets: Array<{ id: string; kind: 'media' | 'font'; size: number }>;
  /**
   * The copy this save was checked against: the `updated` of the cloud copy the
   * check saw, or `none` when it saw none. The box refuses the save with a 409
   * carrying its copy when that has moved since, which means another device
   * saved in between. Empty skips the box's check.
   */
  expectUpdated?: string;
}

export interface CloudAssetUpload {
  assetId: string;
  kind: 'media' | 'font';
  blob: Blob;
  meta: Record<string, unknown>;
}

export const cloudApi = {
  /** True when this build has a backend at all. */
  isConfigured(): boolean {
    return isDiscoverConfigured();
  },

  /** The account the projects would belong to, or null when signed out. */
  accountId(): string | null {
    return getDiscoverSession()?.viewer?.id ?? null;
  },

  /**
   * The session signed in now. A save or an open takes it once and hands it to
   * every request it makes, so all of them go out as the same account even if
   * somebody switches accounts half way. The routes below send the session
   * signed in at the time when they are given none.
   */
  session(): DiscoverSession | null {
    return getDiscoverSession();
  },

  /**
   * Every project the account keeps. The box answers 200 at a time and says
   * `more` while another page follows, since a plan with no project limit can
   * keep more than one page. A box from before paging sends no `more`, and its
   * one page is the list. A project saved from another device meanwhile can
   * come twice, so repeats are dropped.
   *
   * Every page goes out as the account signed in when the listing began, and
   * `accountId` says which one that was. Read per page, a switch of accounts
   * half way through would add one account's projects to the other's list.
   */
  async listProjects(
    session: DiscoverSession | null = getDiscoverSession()
  ): Promise<{ projects: CloudProject[]; limit: number; accountId: string | null }> {
    if (!isDiscoverConfigured() || !session) return { projects: [], limit: 0, accountId: null };
    const projects: CloudProject[] = [];
    const seen = new Set<string>();
    let limit = 0;
    for (let page = 1; page <= MAX_LIST_PAGES; page += 1) {
      const payload = await request<{ projects: CloudProject[]; limit: number; more?: boolean }>(
        page === 1 ? '/api/openscreengen/projects' : `/api/openscreengen/projects?page=${page}`,
        {},
        session
      );
      if (page === 1) limit = payload.limit ?? 0;
      for (const project of payload.projects ?? []) {
        if (seen.has(project.id)) continue;
        seen.add(project.id);
        projects.push(project);
      }
      if (payload.more !== true) break;
    }
    return { projects, limit, accountId: session.viewer?.id ?? null };
  },

  async getProject(id: string, session: DiscoverSession | null = getDiscoverSession()): Promise<CloudProject | null> {
    requireSession(session);
    try {
      const payload = await request<{ project: CloudProject }>(
        `/api/openscreengen/projects/${encodeURIComponent(id)}`,
        {},
        session
      );
      return payload.project ?? null;
    } catch (error) {
      // Deleted from another device is a normal thing to arrive at.
      if (error instanceof CloudRequestError && error.status === 404) return null;
      throw error;
    }
  },

  /**
   * Push the document.
   *
   * `manifest_assets` is the whole list rather than a diff, so this one request
   * both tells the server what the project still needs and lets it drop the
   * blobs the project has stopped referencing.
   */
  async saveProject(input: CloudSaveInput, session: DiscoverSession | null = getDiscoverSession()): Promise<CloudSaveResult> {
    requireSession(session);

    const form = new FormData();
    form.set('project_id', input.projectId);
    form.set('name', input.name);
    form.set('boards', String(input.boards));
    form.set('format_version', String(input.formatVersion));
    form.set('doc_encoding', input.docEncoding);
    form.set('manifest_assets', JSON.stringify(input.manifestAssets));
    // The list names every file the document uses, those this device doesn't
    // have too (saveProjectToCloud), so the box may delete the files it leaves
    // out. It deletes none for an editor that doesn't say so.
    form.set('lists_every_file', '1');
    if (input.expectUpdated) form.set('expect_updated', input.expectUpdated);
    // A filename is required by the multipart encoding and is never shown:
    // PocketBase renames every upload to its own hashed form on save.
    form.append('doc', input.doc, input.docEncoding === 'gzip' ? 'project.json.gz' : 'project.json');

    const payload = await request<CloudSaveResult>(
      '/api/openscreengen/projects',
      {
        method: 'POST',
        // No Content-Type: the browser sets it, with the multipart boundary that
        // it alone knows. Setting it by hand produces a body the server cannot
        // parse, and the error names neither the header nor the boundary.
        body: form,
      },
      session
    );
    return { project: payload.project, missing: payload.missing ?? [] };
  },

  /**
   * One blob. Answers with the project's new `updated`, which the caller has to
   * keep: storing an asset restates `asset_bytes` on the project row, so the
   * stamp `saveProject` handed back is stale as soon as the first upload lands.
   */
  async uploadAsset(
    projectRecordId: string,
    asset: CloudAssetUpload,
    session: DiscoverSession | null = getDiscoverSession()
  ): Promise<string> {
    requireSession(session);

    const form = new FormData();
    form.set('asset_id', asset.assetId);
    form.set('kind', asset.kind);
    form.set('meta', JSON.stringify(asset.meta));
    form.append('file', asset.blob, `${asset.assetId}.bin`);

    const payload = await request<{ updated?: string }>(
      `/api/openscreengen/projects/${encodeURIComponent(projectRecordId)}/assets`,
      { method: 'POST', body: form },
      session
    );
    return payload.updated ?? '';
  },

  async deleteProject(id: string): Promise<void> {
    requireSession(getDiscoverSession());
    await request(`/api/openscreengen/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  /**
   * Turn the shareable link on or off. On always mints a NEW slug. Goes out as
   * `session`, so a link made right after a save is made in the account that
   * save went to.
   */
  async setShared(
    id: string,
    on: boolean,
    session: DiscoverSession | null = getDiscoverSession()
  ): Promise<{ visibility: CloudVisibility; shareSlug: string; updated: string }> {
    requireSession(session);
    const payload = await request<{
      visibility: CloudVisibility;
      shareSlug: string;
      updated?: string;
    }>(
      `/api/openscreengen/projects/${encodeURIComponent(id)}/share`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on }),
      },
      session
    );
    return {
      visibility: payload.visibility,
      shareSlug: payload.shareSlug ?? '',
      updated: payload.updated ?? '',
    };
  },

  fetchDoc(id: string, session: DiscoverSession | null = getDiscoverSession()): Promise<Blob> {
    return requestBlob(`/api/openscreengen/projects/${encodeURIComponent(id)}/doc`, session);
  },

  fetchAsset(id: string, assetId: string, session: DiscoverSession | null = getDiscoverSession()): Promise<Blob> {
    return requestBlob(
      `/api/openscreengen/projects/${encodeURIComponent(id)}/assets/${encodeURIComponent(assetId)}`,
      session
    );
  },

  // ---- a project somebody shared by link -----------------------------------

  async getShared(slug: string): Promise<CloudProject | null> {
    if (!isDiscoverConfigured()) return null;
    try {
      const payload = await request<{ project: CloudProject }>(
        `/api/openscreengen/shared/${encodeURIComponent(slug)}`
      );
      return payload.project ?? null;
    } catch (error) {
      if (error instanceof CloudRequestError && error.status === 404) return null;
      throw error;
    }
  },

  fetchSharedDoc(slug: string): Promise<Blob> {
    return requestBlob(`/api/openscreengen/shared/${encodeURIComponent(slug)}/doc`, null);
  },

  fetchSharedAsset(slug: string, assetId: string): Promise<Blob> {
    return requestBlob(
      `/api/openscreengen/shared/${encodeURIComponent(slug)}/assets/${encodeURIComponent(assetId)}`,
      null
    );
  },

  /** The editor's settings file the account keeps, as text, or null when there is none (src/lib/settingsBackup). */
  async readSettings(session: DiscoverSession | null = getDiscoverSession()): Promise<string | null> {
    requireSession(session);
    const payload = await request<{ file?: unknown }>('/api/openscreengen/settings', {}, session);
    return typeof payload.file === 'string' && payload.file ? payload.file : null;
  },

  /**
   * Keeps a settings file for the account. `replaces` is the id of the copy
   * the writer last saw, '' for none: the box answers 409 when the copy it
   * has is another one, so a computer never writes over a copy it has not
   * seen. Null writes over whatever is there.
   */
  async writeSettings(text: string, replaces: string | null, session: DiscoverSession | null = getDiscoverSession()): Promise<void> {
    requireSession(session);
    await request(
      '/api/openscreengen/settings',
      { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file: text, replaces }) },
      session
    );
  },
};
