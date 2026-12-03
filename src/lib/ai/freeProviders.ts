/**
 * Keyless "free mode" providers for the desktop app.
 *
 * Inspired by gpt4free's provider registry, with one deliberate difference: we
 * only ship endpoints that are free on purpose, so they do not break when a
 * vendor patches their site. Three flavors, all speaking the OpenAI
 * chat-completions dialect so a single transport drives every one of them:
 *
 *  - Pollinations: a free public cloud endpoint, no account, no key.
 *  - Ollama / LM Studio: local runtimes on this machine. The model runs on the
 *    user's own hardware, so it is free, private, and works offline.
 *
 * Every request goes straight from the user's machine to the provider. There
 * is no relay server anywhere. In the Tauri shell we route fetch through the
 * tauri-plugin-http bridge, which is not subject to CORS, so localhost
 * runtimes and any future keyless endpoint work without proxies. In a plain
 * browser this module still loads (window.fetch fallback) but the UI only
 * offers free mode on desktop.
 */

import { readWithLegacyFallback } from '@/lib/legacyStorage';
import { combineSignal, resolveBridgeFetch } from './httpBridge';

export type FreeProviderId = 'pollinations' | 'ollama' | 'lmstudio';

export interface FreeProviderInfo {
  id: FreeProviderId;
  label: string;
  kind: 'cloud' | 'local';
  /** OpenAI-compatible chat completions endpoint. */
  chatUrl: string;
  /** Endpoint that lists available models. */
  modelsUrl: string;
  description: string;
  setupUrl?: string;
  setupUrlLabel?: string;
  /** Fields that ask this provider's model to think less, for a request that asks for low effort. */
  lowEffort?: Record<string, unknown>;
}

export const FREE_PROVIDERS: Record<FreeProviderId, FreeProviderInfo> = {
  pollinations: {
    id: 'pollinations',
    label: 'Pollinations (free cloud)',
    kind: 'cloud',
    chatUrl: 'https://text.pollinations.ai/openai',
    modelsUrl: 'https://text.pollinations.ai/models',
    description:
      'A free public AI service. No account and no key; requests go straight from this machine to text.pollinations.ai.',
    // The keyless model is a reasoning model (GPT-OSS 20B). On a long job,
    // such as proofreading or translating a whole store listing, it spent its
    // output allowance thinking and Pollinations answered 400
    // output_token_limit_exceeded (seen November 2026); at low effort it
    // answered. Not for everything: a report summary written at low effort
    // made up figures that the default effort got right.
    lowEffort: { reasoning_effort: 'low' },
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama (local)',
    kind: 'local',
    chatUrl: 'http://127.0.0.1:11434/v1/chat/completions',
    modelsUrl: 'http://127.0.0.1:11434/v1/models',
    description:
      'Runs models on this machine. Free, private, works offline. For screenshots pull a vision model, for example "ollama pull llama3.2-vision".',
    setupUrl: 'https://ollama.com/download',
    setupUrlLabel: 'ollama.com',
  },
  lmstudio: {
    id: 'lmstudio',
    label: 'LM Studio (local)',
    kind: 'local',
    chatUrl: 'http://127.0.0.1:1234/v1/chat/completions',
    modelsUrl: 'http://127.0.0.1:1234/v1/models',
    description:
      'Runs models on this machine through LM Studio. Start its local server (Developer tab) and load a model first.',
    setupUrl: 'https://lmstudio.ai',
    setupUrlLabel: 'lmstudio.ai',
  },
};

export const FREE_PROVIDER_IDS = Object.keys(FREE_PROVIDERS) as FreeProviderId[];

export interface FreeModel {
  id: string;
  label: string;
  /**
   * Whether it sees images: what the provider's list says where it says
   * (`visionSaid`), else a guess from the model's name (looksLikeVisionModel),
   * which is true or undefined, never false.
   */
  vision?: boolean;
  /** `vision` is the provider's own yes or no, not a guess from the name. */
  visionSaid?: boolean;
}

