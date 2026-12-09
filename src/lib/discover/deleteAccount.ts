// Deleting the account on our server from inside the app. The App Store asks
// this of every app that makes accounts (guideline 5.1.1(v)).
//
// The account is the community one that signing in makes: with Google or
// GitHub through the storage connection, or with an emailed code (session.ts).
// The server deletes it with everything it holds: posts, comments, likes,
// saves, follows, cloud projects and their files, because every relation to
// `users` cascades (infra/vps/pb-hooks/040_auth.pb.js). What the person keeps
// elsewhere stays: projects on this device, and whatever they saved to their
// own Google Drive or GitHub.
//
// Afterwards the storage connection is signed out too. Connecting it is what
// makes an account (useDiscoverSession signs in on every connection change), so
// staying connected would make a new, empty account straight away.

import { getProvider, getSession as getAccountSession, setSession as setAccountSession, withFreshSession } from '@/lib/account';
import { deleteCloudLinksOfAccount } from '@/lib/cloud/links';
import {
  DISCOVER_URL,
  DiscoverAuthError,
  clearDiscoverSession,
  getDiscoverSession,
  getLapsedEmailSignIn,
  signInToDiscover,
  signOutOfDiscover,
  type DiscoverSession,
} from './session';

/** A delete the server did not do, with a message for the person. */
export class AccountDeleteError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'AccountDeleteError';
    this.status = status;
  }
}

/**
 * The account a delete is for: the one the confirmation named, as the Account
 * dialog showed it. The delete goes out only with a session for this account.
 */
export interface DeleteTarget {
  provider: DiscoverSession['provider'];
  /** As in DiscoverSession: the Google or GitHub account's id, or the email account's id. */
  accountId: string;
  /**
   * The account's id on our server, from the session the dialog showed. One
   * Google or GitHub login can stand for a different account there later (the
   * old one deleted from another device, and signing in made a new one), so
   * the delete names this id and the server deletes no other.
   */
  viewerId: string;
}

/** What the delete needs from the rest of the app, so a test can stand in for each part. */
export interface DeleteAccountDeps {
  /** The server, with no trailing slash. */
  url: string;
  fetch: (input: string, init: RequestInit) => Promise<Response>;
  /** The community session kept on this device, or null. */
  session(): DiscoverSession | null;
  /** True while an email sign-in has run out and nobody has signed in again. */
  lapsed(): boolean;
  /** A new community session made from the connected Google or GitHub account, or null when nothing is connected. */
  signIn(): Promise<DiscoverSession | null>;
  /** Drop a session the server refused, unless another has replaced it. An email one is remembered as run out. */
  clear(refused: DiscoverSession): void;
  /** Bring the Google or GitHub token up to date, so a new sign-in can be made with it. */
  refresh(): Promise<void>;
}

export const UNREACHABLE = "Couldn't reach our server. Check your connection and try again";
export const SIGN_IN_AGAIN = 'Your sign-in ended. Sign in again, then delete your account';
export const ACCOUNT_CHANGED = 'The signed-in account changed. Check it and try again';

function messageFor(status: number): string {
  if (status === 401) return SIGN_IN_AGAIN;
  if (status === 403) return "This account is blocked, so it can't be deleted here. Contact us at openscrgen.app/support";
  // The server's answer when the session is for another account than the one named.
  if (status === 409) return ACCOUNT_CHANGED;
  if (status === 503) return 'Account changes are paused on our server. Try again later';
  return "Our server couldn't delete your account. Try again in a minute";
}

function belongsTo(session: DiscoverSession | null, target: DeleteTarget): session is DiscoverSession {
  return (
    !!session &&
    session.provider === target.provider &&
    session.accountId === target.accountId &&
    session.viewer.id === target.viewerId
  );
}

