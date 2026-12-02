// What each network takes: its limits, how it counts characters, the kinds of
// post it accepts, follow-ups and plugs, and how an account connects. Every
// check in the post form and every connector reads these numbers, so a limit
// changes here and nowhere else.
//
// The numbers come from the networks' own API references and plan.video's
// limits pages (checked by plan.video on 2026-10-16). Where an API allows more
// than the app on the phone (Instagram Reels, TikTok captions), the lower
// number wins, so a post never fails for being too long.

import type { NetworkId, NetworkSettingsMap } from './types';

/** How a network counts a caption's length. */
export type CountMethod =
  /** JavaScript string length (TikTok counts "UTF-16 runes"). */
  | 'utf16'
  /** One per Unicode character. */
  | 'codepoints'
  /** One per character as a person sees it (Bluesky). */
  | 'graphemes'
  /** X's weighting: a link is 23, an emoji or a CJK character 2. */
  | 'x'
  /** Threads: an emoji counts its size in bytes. */
  | 'threads'
  /** Bytes (YouTube descriptions). */
  | 'utf8';

/** How an account is connected. */
export type ConnectMethod =
  /** A handle and an app password (Bluesky). */
  | 'password'
  /** An access token copied from the network's developer site. */
  | 'token'
  /** The four keys of the person's own X app, for their own account. */
  | 'keys'
  /** Sign in through the browser with the person's own app (desktop). */
  | 'oauth'
  /**
   * Sign in on the network's own website, in a window of the app (desktop).
   * Posts go out through that window: no developer app, no API plan.
   */
  | 'browser';

export interface VideoLimits {
  minMs: number;
  maxMs: number;
  maxBytes: number;
}

export interface NetworkRules {
  id: NetworkId;
  name: string;
  /** The brand colour, for chips, the calendar and previews. */
  color: string;
  /** What reads on top of `color`. */
  ink: string;
  count: CountMethod;
  /** The caption's limit, counted the network's way. */
  textLimit: number;
  /** Where the network folds a long caption behind "more". */
  foldAt?: number;
  takes: {
    /** A post with words and nothing else. */
    text: boolean;
    images: boolean;
    video: boolean;
    story: boolean;
    /** Pictures and a video in one post. */
    mixed: boolean;
  };
  maxImages: number;
  video: VideoLimits | null;
  /** Video limits for a story, when they differ. */
  storyVideo?: VideoLimits;
  /** Bytes per picture after the app has compressed it. */
  imageMaxBytes: number;
  /** The picture types the network takes; anything else is turned into a JPEG first. */
  imageTypes: string[];
  /** Width over height a feed picture must keep to. */
  imageAspect?: [number, number];
  hashtags?: { max: number; shown?: number };
  mentions?: number;
  links?: number;
  followUps: { as: 'reply' | 'comment'; limit: number; media: boolean } | null;
  plugs: boolean;
  /** Its API refuses calls from a web page, so posting needs the desktop app. */
  desktopOnly: boolean;
  /** Pictures (or videos) have to be at a public web address, not uploaded. */
  mediaFromUrl?: { images: boolean; video: boolean };
  connect: ConnectMethod[];
  /** Where people make the app or token the connect form asks for. */
  developerUrl: string;
}

const MINUTE = 60_000;
const MB = 1024 * 1024;