/** If the Pollinations model list cannot be read, this one is known to exist. */
const POLLINATIONS_FALLBACK_MODELS: FreeModel[] = [
  { id: 'openai-fast', label: 'openai-fast (GPT-OSS 20B)', vision: false },
];

export type FreeProviderErrorCode = 'not-running' | 'network' | 'http' | 'empty' | 'cancelled';

export class FreeProviderError extends Error {
  readonly code: FreeProviderErrorCode;
  /** Set when the service said how long to wait before asking again. */
  readonly retryAfterMs?: number;
  constructor(code: FreeProviderErrorCode, message: string, retryAfterMs?: number) {
    super(message);
    this.name = 'FreeProviderError';
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

// --- transport --------------------------------------------------------------

function notRunningMessage(info: FreeProviderInfo): string {
  return info.kind === 'local'
    ? `${info.label.replace(/ \(local\)$/, '')} is not running on this machine. Start it, load a model, then press Refresh.`
    : `${info.label} could not be reached. Check your internet connection and try again.`;
}

// --- model discovery --------------------------------------------------------

/** Local model names that are known to accept images. Heuristic on purpose. */
const VISION_NAME_HINT =
  /llava|vision|vl\b|qwen2\.5vl|qwen3-vl|gemma3|moondream|pixtral|minicpm|internvl|glm-4\.?[0-9]*v|step-1v|gpt-4o|gpt-4\.1|gpt-5|claude|gemini|grok-[2-9]/i;

/**
 * ...except when the same family name is worn by a model that does something
 * else entirely. A full endpoint listing is full of these (gpt-4o-transcribe,
 * gpt-4o-mini-tts), and badging one "sees images" would send it screenshots it
 * cannot read.
 */
const NOT_A_CHAT_MODEL =
  /transcribe|\btts\b|audio|realtime|whisper|embed|moderation|rerank|\bdall-e|\bimage-|search-preview|guard/i;

/**
 * Does this model id look like it can read an image? Shared with the
 * OpenAI-compatible endpoints in providers.ts, whose /models listing is as
 * anonymous as a local runtime's: the name is all either of them gives us.
 */
export function looksLikeVisionModel(modelId: string): boolean {
  return VISION_NAME_HINT.test(modelId) && !NOT_A_CHAT_MODEL.test(modelId);
}

function toFreeModel(raw: unknown): FreeModel | null {
  if (typeof raw === 'string') {
    return { id: raw, label: raw, vision: looksLikeVisionModel(raw) || undefined };
  }
  if (typeof raw === 'object' && raw !== null) {
    const record = raw as { name?: unknown; id?: unknown; vision?: unknown; description?: unknown };
    const id = typeof record.name === 'string' ? record.name : typeof record.id === 'string' ? record.id : null;
    if (!id) return null;
    const said = typeof record.vision === 'boolean';
    const vision = said ? (record.vision as boolean) : looksLikeVisionModel(id) || undefined;
    const label =
      typeof record.description === 'string' && record.description && record.description !== id
        ? `${id} (${record.description})`
        : id;
    return said ? { id, label, vision, visionSaid: true } : { id, label, vision };
  }
  return null;
}

function sortVisionFirst(models: FreeModel[]): FreeModel[] {
  return [...models].sort((a, b) => Number(b.vision === true) - Number(a.vision === true));
}

export interface FreeProviderStatus {
  running: boolean;
  models: FreeModel[];
  /** The models are the ones the provider listed just now, not the app's own list for when it couldn't be read. */
  listed?: boolean;
}

/**
 * Probe a provider and list its models. Local runtimes answer in a few
 * milliseconds when they are up, so a short timeout keeps the UI snappy.
 */
export async function detectFreeProvider(
  provider: FreeProviderId,
  signal?: AbortSignal
): Promise<FreeProviderStatus> {
  const info = FREE_PROVIDERS[provider];
  const doFetch = await resolveBridgeFetch();
  const { signal: combined, dispose } = combineSignal(signal, info.kind === 'local' ? 2_500 : 8_000);

  let payload: unknown;
  try {
    const response = await doFetch(info.modelsUrl, { method: 'GET', signal: combined });
    // The host answered, so chat probably works even if the model listing is
    // broken or has changed shape; degrade to the known-good list rather than
    // reporting a working cloud provider as down.
    payload = await response.json().catch(() => null);
    if (!response.ok || payload === null) {
      return provider === 'pollinations'
        ? { running: true, models: POLLINATIONS_FALLBACK_MODELS }
        : { running: false, models: [] };
    }
  } catch {
    // Nothing answered: offline for the cloud provider, not running for the
    // local runtimes.
    return { running: false, models: [] };
  } finally {
    dispose();
  }

  // OpenAI shape {data: [...]} or a bare array (Pollinations).
  let list = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as { data?: unknown })?.data)
      ? ((payload as { data: unknown[] }).data)
      : [];
  // Pollinations tags models with a tier; anything above "anonymous" needs a
  // registered token, which keyless mode does not have. The endpoint already
  // filters to the caller's tier today, but do not trust that to hold.
  list = list.filter((raw) => {
    const tier = (raw as { tier?: unknown })?.tier;
    return typeof tier !== 'string' || tier === 'anonymous';
  });
  const models = sortVisionFirst(list.map(toFreeModel).filter((m): m is FreeModel => m !== null));
  if (models.length === 0 && provider === 'pollinations') {
    return { running: true, models: POLLINATIONS_FALLBACK_MODELS };
  }
  return { running: models.length > 0, models, listed: models.length > 0 };
}

