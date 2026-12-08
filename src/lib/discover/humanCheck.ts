/**
 * The human check in front of the email code door (pb-hooks/lib/humanCheck.js).
 *
 * After too many tries from one address or network, the box answers 428 with a
 * challenge: a salt, the SHA-256 of the salt followed by a secret number, the
 * largest that number can be, and the box's signature over the lot. This device
 * finds the number by trying each one in turn and sends it back with the
 * signature, which the box checks before it believes any of it. It is the
 * ALTCHA scheme, run here with no third party: nothing leaves the device but
 * the answer, and it goes only to the box that asked.
 *
 * A person's device does this once. A script that wants a thousand tries does
 * it a thousand times, and each try past the limit doubles the work.
 *
 * ## Speed
 *
 * Web Crypto would need one promise per number, which is far too slow for a
 * million of them. So this is SHA-256 in plain JavaScript, and the salt's
 * whole 64-byte blocks are hashed once: every guess after that costs one block
 * (two when the salt ends near a block's edge), and only the words that hold
 * the digits are rebuilt between guesses. The search gives the page back every
 * few milliseconds, so the screen keeps moving while it runs.
 */

export type HumanCheckChallenge = {
  algorithm: 'SHA-256';
  /** The SHA-256 of the salt and the secret number, in lower case hex. */
  challenge: string;
  salt: string;
  /** The largest the secret number can be. */
  maxNumber: number;
  signature: string;
  /** Ask for a tick before the work starts. */
  checkbox: boolean;
};

export type HumanCheckProof = {
  algorithm: 'SHA-256';
  challenge: string;
  salt: string;
  number: number;
  signature: string;
};

/**
 * The most work this device takes on. The box never asks for more than 10^8
 * (MAX_WORK in pb-hooks/lib/humanCheck.js); a challenge past this is not one it
 * sent.
 */
export const MAX_WORK = 100_000_000;

const HEX64_RE = /^[0-9a-f]{64}$/;

/** The challenge in a 428 body, or null when it is not one this can solve. */
export function readChallenge(value: unknown): HumanCheckChallenge | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const { algorithm, challenge, salt, maxNumber, signature } = raw;
  if (algorithm !== 'SHA-256') return null;
  if (typeof challenge !== 'string' || !HEX64_RE.test(challenge)) return null;
  if (typeof salt !== 'string' || !salt || salt.length > 512) return null;
  if (typeof signature !== 'string' || !signature || signature.length > 256) return null;
  if (typeof maxNumber !== 'number' || !Number.isInteger(maxNumber) || maxNumber < 1 || maxNumber > MAX_WORK) {
    return null;
  }
  return { algorithm, challenge, salt, maxNumber, signature, checkbox: raw.checkbox === true };
}

// ---------------------------------------------------------------------------
// SHA-256
// ---------------------------------------------------------------------------

const K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const INITIAL = new Int32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

/**
 * One SHA-256 block: `from` and the 16 words of `block` starting at `at` give
 * `into`. `w` is scratch space for the 64-word schedule. `from` and `into` may
 * be the same array.
 */
function compress(from: Int32Array, block: Int32Array, at: number, w: Int32Array, into: Int32Array): void {
  for (let i = 0; i < 16; i++) w[i] = block[at + i];
  for (let i = 16; i < 64; i++) {
    const x = w[i - 15];
    const y = w[i - 2];
    const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
    const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
  }
  let a = from[0];
  let b = from[1];
  let c = from[2];
  let d = from[3];
  let e = from[4];
  let f = from[5];
  let g = from[6];
  let h = from[7];
  for (let i = 0; i < 64; i++) {
    const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const t1 = (h + s1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
    const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g;
    g = f;
    f = e;
    e = (d + t1) | 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) | 0;
  }
  into[0] = (from[0] + a) | 0;
  into[1] = (from[1] + b) | 0;
  into[2] = (from[2] + c) | 0;
  into[3] = (from[3] + d) | 0;
  into[4] = (from[4] + e) | 0;
  into[5] = (from[5] + f) | 0;
  into[6] = (from[6] + g) | 0;
  into[7] = (from[7] + h) | 0;
}

/** Bytes as big-endian words, `count` of them, zero past the end of the bytes. */
function wordsOf(bytes: Uint8Array, count: number): Int32Array {
  const words = new Int32Array(count);
  for (let i = 0; i < bytes.length; i++) words[i >> 2] |= bytes[i] << (24 - (i & 3) * 8);
  return words;
}

function hexOf(state: Int32Array): string {
  let out = '';
  for (let i = 0; i < 8; i++) out += (state[i] >>> 0).toString(16).padStart(8, '0');
  return out;
}

/** SHA-256 of some bytes, in hex. The search below uses the same blocks; this is what the tests hold it to. */
export function sha256Hex(bytes: Uint8Array): string {
  const blocks = Math.ceil((bytes.length + 9) / 64);
  const padded = new Uint8Array(blocks * 64);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const bits = bytes.length * 8;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bits / 0x100000000));
  view.setUint32(padded.length - 4, bits >>> 0);
  const words = wordsOf(padded, blocks * 16);
  const state = new Int32Array(INITIAL);
  const w = new Int32Array(64);
  for (let i = 0; i < blocks; i++) compress(state, words, i * 16, w, state);
  return hexOf(state);
}

// ---------------------------------------------------------------------------
// The search
// ---------------------------------------------------------------------------

/**
 * Tries the numbers `from` to `to` (both included) after `salt`, and answers
 * the one whose hash is `target`, or -1. Kept apart from the timing so the
 * tests and the benchmark can call it directly.
 */