export const NETWORKS: Record<NetworkId, NetworkRules> = {
  tiktok: {
    id: 'tiktok',
    name: 'TikTok',
    color: '#000000',
    ink: '#ffffff',
    count: 'utf16',
    textLimit: 2200,
    // Videos only from here: TikTok pulls photo posts from a web address on a domain verified in the
    // person's TikTok developer app, and the app's Picture links are Facebook's addresses, which can't be.
    takes: { text: false, images: false, video: true, story: false, mixed: false },
    maxImages: 35,
    video: { minMs: 3_000, maxMs: 10 * MINUTE, maxBytes: 4 * 1024 * MB },
    imageMaxBytes: 20 * MB,
    imageTypes: ['image/jpeg', 'image/webp'],
    followUps: null,
    plugs: false,
    desktopOnly: true,
    // Through the API, TikTok's user tokens last hours, so only the browser sign-in (with its refresh token) is offered.
    connect: ['browser', 'oauth'],
    developerUrl: 'https://developers.tiktok.com/apps',
  },
  instagram: {
    id: 'instagram',
    name: 'Instagram',
    color: '#E4405F',
    ink: '#ffffff',
    count: 'codepoints',
    textLimit: 2200,
    foldAt: 125,
    takes: { text: false, images: true, video: true, story: true, mixed: true },
    maxImages: 10,
    video: { minMs: 3_000, maxMs: 3 * MINUTE, maxBytes: 300 * MB },
    storyVideo: { minMs: 3_000, maxMs: 60_000, maxBytes: 100 * MB },
    imageMaxBytes: 8 * MB,
    imageTypes: ['image/jpeg'],
    imageAspect: [0.8, 1.91],
    hashtags: { max: 30, shown: 5 },
    mentions: 20,
    followUps: null,
    plugs: false,
    desktopOnly: true,
    mediaFromUrl: { images: true, video: false },
    connect: ['browser', 'token'],
    developerUrl: 'https://developers.facebook.com/apps',
  },
  youtube: {
    id: 'youtube',
    name: 'YouTube',
    color: '#FF0000',
    ink: '#ffffff',
    count: 'utf8',
    textLimit: 5000,
    takes: { text: false, images: false, video: true, story: false, mixed: false },
    maxImages: 0,
    video: { minMs: 1_000, maxMs: 12 * 60 * MINUTE, maxBytes: 256 * 1024 * MB },
    imageMaxBytes: 0,
    imageTypes: [],
    hashtags: { max: 60 },
    followUps: null,
    plugs: false,
    desktopOnly: true,
    connect: ['browser', 'oauth'],
    developerUrl: 'https://console.cloud.google.com/apis/credentials',
  },
  x: {
    id: 'x',
    name: 'X',
    color: '#000000',
    ink: '#ffffff',
    count: 'x',
    textLimit: 280,
    takes: { text: true, images: true, video: true, story: false, mixed: false },
    maxImages: 4,
    video: { minMs: 500, maxMs: 140_000, maxBytes: 512 * MB },
    imageMaxBytes: 5 * MB,
    imageTypes: ['image/jpeg', 'image/png', 'image/webp'],
    followUps: { as: 'reply', limit: 280, media: true },
    plugs: true,
    desktopOnly: true,
    connect: ['browser', 'keys', 'oauth'],
    developerUrl: 'https://developer.x.com/en/portal/dashboard',
  },
  facebook: {
    id: 'facebook',
    name: 'Facebook',
    color: '#0866FF',
    ink: '#ffffff',
    count: 'codepoints',
    textLimit: 63206,
    foldAt: 480,
    takes: { text: true, images: true, video: true, story: true, mixed: false },
    maxImages: 10,
    video: { minMs: 1_000, maxMs: 240 * MINUTE, maxBytes: 4 * 1024 * MB },
    storyVideo: { minMs: 3_000, maxMs: 60_000, maxBytes: 4 * 1024 * MB },
    imageMaxBytes: 10 * MB,
    imageTypes: ['image/jpeg', 'image/png'],
    followUps: null,
    plugs: false,
    desktopOnly: true,
    connect: ['browser', 'token'],
    developerUrl: 'https://developers.facebook.com/tools/explorer/',
  },
  linkedin: {
    id: 'linkedin',
    name: 'LinkedIn',
    color: '#0A66C2',
    ink: '#ffffff',
    count: 'codepoints',
    textLimit: 3000,
    foldAt: 210,
    takes: { text: true, images: true, video: true, story: false, mixed: false },
    maxImages: 20,
    video: { minMs: 3_000, maxMs: 15 * MINUTE, maxBytes: 500 * MB },
    imageMaxBytes: 10 * MB,
    imageTypes: ['image/jpeg', 'image/png'],
    followUps: { as: 'comment', limit: 1250, media: false },
    plugs: false,
    desktopOnly: true,
    connect: ['browser', 'token', 'oauth'],
    developerUrl: 'https://www.linkedin.com/developers/apps',
  },
  threads: {
    id: 'threads',
    name: 'Threads',
    color: '#000000',
    ink: '#ffffff',
    count: 'threads',
    textLimit: 500,
    takes: { text: true, images: true, video: true, story: false, mixed: true },
    maxImages: 20,
    video: { minMs: 1_000, maxMs: 5 * MINUTE, maxBytes: 1024 * MB },
    imageMaxBytes: 8 * MB,
    imageTypes: ['image/jpeg', 'image/png'],
    links: 5,
    followUps: null,
    plugs: false,
    desktopOnly: true,
    mediaFromUrl: { images: true, video: true },
    connect: ['browser', 'token'],
    developerUrl: 'https://developers.facebook.com/apps',
  },
  bluesky: {
    id: 'bluesky',
    name: 'Bluesky',
    color: '#1185FE',
    ink: '#ffffff',
    count: 'graphemes',
    textLimit: 300,
    takes: { text: true, images: true, video: true, story: false, mixed: false },
    maxImages: 4,
    video: { minMs: 1_000, maxMs: 3 * MINUTE, maxBytes: 100 * MB },
    // Bluesky refuses a picture over 1,000,000 bytes; the app shrinks bigger ones.
    imageMaxBytes: 1_000_000,
    imageTypes: ['image/jpeg', 'image/png', 'image/webp'],
    followUps: { as: 'reply', limit: 300, media: true },
    plugs: true,
    desktopOnly: false,
    connect: ['password'],
    developerUrl: 'https://bsky.app/settings/app-passwords',
  },
  pinterest: {
    id: 'pinterest',
    name: 'Pinterest',
    color: '#E60023',
    ink: '#ffffff',
    count: 'codepoints',
    textLimit: 800,
    takes: { text: false, images: true, video: true, story: false, mixed: false },
    maxImages: 5,
    video: { minMs: 4_000, maxMs: 15 * MINUTE, maxBytes: 2 * 1024 * MB },
    imageMaxBytes: 20 * MB,
    imageTypes: ['image/jpeg', 'image/png'],
    followUps: null,
    plugs: false,
    desktopOnly: true,
    connect: ['browser', 'token', 'oauth'],
    developerUrl: 'https://developers.pinterest.com/apps/',
  },
};

