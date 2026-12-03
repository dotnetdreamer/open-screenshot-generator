/**
 * Quick start's optional matching by meaning, the pure half: the text each
 * template is embedded as, the vector bank that ships with the app and its
 * checks, and how a similarity becomes a bounded nudge on top of
 * rankTemplates' own score.
 *
 * Nothing here runs the model or touches the DOM, so the generator
 * (scripts/gen-template-embeddings.mjs), the unit tests and the page all
 * share it. rankTemplates stays as it is: fusion takes its complete, ordered
 * result and only reorders it.
 *
 * The settings in MATCHING were chosen on 47 cases written before any model
 * output was seen (November 2026, docs/TEMPLATE-MATCHING.md): 21 to choose
 * with, 26 held back to check. On the held-back cases the designs that suit
 * the request in the top three went from 16 to 45, 21 cases better, 4 worse
 * (all four from screenshots alone), with no design added that misses the
 * device or drops screenshots.
 */

import { DEVICE_REGISTRY } from '@/lib/deviceRegistry';
import { hash32 } from '@/lib/i18n/hash';
import { SEMANTIC_MODEL } from './semanticModel';
import { asksForFeatureGraphic, namedTemplates, type IntakeProfile, type TemplateIndexEntry, type TemplateScore } from './templateIndex';

export const BANK_SCHEMA = 1;
/** Bumped whenever templateDescriptor changes what it writes. */
export const DESCRIPTOR_VERSION = 1;
/** Where the bank is served from, before the base path. */
export const BANK_PATH = '/data/ai/template-embeddings.json';

/** The model's prompt for a search query (its model card's "search result" task). */
export const QUERY_PREFIX = 'task: search result | query: ';

export interface FusionWeights {
  /** Points a typed search can add at most. */
  query: number;
  /** Points the screenshots can add at most. */
  shots: number;
  /** Cosine above the request's average, past the floor, that earns the full points. */
  margin: number;
  /** Cosine above the average that earns nothing yet, so a flat field earns nothing. */
  floor: number;
}

/**
 * How matching reads and weighs things.
 *
 * All 768 dimensions: the first 256 alone placed 32 suitable designs in the
 * top three on the cases used to choose, against 40. Screenshots are read at
 * the vision encoder's smallest budget (70): it matched as well as 140 and
 * 280 there, at 0.9 s a screenshot against 3.3 s for 280 on an Intel UHD,
 * and with about a third less GPU memory. A screenshot is compared with each
 * template's description, not its preview picture: a screenshot against a
 * preview found the demo app in it rather than the design (20 to 22 against
 * 30). A typed search can add up to the 60 points rankTemplates gives words
 * it finds, the screenshots up to the 45 a perfect fit gets.
 */
export const MATCHING = {
  dims: 768,
  shotBudget: 70,
  fusion: { query: 60, shots: 45, margin: 0.04, floor: 0.01 } satisfies FusionWeights,
};

/** The model's prompt for a document in the same task. */
export function documentText(title: string, text: string): string {
  return `title: ${title.trim() || 'none'} | text: ${text.trim()}`;
}

/** What each template category is, in words. */
const SURFACE: Record<string, string> = {
  screenshots: 'App Store and Google Play screenshots',
  'apple-watch': 'Apple Watch App Store screenshots',
  mac: 'Mac App Store screenshots',
  'app-preview': 'App Store preview video',
  'play-feature-graphic': 'Google Play feature graphic banner',
};

/**
 * Facts read off the template's artboards, in words: what it is for, its
 * shape, its frames and its tone, the things rankTemplates scores on. Added to
 * the description they placed 42 suitable designs in the top three on the
 * cases used to choose, against 40 for the description alone.
 */
export function templateFacts(entry: TemplateIndexEntry): string {
  const { width, height } = entry.canvas;
  const shape = width > height * 1.1 ? 'landscape' : height > width * 1.1 ? 'portrait' : 'square';
  const families = [...new Set(entry.deviceTypes.map((d) => (DEVICE_REGISTRY[d]?.label ?? d).replace(/\s*\(.*\)$/, '')))];
  const frames = entry.slots.length
    ? `${entry.slots.length} device frame${entry.slots.length === 1 ? '' : 's'} (${families.join(', ')})`
    : 'no device frames';
  const boards = `${entry.boardCount} ${shape} artboard${entry.boardCount === 1 ? '' : 's'}`;
  return `${SURFACE[entry.category ?? ''] ?? 'App screenshots'}. ${boards}, ${frames}, ${entry.isDark ? 'dark' : 'light'} backgrounds.`;
}

/** The document a template is embedded as. */
export function templateDescriptor(template: { name: string; description?: string }, entry: TemplateIndexEntry): string {
  return documentText(template.name, `${(template.description ?? '').trim()} ${templateFacts(entry)}`);
}

/** A template's fingerprint in the bank: the exact text its vector was made from. */
export function templateHash(descriptor: string): string {
  return hash32(`${DESCRIPTOR_VERSION}\n${descriptor}`);
}