export function searchRange(salt: Uint8Array, target: string, from: number, to: number): number {
  const goal = new Int32Array(8);
  for (let i = 0; i < 8; i++) goal[i] = parseInt(target.slice(i * 8, i * 8 + 8), 16) | 0;

  // The salt's whole blocks, hashed once.
  const whole = salt.length - (salt.length % 64);
  const mid = new Int32Array(INITIAL);
  const w = new Int32Array(64);
  if (whole > 0) {
    const head = wordsOf(salt.subarray(0, whole), whole / 4);
    for (let at = 0; at < whole / 4; at += 16) compress(mid, head, at, w, mid);
  }
  const rest = salt.subarray(whole);

  const out = new Int32Array(8);
  let digits = String(Math.max(0, from));
  let tail: Uint8Array = new Uint8Array(0);
  let block: Int32Array = new Int32Array(0);
  let blocks = 0;
  let first = 0; // the first word that holds a digit
  let last = 0; // the last word that holds a digit or the end marker

  /** Lay out the tail for numbers of this many digits: salt rest, digits, 0x80, zeros, length. */
  const layout = (count: number) => {
    const length = rest.length + count;
    blocks = length + 9 <= 64 ? 1 : 2;
    tail = new Uint8Array(blocks * 64);
    tail.set(rest);
    tail[length] = 0x80;
    const bits = (salt.length + count) * 8;
    const view = new DataView(tail.buffer);
    view.setUint32(tail.length - 8, Math.floor(bits / 0x100000000));
    view.setUint32(tail.length - 4, bits >>> 0);
    first = rest.length >> 2;
    last = length >> 2;
  };

  let n = Math.max(0, from);
  layout(digits.length);
  for (let i = 0; i < digits.length; i++) tail[rest.length + i] = digits.charCodeAt(i);
  block = wordsOf(tail, blocks * 16);

  while (n <= to) {
    if (blocks === 1) {
      compress(mid, block, 0, w, out);
    } else {
      compress(mid, block, 0, w, out);
      compress(out, block, 16, w, out);
    }
    if (
      out[0] === goal[0] &&
      out[1] === goal[1] &&
      out[2] === goal[2] &&
      out[3] === goal[3] &&
      out[4] === goal[4] &&
      out[5] === goal[5] &&
      out[6] === goal[6] &&
      out[7] === goal[7]
    ) {
      return n;
    }

    // The next number, digit by digit in place, so no string is built per guess.
    n += 1;
    if (n > to) break;
    let at = rest.length + digits.length - 1;
    while (at >= rest.length && tail[at] === 57) {
      tail[at] = 48;
      at -= 1;
    }
    if (at < rest.length) {
      // 99 became 100: one more digit, so the end marker and the length move.
      digits = String(n);
      layout(digits.length);
      for (let i = 0; i < digits.length; i++) tail[rest.length + i] = digits.charCodeAt(i);
      block = wordsOf(tail, blocks * 16);
      continue;
    }
    tail[at] += 1;
    for (let word = first; word <= last; word++) {
      const byte = word * 4;
      block[word] = (tail[byte] << 24) | (tail[byte + 1] << 16) | (tail[byte + 2] << 8) | tail[byte + 3];
    }
  }
  return -1;
}

/** Thrown when the search is stopped, the way fetch is. */
function abortError(): Error {
  try {
    return new DOMException('The check was stopped', 'AbortError');
  } catch {
    const error = new Error('The check was stopped');
    error.name = 'AbortError';
    return error;
  }
}

export function isAbortError(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { name?: unknown }).name === 'AbortError';
}

/**
 * Give the page back for a moment. A message channel runs sooner than a timer,
 * which browsers hold to 4 ms or more once timers nest.
 */
function yieldToPage(): Promise<void> {
  if (typeof MessageChannel === 'undefined') return new Promise((resolve) => setTimeout(resolve, 0));
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** How long one stretch of the search holds the page before giving it back. */
const SLICE_MS = 12;

/**
 * Find the number and answer the proof. `onProgress` hears the share of the
 * numbers tried so far, from 0 to 1, after each stretch. Rejects with an
 * AbortError when `signal` stops it, and with an Error when no number fits,
 * which a challenge from the box never does.
 */
export async function solveHumanCheck(
  challenge: HumanCheckChallenge,
  options: { signal?: AbortSignal; onProgress?: (share: number) => void } = {}
): Promise<HumanCheckProof> {
  const { signal, onProgress } = options;
  const salt = new TextEncoder().encode(challenge.salt);
  const max = challenge.maxNumber;
  let from = 0;
  let step = 2048;

  while (from <= max) {
    if (signal?.aborted) throw abortError();
    const started = now();
    while (from <= max) {
      const before = now();
      const to = Math.min(max, from + step - 1);
      const found = searchRange(salt, challenge.challenge, from, to);
      if (found >= 0) {
        onProgress?.(1);
        return {
          algorithm: 'SHA-256',
          challenge: challenge.challenge,
          salt: challenge.salt,
          number: found,
          signature: challenge.signature,
        };
      }
      from = to + 1;
      // Each run of numbers grows or shrinks to take a few milliseconds on
      // this device, so the clock is read often enough and no more.
      const took = now() - before;
      if (took < 2) step = Math.min(step * 2, 1 << 20);
      else if (took > 6) step = Math.max(256, step >> 1);
      if (now() - started >= SLICE_MS) break;
    }
    onProgress?.(Math.min(1, from / (max + 1)));
    await yieldToPage();
  }
  throw new Error('No number solves that check');
}
