// How much a zlib stream inflates to, counted without making the bytes.
//
// A damaged PNG check (src/lib/cutout/picture.ts) needs only to know whether
// a picture's image data holds every row its header says. Inflating it to
// find out made the whole image at once: 36 MB for a 4000 x 3000 photo, on
// top of the decode that follows, in a web view that's killed for memory. A
// back-reference only copies bytes already made, so counting them needs no
// window and no output at all: this walks the stream (RFC 1950 and 1951) as
// its pieces come, and keeps two code tables.

/** Where each length code (257 to 285) starts, and how many extra bits follow it. */
const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
/** Where each distance code (0 to 29) starts, and how many extra bits follow it. */
const DISTANCE_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145,
  8193, 12289, 16385, 24577,
];
const DISTANCE_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
/** The order a dynamic block gives the lengths of its code-length code in. */
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const MAX_BITS = 15;

/**
 * A Huffman code as a table read with the stream's next `bits` bits, low bit
 * first: each entry is the symbol times 16 plus its code's length, 0 where no
 * code starts.
 */
interface Code {
  table: Uint16Array;
  bits: number;
}

/**
 * The code a list of code lengths gives (RFC 1951, 3.2.2), written into
 * `table`. Null when the lengths ask for more codes than fit. A code with
 * room left over is allowed, as zlib allows a lone distance code: a pattern
 * no code has is caught when it's read.
 */
function buildCode(lengths: ArrayLike<number>, table: Uint16Array): Code | null {
  const count = new Uint16Array(MAX_BITS + 1);
  let bits = 0;
  for (let i = 0; i < lengths.length; i++) {
    count[lengths[i]] += 1;
    if (lengths[i] > bits) bits = lengths[i];
  }
  count[0] = 0;
  let left = 1;
  for (let length = 1; length <= MAX_BITS; length++) {
    left = left * 2 - count[length];
    if (left < 0) return null;
  }
  const next = new Uint16Array(MAX_BITS + 2);
  for (let length = 1, code = 0; length <= MAX_BITS; length++) {
    code = (code + count[length - 1]) << 1;
    next[length] = code;
  }
  const size = 1 << bits;
  table.fill(0, 0, size);
  for (let symbol = 0; symbol < lengths.length; symbol++) {
    const length = lengths[symbol];
    if (!length) continue;
    // Huffman codes go into the stream high bit first, so the table is read reversed.
    let reversed = 0;
    for (let code = next[length]++, bit = 0; bit < length; bit++, code >>= 1) reversed = (reversed << 1) | (code & 1);
    const entry = (symbol << 4) | length;
    for (let at = reversed; at < size; at += 1 << length) table[at] = entry;
  }
  return { table, bits };
}

let fixedCodes: [Code, Code] | null = null;

/** The codes of a block with fixed Huffman codes. */
function fixed(): [Code, Code] {
  if (!fixedCodes) {
    const literals = new Uint8Array(288);
    literals.fill(8, 0, 144);
    literals.fill(9, 144, 256);
    literals.fill(7, 256, 280);
    literals.fill(8, 280, 288);
    // Thirty distance codes of five bits: 30 and 31 are in the code but mean nothing.
    fixedCodes = [buildCode(literals, new Uint16Array(1 << 9))!, buildCode(new Uint8Array(30).fill(5), new Uint16Array(1 << 5))!];
  }
  return fixedCodes;
}

/** Bytes the walk wants in hand before a symbol: a length and a distance with their extra bits are 48 bits at most. */
const SYMBOL_BYTES = 8;
/** Before a block: its header, and a dynamic block's code lengths, which are under 4,500 bits. */
const BLOCK_BYTES = 600;

/**
 * The walk itself: it yields when it wants another piece of the stream (null
 * at the end), and returns whether `enough` bytes came out.
 */