/** A network's name as an owner: "X's", "Threads'". */
export function possessive(name: string): string {
  return /s$/i.test(name) ? `${name}'` : `${name}'s`;
}

/** The order networks are listed in, the way people tend to think of them. */
export const NETWORK_ORDER: NetworkId[] = ['instagram', 'tiktok', 'youtube', 'x', 'linkedin', 'facebook', 'threads', 'bluesky', 'pinterest'];

/** Limits that aren't the caption's own. */
export const LIMITS = {
  /** X Premium posts. */
  xPremiumText: 25_000,
  tiktokPhotoTitle: 90,
  youtubeTitle: 100,
  /** Every tag together, YouTube's way. */
  youtubeTags: 500,
  pinterestTitle: 100,
  /** Pinterest's app is often quoted at 500 for descriptions. */
  pinterestAdvised: 500,
  altText: 500,
  threadsTopic: 50,
  instagramCollaborators: 3,
  followUps: 10,
  followUpMaxDelay: 24 * 60,
  /** Auto-schedule's times a week. */
  weeklySlots: 70,
  bulkFiles: 50,
  /** The media library's own limits. */
  libraryImageBytes: 8 * MB,
  libraryVideoBytes: 500 * MB,
} as const;

/** The settings a network starts with. TikTok's privacy is left empty on purpose: TikTok asks apps to make people pick. */
export function defaultSettings<N extends NetworkId>(network: N): NetworkSettingsMap[N] {
  const defaults: { [K in NetworkId]: NetworkSettingsMap[K] } = {
    tiktok: { privacy: '', allowComments: true, allowDuet: true, allowStitch: true, yourBrand: false, brandedContent: false, destination: 'profile', title: '' },
    instagram: { shareToFeed: true, collaborators: [] },
    youtube: { title: '', privacy: 'public', madeForKids: false, tags: [] },
    x: { replySettings: 'everyone', communityUrl: '' },
    facebook: {},
    linkedin: { visibility: 'PUBLIC' },
    threads: { topic: '', replyControl: 'everyone' },
    bluesky: { languages: [] },
    pinterest: { boardId: '', boardName: '', title: '', link: '' },
  };
  return defaults[network];
}

export function settingsFor<N extends NetworkId>(network: N, stored: Partial<NetworkSettingsMap[N]> | undefined): NetworkSettingsMap[N] {
  return { ...defaultSettings(network), ...(stored ?? {}) } as NetworkSettingsMap[N];
}

/** Words for a length of time, as the forms show limits: "3 min", "2 min 20 s", "12 h". */
export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (hours > 0) return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
  return rest > 0 ? `${minutes} min ${rest} s` : `${minutes} min`;
}

/** Decimal megabytes, the way Finder and Explorer show sizes. */
export function formatBytes(bytes: number): string {
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
}