// --- the bank ---------------------------------------------------------------------------

/** The file as it ships in public/data/ai/. */
export interface TemplateBankFile {
  schema: number;
  descriptorVersion: number;
  model: { model: string; modelRevision: string; export: string; exportRevision: string; dtype: string };
  /** onnxruntime-web's version when the bank was made. */
  runtime: string;
  /** Dimensions kept, each vector made unit length again. */
  dims: number;
  queryPrefix: string;
  /** Vectors as signed bytes, base64, each with the scale that brings it back. */
  encoding: 'int8';
  /** Every template's id and hash, in catalog order, hashed. */
  catalog: string;
  templates: Array<{ id: string; hash: string; vector: string; scale: number }>;
}

/** Template id to its unit vector. */
export type TemplateBank = Map<string, Float32Array>;

export function catalogFingerprint(items: Array<{ id: string; hash: string }>): string {
  return hash32(items.map((item) => `${item.id}:${item.hash}`).join('\n'));
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** A vector as signed bytes and the scale that brings them back. */
export function encodeVector(vector: ArrayLike<number>): { vector: string; scale: number } {
  let max = 0;
  for (let i = 0; i < vector.length; i++) max = Math.max(max, Math.abs(vector[i]));
  const scale = max > 0 ? max / 127 : 1;
  const bytes = new Int8Array(vector.length);
  for (let i = 0; i < vector.length; i++) bytes[i] = Math.max(-127, Math.min(127, Math.round(vector[i] / scale)));
  return { vector: bytesToBase64(new Uint8Array(bytes.buffer)), scale };
}

/** The vector back at unit length, or null when it is not `dims` finite numbers with some length. */
export function decodeVector(data: unknown, scale: unknown, dims: number): Float32Array | null {
  if (typeof data !== 'string' || typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0) return null;
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(data);
  } catch {
    return null;
  }
  if (bytes.length !== dims) return null;
  const signed = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length);
  const out = new Float32Array(dims);
  let sum = 0;
  for (let i = 0; i < dims; i++) {
    out[i] = signed[i] * scale;
    sum += out[i] * out[i];
  }
  const norm = Math.sqrt(sum);
  if (!(norm > 1e-6) || !Number.isFinite(norm)) return null;
  for (let i = 0; i < dims; i++) out[i] /= norm;
  return out;
}

export type BankCheck = { ok: true; bank: TemplateBank } | { ok: false; reason: 'unreadable' | 'format' | 'model' | 'catalog' | 'vector' };

/**
 * Accepts the bank only when it was made by this model, in this format, and
 * holds a vector made from the current text of every template being ranked.
 * A template edited or added since the bank was made turns the whole bank
 * down: an old vector attached to a changed template would rank it on what
 * it used to say. A vector for a template that is not being ranked (one whose
 * file did not load) is left unused. The unit tests hold the shipped bank to
 * the whole catalog.
 */
export function checkBank(raw: unknown, templates: Array<{ id: string; hash: string }>, dims = MATCHING.dims): BankCheck {
  const file = raw as Partial<TemplateBankFile> | null;
  if (!file || typeof file !== 'object' || !Array.isArray(file.templates)) return { ok: false, reason: 'unreadable' };
  if (file.schema !== BANK_SCHEMA || file.descriptorVersion !== DESCRIPTOR_VERSION || file.encoding !== 'int8') return { ok: false, reason: 'format' };
  if (file.dims !== dims || file.queryPrefix !== QUERY_PREFIX) return { ok: false, reason: 'format' };
  const model = file.model;
  if (
    !model ||
    model.model !== SEMANTIC_MODEL.model ||
    model.modelRevision !== SEMANTIC_MODEL.modelRevision ||
    model.export !== SEMANTIC_MODEL.export ||
    model.exportRevision !== SEMANTIC_MODEL.exportRevision ||
    model.dtype !== SEMANTIC_MODEL.dtype
  ) {
    return { ok: false, reason: 'model' };
  }
  const wanted = new Map(templates.map((t) => [t.id, t.hash]));
  const seen = new Set<string>();
  const bank: TemplateBank = new Map();
  for (const item of file.templates) {
    if (!item || typeof item.id !== 'string' || typeof item.hash !== 'string' || seen.has(item.id)) return { ok: false, reason: 'format' };
    seen.add(item.id);
    if (!wanted.has(item.id)) continue;
    if (wanted.get(item.id) !== item.hash) return { ok: false, reason: 'catalog' };
    const vector = decodeVector(item.vector, item.scale, dims);
    if (!vector) return { ok: false, reason: 'vector' };
    bank.set(item.id, vector);
  }
  if (bank.size !== wanted.size) return { ok: false, reason: 'catalog' };
  return { ok: true, bank };
}

// --- similarity and fusion --------------------------------------------------------------

export function dot(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) sum += a[i] * b[i];
  return sum;
}

/** Similarities keyed by template id. */
export type Similarities = Map<string, number>;