function* walk(enough: number): Generator<void, boolean, Uint8Array | null> {
  if (enough <= 0) return true;
  // The piece being read, and the pieces in hand after it.
  let piece: Uint8Array = new Uint8Array(0);
  let at = 0;
  const queue: Uint8Array[] = [];
  let queued = 0;
  let ended = false;
  // Bits read and not yet used, the first in the lowest bit.
  let hold = 0;
  let held = 0;
  /** On to the next piece in hand once this one is used up; false when none is left. */
  const onward = (): boolean => {
    while (at >= piece.length) {
      const next = queue.shift();
      if (!next) return false;
      queued -= next.length;
      piece = next;
      at = 0;
    }
    return true;
  };
  /** One more byte into `hold`; false at the end of what's in hand. */
  const more = (): boolean => {
    if (!onward()) return false;
    hold |= piece[at++] << held;
    held += 8;
    return true;
  };
  /** The next `n` bits (up to 16) as a number; -1 when the stream ends first. */
  const take = (n: number): number => {
    while (held < n) if (!more()) return -1;
    const value = hold & ((1 << n) - 1);
    hold >>>= n;
    held -= n;
    return value;
  };
  /** The next symbol in `code`; -1 for a pattern no code has, or the end of the stream. */
  const symbol = (code: Code): number => {
    while (held < code.bits) if (!more()) break;
    const entry = code.table[hold & ((1 << code.bits) - 1)];
    const length = entry & 15;
    if (!entry || length > held) return -1;
    hold >>>= length;
    held -= length;
    return entry >> 4;
  };
  /** Pieces of the stream until `bytes` are in hand, or it has ended. */
  function* gather(bytes: number): Generator<void, void, Uint8Array | null> {
    while (!ended && piece.length - at + queued < bytes) {
      const next = yield;
      if (next === null) ended = true;
      else if (next.length) {
        queue.push(next);
        queued += next.length;
      }
    }
  }

  yield* gather(2);
  const head = take(8);
  const flags = take(8);
  // Deflate, a window of 32 KB at most, a header that checks out, and no preset dictionary (PNG has none).
  if (head < 0 || flags < 0 || (head & 15) !== 8 || head >> 4 > 7 || ((head << 8) | flags) % 31 !== 0 || flags & 32) return false;

  const literalTable = new Uint16Array(1 << MAX_BITS);
  const distanceTable = new Uint16Array(1 << MAX_BITS);
  const lengthsTable = new Uint16Array(1 << 7);
  let made = 0;
  for (let last = 0; !last; ) {
    yield* gather(BLOCK_BYTES);
    last = take(1);
    const type = take(2);
    if (last < 0 || type < 0) return false;
    if (type === 0) {
      // Stored: from the next byte, a length, its complement, then that many bytes as they are.
      hold >>>= held & 7;
      held -= held & 7;
      const length = take(16);
      const complement = take(16);
      if (length < 0 || complement < 0 || length !== (~complement & 0xffff)) return false;
      let skip = length;
      for (; skip > 0 && held > 0; skip--) {
        hold >>>= 8;
        held -= 8;
      }
      while (skip > 0) {
        if (!onward()) {
          yield* gather(1);
          if (!onward()) return made + (length - skip) >= enough;
        }
        const step = Math.min(skip, piece.length - at);
        at += step;
        skip -= step;
      }
      made += length;
      if (made >= enough) return true;
      continue;
    }
    let literal: Code;
    let distance: Code;
    if (type === 1) {
      [literal, distance] = fixed();
    } else if (type === 2) {
      const literals = take(5);
      const distances = take(5);
      const lengthCodes = take(4);
      if (literals < 0 || distances < 0 || lengthCodes < 0 || literals > 29 || distances > 29) return false;
      const codeLengths = new Uint8Array(19);
      for (let i = 0; i < lengthCodes + 4; i++) {
        const length = take(3);
        if (length < 0) return false;
        codeLengths[CODE_LENGTH_ORDER[i]] = length;
      }
      const lengthCode = buildCode(codeLengths, lengthsTable);
      if (!lengthCode) return false;
      const lengths = new Uint8Array(literals + 257 + distances + 1);
      for (let i = 0; i < lengths.length; ) {
        const value = symbol(lengthCode);
        if (value < 0) return false;
        if (value < 16) {
          lengths[i++] = value;
          continue;
        }
        // 16 repeats the last length 3 to 6 times, 17 and 18 give 3 to 10 and 11 to 138 zeros.
        const extra = take(value === 16 ? 2 : value === 17 ? 3 : 7);
        if (extra < 0 || (value === 16 && i === 0)) return false;
        const repeat = extra + (value === 18 ? 11 : 3);
        if (i + repeat > lengths.length) return false;
        lengths.fill(value === 16 ? lengths[i - 1] : 0, i, i + repeat);
        i += repeat;
      }
      // A block with no end-of-block code can't end.
      if (!lengths[256]) return false;
      const literalCode = buildCode(lengths.subarray(0, literals + 257), literalTable);
      const distanceCode = buildCode(lengths.subarray(literals + 257), distanceTable);
      if (!literalCode || !distanceCode) return false;
      literal = literalCode;
      distance = distanceCode;
    } else {
      return false;
    }
    for (;;) {
      if (!ended && piece.length - at + queued < SYMBOL_BYTES) yield* gather(SYMBOL_BYTES);
      const value = symbol(literal);
      if (value < 0) return false;
      if (value < 256) {
        made += 1;
      } else if (value === 256) {
        break;
      } else {
        const index = value - 257;
        if (index >= 29) return false;
        const extra = take(LENGTH_EXTRA[index]);
        const code = symbol(distance);
        if (extra < 0 || code < 0 || code >= 30) return false;
        const far = take(DISTANCE_EXTRA[code]);
        // A copy from before the first byte made is a damaged stream.
        if (far < 0 || DISTANCE_BASE[code] + far > made) return false;
        made += LENGTH_BASE[index] + extra;
      }
      if (made >= enough) return true;
    }
  }
  return false;
}

/**
 * Whether the zlib stream that `pieces` gives, one after another, inflates to
 * at least `enough` bytes before it ends or breaks. Nothing is inflated: the
 * bytes are counted, and each piece is let go once it's read, so memory
 * doesn't grow with the stream. What comes after the first `enough` bytes
 * isn't asked for, and `pieces` is left open for its owner to go on with.
 */
export async function inflatesTo(pieces: AsyncIterable<Uint8Array> | Iterable<Uint8Array>, enough: number): Promise<boolean> {
  const source =
    Symbol.asyncIterator in pieces
      ? (pieces as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]()
      : (pieces as Iterable<Uint8Array>)[Symbol.iterator]();
  const walker = walk(enough);
  let step = walker.next();
  while (!step.done) {
    const next = await source.next();
    step = walker.next(next.done ? null : next.value);
  }
  return step.value;
}