/** A session made from the connected Google or GitHub account, if that is still the target's. */
async function signInFor(deps: DeleteAccountDeps, target: DeleteTarget): Promise<DiscoverSession> {
  let session: DiscoverSession | null;
  try {
    session = await deps.signIn();
  } catch (error) {
    const status = error instanceof DiscoverAuthError ? error.status : 0;
    throw new AccountDeleteError(status === 0 ? UNREACHABLE : messageFor(status), status);
  }
  if (!session) throw new AccountDeleteError('Sign in first, then delete your account', 0);
  if (!belongsTo(session, target)) throw new AccountDeleteError(ACCOUNT_CHANGED, 0);
  return session;
}

/** The delete, naming the confirmed account so the server can turn away a session for any other. */
async function send(deps: DeleteAccountDeps, session: DiscoverSession, target: DeleteTarget): Promise<Response> {
  try {
    return await deps.fetch(`${deps.url}/api/openscreengen/account?account=${encodeURIComponent(target.viewerId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${session.token}` },
    });
  } catch {
    throw new AccountDeleteError(UNREACHABLE, 0);
  }
}

/**
 * Ask the server to delete `target`, the account the person confirmed. Resolves
 * with the id of the account it deleted.
 *
 * The session kept here goes out only when it is the target's: the same Google,
 * GitHub or email account, and the same account on our server. It can be
 * another's for a moment: switching Google or GitHub accounts shows the new one
 * at once while the session for it is still being made. For a Google or GitHub
 * target, a session is then made from the connection, and used only if it is
 * still the target's; a token the server no longer takes is swapped once the
 * same way. A login that now stands for a different account on the server
 * (the confirmed one went meanwhile) is not deleted in its place, and the
 * server checks the same, since the request names the account. An email
 * account is reached only with its own session: storage connected beside it can
 * belong to a different account on the server, so a new code comes first.
 */
export async function deleteCommunityAccount(deps: DeleteAccountDeps, target: DeleteTarget): Promise<string> {
  if (!deps.url) throw new AccountDeleteError(UNREACHABLE, 0);
  let session = deps.session();
  if (!belongsTo(session, target)) {
    if (target.provider === 'email' || deps.lapsed()) throw new AccountDeleteError(SIGN_IN_AGAIN, 401);
    session = await signInFor(deps, target);
  }
  let response = await send(deps, session, target);
  if (response.status === 401) {
    deps.clear(session);
    if (target.provider === 'email') throw new AccountDeleteError(SIGN_IN_AGAIN, 401);
    try {
      await deps.refresh();
    } catch {
      throw new AccountDeleteError(SIGN_IN_AGAIN, 401);
    }
    session = await signInFor(deps, target);
    response = await send(deps, session, target);
  }
  if (!response.ok) throw new AccountDeleteError(messageFor(response.status), response.status);
  return session.viewer.id;
}

function liveDeps(): DeleteAccountDeps {
  return {
    url: DISCOVER_URL,
    fetch: (input, init) => window.fetch(input, init),
    session: getDiscoverSession,
    lapsed: () => !!getLapsedEmailSignIn(),
    signIn: signInToDiscover,
    clear: (refused) => {
      if (getDiscoverSession()?.token === refused.token) clearDiscoverSession();
    },
    refresh: async () => {
      const storage = getAccountSession();
      if (storage) await withFreshSession(storage);
    },
  };
}

/**
 * Delete the account the person confirmed, then sign out here. Storage and the
 * community session both go at once, so nothing in this window signs in again
 * and makes a new account; then the cloud links that pointed at the deleted
 * copies; then the provider token (Google revokes it, GitHub has nothing to
 * revoke).
 */
export async function deleteMyAccount(target: DeleteTarget, deps: DeleteAccountDeps = liveDeps()): Promise<void> {
  const deletedId = await deleteCommunityAccount(deps, target);
  const storage = getAccountSession();
  setAccountSession(null);
  signOutOfDiscover();
  await deleteCloudLinksOfAccount(deletedId);
  if (storage) await getProvider(storage.provider).signOut(storage).catch(() => undefined);
}