/** A query vector against every template in the bank. */
export function querySimilarities(query: Float32Array, bank: TemplateBank): Similarities {
  const out: Similarities = new Map();
  for (const [id, vector] of bank) out.set(id, dot(query, vector));
  return out;
}

/** Screenshot vectors against every template: each template's similarity averaged over the shots. */
export function shotSimilarities(shots: Float32Array[], bank: TemplateBank): Similarities {
  const out: Similarities = new Map();
  if (shots.length === 0) return out;
  for (const [id, vector] of bank) {
    let sum = 0;
    for (const shot of shots) sum += dot(shot, vector);
    out.set(id, sum / shots.length);
  }
  return out;
}

/**
 * Turns similarities into 0 to 1 for this request: how far each template is
 * above the average of the candidates, in cosine, from `floor` (nothing) to
 * `floor + margin` (everything). A request where every template is about as
 * close as every other, a vague query or a screenshot of nothing in
 * particular, comes out near zero for all of them, instead of the strongest of
 * a weak field being treated as a match. Values that are not numbers count as
 * missing, never as a match.
 */
export function standout(similarities: Similarities, candidates: string[], weights: Pick<FusionWeights, 'margin' | 'floor'>): Map<string, number> {
  const values: number[] = [];
  for (const id of candidates) {
    const s = similarities.get(id);
    if (s !== undefined && Number.isFinite(s)) values.push(s);
  }
  const out = new Map<string, number>();
  if (values.length === 0) return out;
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  for (const id of candidates) {
    const s = similarities.get(id);
    if (s === undefined || !Number.isFinite(s)) continue;
    out.set(id, Math.max(0, Math.min(1, (s - mean - weights.floor) / weights.margin)));
  }
  return out;
}

export interface SemanticSignals {
  query?: Similarities | null;
  shots?: Similarities | null;
}

/** A ranked template with the points matching added to it. */
export interface FusedScore extends TemplateScore {
  /** rankTemplates' score, before matching. */
  baseScore: number;
  /** Points matching added. */
  semantic: number;
}

/**
 * Reorders rankTemplates' result with the similarities added as a bounded
 * bonus. The same templates come back, each with its own fits, room and
 * reasons; a template the baseline left out stays out, whatever its
 * similarity, and with no signals the order is exactly the baseline's.
 *
 * No bonus goes where the baseline already said no: a frame for another kind
 * of device (a watch design for phone screenshots), a Play feature graphic
 * nobody asked for, and a design with fewer frames than there are
 * screenshots keep their demotion. Matching reorders the designs that suit
 * the upload and never promotes one that does not: without the last of
 * those, two designs that drop a screenshot reached the top three on the
 * evaluation cases.
 *
 * A design the search names (namedTemplates) never ends lower than the plain
 * score put it. Without that, searching each of the catalog's 129 names in
 * full, the named design lost ground in 28 and first place in 2 ("Inkpress
 * Writer" fell to ninth), and the search "Postbox" moved Postbox Mail from
 * first to eleventh.
 */
export function fuseSemantic(ranked: TemplateScore[], signals: SemanticSignals, profile: IntakeProfile, weights: FusionWeights = MATCHING.fusion): FusedScore[] {
  const ids = ranked.map((scored) => scored.entry.id);
  const fromQuery = signals.query && profile.query ? standout(signals.query, ids, weights) : null;
  const fromShots = signals.shots ? standout(signals.shots, ids, weights) : null;
  const banner = asksForFeatureGraphic(profile.query);
  const uploaded = profile.uploaded ?? true;
  const fused = ranked.map((scored): FusedScore => {
    const entry = scored.entry;
    const wrongProduct =
      !entry.deviceTypes.includes(profile.device) && entry.deviceCategory !== profile.category && entry.deviceCategory !== 'mixed';
    const unaskedBanner = entry.category === 'play-feature-graphic' && !banner;
    const dropsShots = uploaded && scored.fits < profile.count;
    let semantic = 0;
    if (!wrongProduct && !unaskedBanner && !dropsShots) {
      semantic += (fromQuery?.get(entry.id) ?? 0) * weights.query;
      semantic += (fromShots?.get(entry.id) ?? 0) * weights.shots;
    }
    return { ...scored, baseScore: scored.score, score: scored.score + semantic, semantic };
  });
  // rankTemplates' own tie-breaks: the shorter template, then the id.
  const order = fused.sort(
    (a, b) =>
      b.score - a.score ||
      a.entry.slots.length - b.entry.slots.length ||
      (a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0)
  );
  // A named design that fell below its plain place goes back to that place,
  // and no higher: moving it to the front instead put a Mac design first for
  // iPhone screenshots, which the plain score had ranked below the top five.
  // Going in the plain order keeps the places already restored.
  const names = namedTemplates(profile.query, ranked.map((scored) => scored.entry));
  ranked.forEach((named, own) => {
    if (!names.has(named.entry.id)) return;
    const at = order.findIndex((scored) => scored.entry.id === named.entry.id);
    if (at > own) order.splice(own, 0, ...order.splice(at, 1));
  });
  return order;
}