const visionOf = new Map<string, boolean | undefined>();

/**
 * Whether a free provider's model can look at pictures, from the provider's
 * own list of models: true or false where the list says, a guess from the
 * model's name where it only names the model (a local runtime's list), else
 * undefined. Kept for as long as the app is open only when the provider's
 * own list named the model and said yes or no itself. Otherwise (the list
 * couldn't be read, left the model out, or didn't say) the answer is the
 * app's own list for that case, the name's guess, or undefined, and the
 * provider is asked again next time.
 */
export async function freeModelVision(provider: FreeProviderId, model: string, signal?: AbortSignal): Promise<boolean | undefined> {
  const key = `${provider}\n${model}`;
  if (visionOf.has(key)) return visionOf.get(key);
  const status = await detectFreeProvider(provider, signal).catch(() => null);
  if (!status?.running) return undefined;
  const entry = status.models.find((found) => found.id === model);
  if (status.listed && entry?.visionSaid) visionOf.set(key, entry.vision);
  return entry?.vision;
}

/** HTTP statuses a service gives a message it won't take as sent, such as one with pictures its model can't read. */
const TURNED_DOWN = new Set([400, 413, 415, 422]);

// --- chat -------------------------------------------------------------------

export interface FreeGenerateArgs {
  provider: FreeProviderId;
  model: string;
  prompt: string;
  /** data: URLs, attached as OpenAI image_url parts. */
  images: string[];
  signal?: AbortSignal;
  timeoutMs?: number;
  /** 'low' for a long answer that needs little working out (see FreeProviderInfo.lowEffort). */
  effort?: 'low';
}

