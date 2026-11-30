// Write with AI in the post form: the prompts, and reading the answer back.
// Pure, so the shapes are tested without an AI. The prompt goes to whichever
// AI the person set up (runSocialPrompt in growth/ai.ts).

import { countText } from './counting';
import { NETWORKS } from './networks';
import type { NetworkId } from './types';

export interface WritingBrief {
  /** What the post is about, in the person's words. */
  about: string;
  appName: string;
  /** Words from the open project's artboards: headlines and claims to draw on. */
  projectWords: string[];
  networks: NetworkId[];
  /** The caption so far, to improve rather than replace when it has words. */
  caption: string;
}

const RULES = [
  'Write the way a person talks to a friend: short sentences, everyday words.',
  // A real model (Haiku 4.5, 2026-11-29) read "casual" as all lowercase, the app's name too.
  "Use normal capital letters, and write the app's name exactly as given.",
  'No hype words (revolutionary, game-changer, seamless, unleash, elevate, supercharge) and no em dashes or en dashes.',
  'Say one concrete thing the app does for the reader. Keep facts to what you were told; never invent numbers, prices, awards or quotes.',
  'Keep a link or @mention that was given, as it was given.',
  'At most 3 hashtags, at the end, only if they help people find the post.',
].join('\n');

function context(brief: WritingBrief): string {
  const lines = [`App: ${brief.appName || 'the app'}`];
  if (brief.about.trim()) lines.push(`The post is about: ${brief.about.trim()}`);
  if (brief.projectWords.length > 0) lines.push(`Words on the app's screenshots: ${brief.projectWords.slice(0, 20).join(' | ')}`);
  if (brief.caption.trim()) lines.push(`The caption so far:\n${brief.caption.trim()}`);
  return lines.join('\n');
}

/** The tightest limit among the networks, so one caption fits them all. */
export function sharedLimit(networks: NetworkId[]): number {
  return networks.length === 0 ? 280 : Math.min(...networks.map((network) => NETWORKS[network].textLimit));
}

export function captionPrompt(brief: WritingBrief): { system: string; user: string } {
  const limit = sharedLimit(brief.networks);
  return {
    system: `You write social media posts for people who make apps.\n${RULES}\nAnswer with the caption only: no title, no quotes, no notes before or after it.`,
    user: `${context(brief)}\n\n${brief.caption.trim() ? 'Make the caption better' : 'Write a caption'} for ${brief.networks.length > 0 ? brief.networks.map((network) => NETWORKS[network].name).join(', ') : 'social media'}. Keep it under ${limit} characters.`,
  };
}

export function networkPrompt(brief: WritingBrief): { system: string; user: string } {
  const lines = brief.networks.map((network) => {
    const rules = NETWORKS[network];
    const fold = rules.foldAt ? `, the first ${rules.foldAt} show before "more"` : '';
    return `- ${network}: under ${rules.textLimit} characters${fold}`;
  });
  return {
    system: `You write social media posts for people who make apps, fitting one message to each network's style and length.\n${RULES}\nAnswer with JSON only: {"captions": {"<network id>": "<caption>"}} with one caption for each network asked for.`,
    user: `${context(brief)}\n\nWrite a caption for each of these networks:\n${lines.join('\n')}\nX and Bluesky are short and direct. LinkedIn can tell a little story. Instagram and TikTok lead with a hook. Threads is casual.`,
  };
}

/** The caption alone, without the fences, quotes or labels an AI sometimes wraps it in. */
export function cleanCaption(text: string): string {
  let out = text.trim();
  out = out.replace(/^```[a-z]*\n?/i, '').replace(/\n?```$/, '').trim();
  out = out.replace(/^(caption|post)\s*:\s*/i, '').trim();
  if (/^["\u{201C}][\s\S]*["\u{201D}]$/u.test(out)) out = out.slice(1, -1).trim();
  return out.replace(/\s*[\u{2014}\u{2013}]\s*/gu, ', ');
}

/** The captions per network from an answer that should be JSON, or null when it isn't. Too long ones are kept: the counters show it. */
export function readNetworkCaptions(text: string, networks: NetworkId[]): Partial<Record<NetworkId, string>> | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const captions = (parsed as { captions?: Record<string, unknown> })?.captions;
  if (!captions || typeof captions !== 'object') return null;
  const out: Partial<Record<NetworkId, string>> = {};
  for (const network of networks) {
    const value = captions[network];
    if (typeof value === 'string' && value.trim()) out[network] = cleanCaption(value);
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** Which of the written captions are too long for their network, for a note under the result. */
export function overLimit(captions: Partial<Record<NetworkId, string>>): NetworkId[] {
  return (Object.entries(captions) as Array<[NetworkId, string]>).filter(([network, caption]) => countText(caption, NETWORKS[network].count) > NETWORKS[network].textLimit).map(([network]) => network);
}

/** The words on a project's artboards: each text layer's content, once, longest first. */
export function projectWords(artboards: Array<{ elements?: Array<{ type?: string; content?: unknown }> }>): string[] {
  const seen = new Set<string>();
  for (const board of artboards) {
    for (const element of board.elements ?? []) {
      if (element.type !== 'text' || typeof element.content !== 'string') continue;
      const words = element.content.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (words.length >= 3 && words.length <= 140) seen.add(words);
    }
  }
  return Array.from(seen).sort((a, b) => b.length - a.length).slice(0, 20);
}
