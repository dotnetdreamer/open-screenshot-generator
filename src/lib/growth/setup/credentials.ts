// Keys, secrets and tokens that the Ask AI assistant's Social setup keeps
// away from the model: a social network's developer pages show them as
// text, in a box or in what a Copy button copies, and the person may paste
// one into the chat. Each one is replaced by a mark before the text goes to
// a model, and the app keeps the value the mark stands for. To connect an
// account the model names marks; the app fills in the values
// (assistant.ts, connect_social_account).
//
// A mark is the same for the same value wherever it shows, so a key seen on
// one page can be named after the page has moved on. It says how long the
// value is and nothing else about it.
//
// The driver bundles this file too, so it imports nothing.

/** A mark as the outline shows it. */
export const CREDENTIAL_MARK = /\[credential ([0-9a-f]{8}), \d+ characters\]/g;

/** The mark for a value. */
export function markOf(value: string): string {
  return `[credential ${idOf(value)}, ${value.length} characters]`;
}

/** The id a model names a mark by: the whole mark, or "credential 1a2b3c4d". Null for anything else. */
export function credentialId(text: string): string | null {
  const match = /^\s*\[?\s*credential\s+([0-9a-f]{8})(?:\s*,\s*\d+\s+characters)?\s*\]?\s*$/i.exec(text);
  return match ? match[1].toLowerCase() : null;
}

/** FNV-1a over the value's UTF-16 units: eight hex digits, the same for the same value on every page. */
function idOf(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** A run of the characters keys and tokens are made of: letters, digits and . _ ~ + / = % - */
const RUN = /[A-Za-z0-9][A-Za-z0-9._~+/=%-]*/g;
/** Bluesky's app passwords: four groups of four, letters and digits. */
const APP_PASSWORD = /^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/;
/** A web address, up to the first space, quote, bracket or angle bracket. */
const ADDRESS = /\bhttps?:\/\/[^\s"'<>()[\]]+/g;
/** A value in an address whose name says it is private: ?access_token=... */
const PRIVATE_PARAM = /([?&#][A-Za-z_]*(?:token|secret|key|code|password)[A-Za-z_]*=)([^&#\s"'<>]+)/gi;

/** Whether a run of letters and digits reads as a key or a token rather than a word, a name, a date or an address. */
export function looksLikeCredential(run: string): boolean {
  if (APP_PASSWORD.test(run)) return true;
  if (run.length < 16) return false;
  // A date and time: 2026-11-30T15:43:27Z.
  if (/^\d{4}-\d{2}-\d{2}/.test(run)) return false;
  // A host name or a handle, all lower case: api.x.com, someone2.bsky.social.
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(run) && /\.[a-z]{2,24}$/.test(run)) return false;
  // A path inside a site: en/portal/projects/123/apps.
  if (/^[a-z0-9-]+(?:\/[a-z0-9_-]+)+\/?$/.test(run)) return false;
  const letters = /[A-Za-z]/.test(run);
  const digits = /\d/.test(run);
  if (letters && digits) return true;
  // Mixed case and long, as a key of letters only would be.
  return run.length >= 24 && /[a-z]/.test(run) && /[A-Z]/.test(run);
}

/**
 * `text` with every key or token in it replaced by its mark, each value put
 * in `held` under the mark's id. An address keeps its shape: only the value
 * of a parameter named like a token is held. Text that is already a mark
 * stays as it is.
 */
export function holdCredentials(text: string, held: Map<string, string>): string {
  if (!text) return text;
  const keep = (value: string) => {
    held.set(idOf(value), value);
    return markOf(value);
  };
  // Addresses first: they stay readable, and only a private value in one is held.
  const withAddresses = text.replace(ADDRESS, (address) =>
    address.replace(PRIVATE_PARAM, (_whole, name: string, value: string) => (value.length >= 8 ? `${name}${keep(value)}` : `${name}${value}`))
  );
  const skip: Array<[number, number]> = [];
  for (const match of withAddresses.matchAll(ADDRESS)) skip.push([match.index ?? 0, (match.index ?? 0) + match[0].length]);
  for (const match of withAddresses.matchAll(CREDENTIAL_MARK)) skip.push([match.index ?? 0, (match.index ?? 0) + match[0].length]);
  const skipped = (at: number) => skip.some(([start, end]) => at >= start && at < end);
  let out = '';
  let last = 0;
  for (const match of withAddresses.matchAll(RUN)) {
    const start = match.index ?? 0;
    if (skipped(start)) continue;
    // The full stop after a key at the end of a sentence isn't part of it.
    const value = match[0].replace(/\.+$/, '');
    if (!looksLikeCredential(value)) continue;
    out += withAddresses.slice(last, start) + keep(value);
    last = start + value.length;
  }
  return last === 0 ? withAddresses : out + withAddresses.slice(last);
}

/** The ids of the marks in `text`. */
export function marksIn(text: string): string[] {
  return Array.from(text.matchAll(CREDENTIAL_MARK), (match) => match[1]);
}