/** Send one prompt (plus screenshots) and resolve with the raw reply text. */
export async function runFreeProvider(args: FreeGenerateArgs): Promise<string> {
  const info = FREE_PROVIDERS[args.provider];
  const doFetch = await resolveBridgeFetch();
  const { signal, dispose } = combineSignal(args.signal, args.timeoutMs ?? 5 * 60_000);

  const content =
    args.images.length === 0
      ? args.prompt
      : [
          { type: 'text', text: args.prompt },
          ...args.images.map((dataUrl) => ({ type: 'image_url', image_url: { url: dataUrl } })),
        ];

  let response: Response;
  try {
    response = await doFetch(info.chatUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        model: args.model,
        messages: [{ role: 'user', content }],
        stream: false,
        ...(args.effort === 'low' ? info.lowEffort : undefined),
      }),
    });
  } catch (error) {
    dispose();
    if (args.signal?.aborted) throw new FreeProviderError('cancelled', 'Cancelled.');
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      throw new FreeProviderError(
        'network',
        'The model did not answer in time. Local models can be slow on the first request while they load; try again.'
      );
    }
    throw new FreeProviderError('not-running', notRunningMessage(info));
  }

  try {
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      // Pollinations answers a keyless caller once every 45 seconds, and says
      // so with a 402 FREE_LIMIT and "Retry after 36s" (seen November 2026).
      const limited = response.status === 429 || (response.status === 402 && /FREE_LIMIT|free limit/i.test(detail));
      if (limited) {
        const seconds = Number(/retry after (\d+)\s*s/i.exec(detail)?.[1] ?? response.headers.get('retry-after') ?? NaN);
        const known = Number.isFinite(seconds) && seconds > 0;
        throw new FreeProviderError(
          'http',
          `The free service is rate limiting right now. ${known ? `Try again in ${seconds} seconds` : 'Wait a moment and try again'}, or switch provider.`,
          known ? seconds * 1000 : undefined
        );
      }
      const said = readableError(detail);
      // Pictures are the likely cause, and the one the user can act on.
      if (args.images.length > 0 && TURNED_DOWN.has(response.status)) {
        throw new FreeProviderError(
          'http',
          `${info.label} turned down the message with its pictures (error ${response.status})${said ? `: ${said.replace(/[.\s]+$/, '')}` : ''}. Try again without the pictures, or pick a model that can look at pictures.`
        );
      }
      throw new FreeProviderError('http', `${info.label} returned an error (${response.status}). ${said}`.trim());
    }

    const reply = extractReplyText(await response.json().catch(() => null));
    if (!reply) {
      throw new FreeProviderError(
        'empty',
        'The model sent back an empty reply. Try again, or switch to a stronger model.'
      );
    }
    return reply;
  } finally {
    dispose();
  }
}

/**
 * The message out of an OpenAI style error body ({"error":{"message":...}}),
 * which is what a person can read. Anything else is shown as it came.
 */
function readableError(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } | string; message?: unknown };
    const message = typeof parsed.error === 'string' ? parsed.error : parsed.error?.message ?? parsed.message;
    if (typeof message === 'string' && message.trim()) return message.trim().slice(0, 300);
  } catch {
    // Not JSON.
  }
  return body.slice(0, 300);
}

/** choices[0].message.content, tolerating servers that return content parts. */
function extractReplyText(payload: unknown): string {
  const message = (payload as { choices?: Array<{ message?: { content?: unknown } }> })
    ?.choices?.[0]?.message;
  const content = message?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof (part as { text?: unknown })?.text === 'string' ? (part as { text: string }).text : ''))
      .join('')
      .trim();
  }
  return '';
}

// --- settings persistence ---------------------------------------------------

const STORAGE_KEY = 'open-screenshot-generator.free-ai-settings';

export interface FreeAiSettings {
  provider: FreeProviderId;
  models: Partial<Record<FreeProviderId, string>>;
}

export const EMPTY_FREE_SETTINGS: FreeAiSettings = { provider: 'pollinations', models: {} };

export function loadFreeAiSettings(): FreeAiSettings {
  if (typeof window === 'undefined') return EMPTY_FREE_SETTINGS;
  try {
    const raw = readWithLegacyFallback(STORAGE_KEY);
    if (!raw) return EMPTY_FREE_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<FreeAiSettings>;
    return {
      provider:
        parsed.provider && parsed.provider in FREE_PROVIDERS
          ? parsed.provider
          : EMPTY_FREE_SETTINGS.provider,
      models: parsed.models ?? {},
    };
  } catch {
    return EMPTY_FREE_SETTINGS;
  }
}

export function saveFreeAiSettings(settings: FreeAiSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Private mode or a full quota. The choice just will not persist.
  }
}
