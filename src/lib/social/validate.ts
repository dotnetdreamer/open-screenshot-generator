// What stands between a post and each network: the checks the post form
// shows as the person types, the scheduler runs again before a post is
// queued, and the sender trusts. Each issue names its network and the part of
// the form it belongs to, so the form can put it next to the right field.
//
// Levels: an error stops the post going to that network; a warning lets it
// go; "left-out" means the network can't take this kind of post at all, so it
// is skipped and the rest go out.

import { countText, findHashtags, findLinks, findMentions, utf8Length, youtubeTagsLength } from './counting';
import { editedSize } from './mediaPrep';
import { LIMITS, NETWORKS, formatBytes, formatDuration, possessive, settingsFor, type VideoLimits } from './networks';
import type { MediaKind, NetworkId, PostMedia, SocialAccount, SocialPost } from './types';

export type IssueLevel = 'error' | 'warning' | 'info' | 'left-out';
export type IssueField = 'accounts' | 'caption' | 'media' | 'settings' | 'time' | 'follow-ups';

export interface PostIssue {
  level: IssueLevel;
  field: IssueField;
  network?: NetworkId;
  accountId?: string;
  code: string;
  message: string;
}

/**
 * The check that stops a send to one account at send time: an error about its
 * network or the whole post. A time just past is expected then, and a missing
 * sign-in or the browser build each get their own message, so those don't count.
 */
export function sendBlocker(issues: PostIssue[], network: NetworkId): PostIssue | undefined {
  return issues.find((issue) => issue.level === 'error' && (issue.network === network || issue.network === undefined) && issue.code !== 'past' && issue.code !== 'desktop-only' && issue.code !== 'sign-in');
}

/** What the checks need to know about a file, without its bytes. */
export interface MediaInfo {
  id: string;
  name: string;
  kind: MediaKind;
  type: string;
  size: number;
  width: number;
  height: number;
  duration?: number;
}

export interface ValidateContext {
  /** The accounts the post goes to. */
  accounts: SocialAccount[];
  media: ReadonlyMap<string, MediaInfo>;
  now: number;
  desktop: boolean;
  /** Pictures can be put at a public web address for the networks that only fetch them (Instagram, Threads). */
  publicMedia: boolean;
  /** A draft only gets the checks on what's written; queueing a post checks everything. */
  scheduling: boolean;
}

export function captionFor(post: Pick<SocialPost, 'caption' | 'networks'>, network: NetworkId): string {
  const own = post.networks[network]?.caption;
  return own === undefined ? post.caption : own;
}

export function mediaFor(post: Pick<SocialPost, 'media' | 'networks'>, network: NetworkId): PostMedia[] {
  return post.networks[network]?.media ?? post.media;
}

/** The networks of the post's accounts, each once, in the registry's order. */
export function networksOf(accounts: SocialAccount[]): NetworkId[] {
  return Array.from(new Set(accounts.map((account) => account.network)));
}

export function textLimitFor(network: NetworkId, account?: SocialAccount): number {
  if (network === 'x' && account?.premium) return LIMITS.xPremiumText;
  return NETWORKS[network].textLimit;
}

function videoLimitsFor(network: NetworkId, kind: SocialPost['kind']): VideoLimits | null {
  const rules = NETWORKS[network];
  return kind === 'story' ? (rules.storyVideo ?? rules.video) : rules.video;
}

/**
 * Whether a network takes this kind of post at all, and if not, why, in a
 * sentence the form can show beside the network.
 */
export function takesPost(network: NetworkId, kind: SocialPost['kind'], kinds: MediaKind[]): string | null {
  const rules = NETWORKS[network];
  const name = rules.name;
  if (kind === 'story' && !rules.takes.story) return `${name} doesn't take stories, so this post won't go to ${name}`;
  const hasVideo = kinds.includes('video');
  const hasImages = kinds.includes('image');
  if (!hasVideo && !hasImages && !rules.takes.text) {
    if (network === 'youtube') return 'YouTube needs a video';
    return `${name} needs a picture or a video`;
  }
  if (hasImages && !hasVideo && !rules.takes.images) {
    if (network === 'tiktok') return 'TikTok takes videos from here. Its photo posts need pictures on a website verified with TikTok, so this post skips TikTok';
    return `${name} only takes videos`;
  }
  return null;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Every issue of the post, network by network. */
export function validatePost(post: SocialPost, context: ValidateContext): PostIssue[] {
  const issues: PostIssue[] = [];
  const add = (issue: PostIssue) => issues.push(issue);
  const networks = networksOf(context.accounts);

  if (context.scheduling && context.accounts.length === 0) {
    add({ level: 'error', field: 'accounts', code: 'no-accounts', message: 'Pick at least one account' });
  }
  const anyMedia = post.media.length > 0 || Object.values(post.networks).some((part) => (part?.media?.length ?? 0) > 0);
  if (context.scheduling && !post.caption.trim() && !anyMedia && !Object.values(post.networks).some((part) => part?.caption?.trim())) {
    add({ level: 'error', field: 'caption', code: 'empty', message: 'Write a caption or add a picture or a video' });
  }
  if (context.scheduling && post.state === 'scheduled' && post.timing === 'set' && post.at !== null && post.at < context.now - 60_000 && !post.repeat) {
    add({ level: 'error', field: 'time', code: 'past', message: 'Pick a time in the future' });
  }

  for (const account of context.accounts) {
    const name = NETWORKS[account.network].name;
    if (account.status === 'needs-sign-in') {
      add({ level: 'error', field: 'accounts', network: account.network, accountId: account.id, code: 'sign-in', message: `Sign in to @${account.handle} on ${name} again` });
    }
    if (NETWORKS[account.network].desktopOnly && !context.desktop) {
      add({ level: 'error', field: 'accounts', network: account.network, accountId: account.id, code: 'desktop-only', message: `Posting to ${name} works in the desktop app` });
    }
  }

  for (const network of networks) {
    const rules = NETWORKS[network];
    const name = rules.name;
    const media = mediaFor(post, network);
    // Each picture is checked as it goes out to this network: turned and cropped with this network's edit.
    // The form and the sender both pass the files' own sizes, so they always agree.
    const infos = media
      .map((item): MediaInfo | undefined => {
        const info = context.media.get(item.mediaId);
        return info && info.kind === 'image' ? { ...info, ...editedSize(info.width, info.height, item.edit) } : info;
      })
      .filter((info): info is MediaInfo => !!info);
    const kinds = infos.map((info) => info.kind);
    const leftOut = takesPost(network, post.kind, kinds);
    if (leftOut) {
      add({ level: 'left-out', field: post.kind === 'story' ? 'accounts' : 'media', network, code: 'left-out', message: leftOut });
      continue;
    }
    // A network taking words alone still needs some. Its own caption can be empty, or the only picture can be
    // another network's. (A post with nothing at all already has the 'empty' error above.)
    const somethingElsewhere = anyMedia || !!post.caption.trim() || Object.values(post.networks).some((part) => !!part?.caption?.trim());
    if (context.scheduling && somethingElsewhere && post.kind === 'post' && media.length === 0 && !captionFor(post, network).trim()) {
      add({ level: 'error', field: 'caption', network, code: 'empty-network', message: `Write a caption for ${name}, or add a picture or a video` });
    }
    checkCaption(post, network, context, add);
    checkMedia(post, network, infos, context, add);
    checkSettings(post, network, infos, context, add);
    checkFollowUps(post, network, add);
    if (post.repeat && network === 'x') {
      add({ level: 'info', field: 'time', network, code: 'x-repeat', message: "X may turn down a repeat that's the same as an earlier post. Change a few words each time" });
    }
  }
  return issues;
}

function checkCaption(post: SocialPost, network: NetworkId, context: ValidateContext, add: (issue: PostIssue) => void): void {
  const rules = NETWORKS[network];
  const name = rules.name;
  if (post.kind === 'story') {
    if (captionFor(post, network).trim()) add({ level: 'info', field: 'caption', network, code: 'story-caption', message: `${name} stories go out without the caption` });
    return;
  }
  const caption = captionFor(post, network);
  const accounts = context.accounts.filter((account) => account.network === network);
  const limit = Math.min(...(accounts.length > 0 ? accounts.map((account) => textLimitFor(network, account)) : [rules.textLimit]));
  const length = countText(caption, rules.count);
  if (length > limit) {
    const over = length - limit;
    const unit = rules.count === 'utf8' ? (over === 1 ? 'byte' : 'bytes') : over === 1 ? 'character' : 'characters';
    add({ level: 'error', field: 'caption', network, code: 'too-long', message: `The caption is ${over} ${unit} too long for ${name}` });
  }
  const hashtags = findHashtags(caption);
  if (rules.hashtags) {
    if (hashtags.length > rules.hashtags.max) {
      add({
        level: network === 'youtube' ? 'warning' : 'error',
        field: 'caption',
        network,
        code: 'hashtags',
        message: network === 'youtube' ? 'YouTube ignores every hashtag when there are more than 60' : `${name} takes up to ${rules.hashtags.max} hashtags`,
      });
    } else if (rules.hashtags.shown !== undefined && hashtags.length > rules.hashtags.shown) {
      add({ level: 'warning', field: 'caption', network, code: 'hashtags-shown', message: `${name} shows at most ${rules.hashtags.shown} hashtags on a post` });
    }
  }
  if (rules.mentions !== undefined && findMentions(caption).length > rules.mentions) {
    add({ level: 'error', field: 'caption', network, code: 'mentions', message: `${name} takes up to ${rules.mentions} @mentions` });
  }
  if (rules.links !== undefined && findLinks(caption).length > rules.links) {
    add({ level: 'error', field: 'caption', network, code: 'links', message: `${name} takes up to ${rules.links} links` });
  }
  if (network === 'youtube' && /[<>]/.test(caption)) {
    add({ level: 'error', field: 'caption', network, code: 'angle-brackets', message: "YouTube doesn't allow < or > in the description" });
  }
  if (network === 'pinterest' && length > LIMITS.pinterestAdvised && length <= limit) {
    add({ level: 'warning', field: 'caption', network, code: 'pinterest-long', message: 'The Pinterest app may cut descriptions over 500 characters' });
  }
}

function checkMedia(post: SocialPost, network: NetworkId, infos: MediaInfo[], context: ValidateContext, add: (issue: PostIssue) => void): void {
  const rules = NETWORKS[network];
  const name = rules.name;
  const images = infos.filter((info) => info.kind === 'image');
  const videos = infos.filter((info) => info.kind === 'video');
  if (post.kind === 'story') {
    if (infos.length !== 1) add({ level: 'error', field: 'media', network, code: 'story-count', message: 'A story is one picture or one video' });
  } else {
    if (images.length > 0 && videos.length > 0 && !rules.takes.mixed) {
      add({ level: 'error', field: 'media', network, code: 'mixed', message: `${name} takes pictures or a video, not both. Give ${name} its own media` });
    }
    if (videos.length > 1 && !rules.takes.mixed) {
      add({ level: 'error', field: 'media', network, code: 'videos', message: `${name} takes one video per post` });
    }
    if (images.length > rules.maxImages && rules.maxImages > 0) {
      add({ level: 'error', field: 'media', network, code: 'image-count', message: `${name} takes up to ${plural(rules.maxImages, 'picture')}. This post has ${images.length}` });
    }
    if (rules.takes.mixed && infos.length > rules.maxImages) {
      add({ level: 'error', field: 'media', network, code: 'item-count', message: `${name} takes up to ${rules.maxImages} pictures and videos together` });
    }
  }
  const limits = videoLimitsFor(network, post.kind);
  for (const video of videos) {
    if (!limits) break;
    const duration = video.duration ?? 0;
    if (duration > limits.maxMs) {
      add({ level: 'error', field: 'media', network, code: 'video-long', message: `${name} takes videos up to ${formatDuration(limits.maxMs)}. ${video.name} is ${formatDuration(duration)}` });
    } else if (duration > 0 && duration < limits.minMs) {
      add({ level: 'error', field: 'media', network, code: 'video-short', message: `${name} needs a video of at least ${formatDuration(limits.minMs)}` });
    }
    if (video.size > limits.maxBytes) {
      add({ level: 'error', field: 'media', network, code: 'video-big', message: `${name} takes videos up to ${formatBytes(limits.maxBytes)}. ${video.name} is ${formatBytes(video.size)}` });
    }
    const tall = video.height > video.width;
    if (!tall && (network === 'tiktok' || (network === 'instagram' && post.kind === 'story'))) {
      add({ level: 'warning', field: 'media', network, code: 'video-wide', message: `${name} is made for tall videos, so ${video.name} will show small with bars` });
    }
  }
  if (rules.imageAspect && post.kind === 'post') {
    const [low, high] = rules.imageAspect;
    for (const image of images) {
      const ratio = image.width / Math.max(1, image.height);
      if (ratio < low - 0.005 || ratio > high + 0.005) {
        add({ level: 'error', field: 'media', network, code: 'aspect', message: `${name} takes pictures from 4:5 tall to 1.91:1 wide. Crop ${image.name} to fit` });
      }
    }
  }
  // Only the API fetches files from a web address: an account signed in on the site uploads them itself.
  const needsUrl = apiAccounts(context, network).length > 0 ? rules.mediaFromUrl : undefined;
  if (needsUrl?.images && images.length > 0 && !context.publicMedia) {
    add({ level: 'error', field: 'media', network, code: 'public-media', message: `${name} only takes pictures from a web address. Connect a Facebook Page and turn on Picture links in Settings` });
  }
  // The app can put pictures at a web address (through a Facebook Page), not videos.
  if (needsUrl?.video && videos.length > 0) {
    add({ level: 'error', field: 'media', network, code: 'video-url', message: `${name} only takes videos from a web address, which the app can't give it yet. Post pictures or words to ${name}` });
  }
  if (network === 'instagram' && videos.length > 0) {
    const tokenOnly = context.accounts.filter((account) => account.network === 'instagram' && account.details.login === 'instagram');
    for (const account of tokenOnly) {
      add({
        level: 'error',
        field: 'media',
        network,
        accountId: account.id,
        code: 'ig-video-login',
        message: `Videos go to @${account.handle} on Instagram only when it's connected through its Facebook Page. Connect it again with a Page token`,
      });
    }
  }
}

/** The post's accounts on `network` that post through its API, not through its website in a window of the app. */
function apiAccounts(context: ValidateContext, network: NetworkId): SocialAccount[] {
  return context.accounts.filter((account) => account.network === network && account.details.auth !== 'browser');
}

/** The post's accounts on `network` signed in on its website (src/lib/social/web). */
function siteAccounts(context: ValidateContext, network: NetworkId): SocialAccount[] {
  return context.accounts.filter((account) => account.network === network && account.details.auth === 'browser');
}

function inWords(items: string[]): string {
  return items.length === 1 ? items[0] : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * What an account signed in on a network's website can't do that the post
 * asks for. `refuses` can't go that way at all (the window code stops before
 * posting), so it's an error; `leaves` goes out without them, a warning.
 */
function checkOnSite(post: SocialPost, network: NetworkId, context: ValidateContext, add: (issue: PostIssue) => void): void {
  if (network === 'x' || network === 'bluesky') return;
  const accounts = siteAccounts(context, network);
  if (accounts.length === 0) return;
  const name = NETWORKS[network].name;
  const media = mediaFor(post, network);
  const refuses: string[] = [];
  const leaves: string[] = [];
  if (post.kind === 'story' && (network === 'facebook' || network === 'instagram')) refuses.push('stories');
  if (media.some((item) => item.alt?.trim())) leaves.push('picture descriptions');
  // The website ways take the cover the site picks for a video; only the APIs take one picked here.
  if ((network === 'instagram' || network === 'tiktok' || network === 'pinterest') && media.some((item) => typeof item.coverAt === 'number')) leaves.push("the video's cover");
  switch (network) {
    case 'instagram': {
      const settings = settingsFor('instagram', post.networks.instagram?.settings);
      if (settings.collaborators.length > 0) leaves.push('collaborators');
      if (!settings.shareToFeed) leaves.push('keeping a Reel off the grid');
      break;
    }
    case 'threads': {
      const settings = settingsFor('threads', post.networks.threads?.settings);
      if (settings.topic.trim()) leaves.push('the topic');
      if (settings.replyControl !== 'everyone') leaves.push('who can reply');
      break;
    }
    case 'linkedin': {
      if (settingsFor('linkedin', post.networks.linkedin?.settings).visibility === 'CONNECTIONS') leaves.push('connections only (LinkedIn uses your own default audience)');
      break;
    }
    case 'tiktok': {
      const settings = settingsFor('tiktok', post.networks.tiktok?.settings);
      if (settings.privacy && settings.privacy !== 'PUBLIC_TO_EVERYONE') refuses.push('who can watch other than Everyone');
      if (!settings.allowComments || !settings.allowDuet || !settings.allowStitch) refuses.push('turning off comments, Duet or Stitch');
      if (settings.yourBrand || settings.brandedContent) refuses.push('saying the video promotes a brand');
      if (settings.destination === 'inbox') refuses.push("sending it to TikTok's inbox");
      break;
    }
    case 'pinterest': {
      if (media.length > 1) leaves.push('every picture but the first (a Pin made there has one)');
      break;
    }
    default:
      break;
  }
  for (const account of accounts) {
    if (refuses.length > 0) add({ level: 'error', field: 'settings', network, accountId: account.id, code: 'site-refuses', message: `@${account.handle} posts through ${possessive(name)} website, which can't do ${inWords(refuses)}. Change it here, or connect ${possessive(name)} API` });
    if (leaves.length > 0) add({ level: 'warning', field: 'settings', network, accountId: account.id, code: 'site-leaves-out', message: `@${account.handle} posts through ${possessive(name)} website, which leaves out ${inWords(leaves)}. Those need the ${name} API` });
    // The app can't set who can watch on TikTok's upload page; the video gets what that page has for the account.
    if (network === 'tiktok' && refuses.length === 0) add({ level: 'info', field: 'settings', network, accountId: account.id, code: 'tt-site-audience', message: `@${account.handle} posts through TikTok's website, so who can watch is TikTok's own setting for the account: Everyone, unless the account is private` });
  }
}

function checkSettings(post: SocialPost, network: NetworkId, infos: MediaInfo[], context: ValidateContext, add: (issue: PostIssue) => void): void {
  checkOnSite(post, network, context, add);
  if (network === 'youtube') {
    const settings = settingsFor('youtube', post.networks.youtube?.settings);
    const title = settings.title.trim();
    if (context.scheduling && !title) add({ level: 'error', field: 'settings', network, code: 'yt-title', message: 'Add a title for YouTube' });
    const titleLength = Array.from(title).length;
    if (titleLength > LIMITS.youtubeTitle) add({ level: 'error', field: 'settings', network, code: 'yt-title-long', message: `The YouTube title is ${titleLength - LIMITS.youtubeTitle} characters too long` });
    if (/[<>]/.test(title)) add({ level: 'error', field: 'settings', network, code: 'yt-title-brackets', message: "YouTube doesn't allow < or > in the title" });
    const tags = youtubeTagsLength(settings.tags);
    if (tags > LIMITS.youtubeTags) add({ level: 'error', field: 'settings', network, code: 'yt-tags', message: `The YouTube tags are ${tags - LIMITS.youtubeTags} characters too long together` });
    const video = infos.find((info) => info.kind === 'video');
    if (video && video.height >= video.width && (video.duration ?? 0) <= 3 * 60_000) {
      add({ level: 'info', field: 'settings', network, code: 'yt-short', message: 'Goes out as a YouTube Short' });
    }
  }
  if (network === 'tiktok') {
    const settings = settingsFor('tiktok', post.networks.tiktok?.settings);
    // TikTok asks apps to make people pick; on its own website Everyone is already picked.
    if (context.scheduling && settings.destination === 'profile' && !settings.privacy && apiAccounts(context, network).length > 0) add({ level: 'error', field: 'settings', network, code: 'tt-privacy', message: 'Pick who can watch on TikTok' });
    if (settings.brandedContent && settings.privacy === 'SELF_ONLY') add({ level: 'error', field: 'settings', network, code: 'tt-branded-private', message: "Branded content can't be private on TikTok" });
    const titleLength = settings.title.length;
    if (titleLength > LIMITS.tiktokPhotoTitle) add({ level: 'error', field: 'settings', network, code: 'tt-title', message: `The TikTok photo title is ${titleLength - LIMITS.tiktokPhotoTitle} characters too long` });
  }
  if (network === 'pinterest') {
    const settings = settingsFor('pinterest', post.networks.pinterest?.settings);
    if (context.scheduling && !settings.boardId) add({ level: 'error', field: 'settings', network, code: 'pin-board', message: 'Pick a board for Pinterest' });
    const titleLength = Array.from(settings.title).length;
    if (titleLength > LIMITS.pinterestTitle) add({ level: 'error', field: 'settings', network, code: 'pin-title', message: `The Pinterest title is ${titleLength - LIMITS.pinterestTitle} characters too long` });
    if (settings.link && !/^https?:\/\/\S+\.\S+/.test(settings.link.trim())) add({ level: 'error', field: 'settings', network, code: 'pin-link', message: 'The Pinterest link needs to start with https://' });
    if (infos.filter((info) => info.kind === 'image').length > 1 && infos.some((info) => info.kind === 'video')) {
      add({ level: 'error', field: 'media', network, code: 'pin-mixed', message: 'A Pin is pictures or one video, not both' });
    }
  }
  if (network === 'threads') {
    const settings = settingsFor('threads', post.networks.threads?.settings);
    if (Array.from(settings.topic.trim()).length > LIMITS.threadsTopic) add({ level: 'error', field: 'settings', network, code: 'th-topic', message: 'The Threads topic is longer than 50 characters' });
    if (/[.&]/.test(settings.topic)) add({ level: 'error', field: 'settings', network, code: 'th-topic-chars', message: "A Threads topic can't have a full stop or an &" });
  }
  if (network === 'x') {
    const settings = settingsFor('x', post.networks.x?.settings);
    if (settings.communityUrl.trim() && !communityIdFromUrl(settings.communityUrl)) add({ level: 'error', field: 'settings', network, code: 'x-community', message: "That doesn't look like an X community link" });
    // An account signed in on x.com posts through the website, which leaves these out (src/lib/social/web/x.ts).
    const onSite = context.accounts.find((account) => account.network === 'x' && account.details.auth === 'browser');
    if (onSite) {
      const left = [
        settings.replySettings !== 'everyone' ? 'who can reply' : '',
        settings.communityUrl.trim() ? 'the community' : '',
        mediaFor(post, network).some((item) => item.alt?.trim()) ? 'picture descriptions' : '',
      ].filter(Boolean);
      if (left.length > 0) {
        const named = left.length === 1 ? left[0] : `${left.slice(0, -1).join(', ')} and ${left[left.length - 1]}`;
        add({ level: 'warning', field: 'settings', network, code: 'x-site-leaves-out', message: `@${onSite.handle} posts through X's website, which leaves out ${named}. Those need the X API` });
      }
    }
  }
  if (network === 'instagram') {
    const settings = settingsFor('instagram', post.networks.instagram?.settings);
    if (settings.collaborators.length > LIMITS.instagramCollaborators) add({ level: 'error', field: 'settings', network, code: 'ig-collaborators', message: 'Instagram takes up to 3 collaborators' });
  }
  for (const item of mediaFor(post, network)) {
    if (item.alt && Array.from(item.alt).length > LIMITS.altText) {
      add({ level: 'error', field: 'media', network, code: 'alt-long', message: 'Picture descriptions can be up to 500 characters' });
      break;
    }
  }
}

function checkFollowUps(post: SocialPost, network: NetworkId, add: (issue: PostIssue) => void): void {
  if (post.followUps.length === 0) return;
  const rules = NETWORKS[network];
  const name = rules.name;
  if (!rules.followUps || post.kind === 'story') {
    add({ level: 'info', field: 'follow-ups', network, code: 'follow-ups-skip', message: `${name} gets the main post only` });
    return;
  }
  post.followUps.forEach((followUp, index) => {
    const limit = rules.followUps!.limit;
    const length = countText(followUp.text, rules.count);
    if (length > limit) add({ level: 'error', field: 'follow-ups', network, code: 'follow-up-long', message: `Follow-up ${index + 1} is ${length - limit} characters too long for ${name}` });
    if (!rules.followUps!.media && followUp.media.length > 0) add({ level: 'warning', field: 'follow-ups', network, code: 'follow-up-media', message: `${name} comments are words only, so the pictures in follow-up ${index + 1} stay off ${name}` });
    if (rules.followUps!.as === 'comment' && !followUp.text.trim()) add({ level: 'info', field: 'follow-ups', network, code: 'follow-up-empty', message: `Follow-up ${index + 1} has no words, so ${name} skips it` });
    if (rules.followUps!.media && followUp.media.length > 4) add({ level: 'error', field: 'follow-ups', network, code: 'follow-up-images', message: `Follow-up ${index + 1} can have up to 4 pictures` });
  });
  if (post.followUps.length > LIMITS.followUps) add({ level: 'error', field: 'follow-ups', network, code: 'follow-up-count', message: 'A post can have up to 10 follow-ups' });
}

/**
 * Why Check again can't look for a post on the network, or null when it can.
 * It searches the account's own posts for the same words: a post without
 * words could match any other, a story isn't in the lists it reads, and
 * TikTok's list holds only public videos on the profile, never inbox
 * uploads, private posts or photo posts. "Not there" from a search that
 * can't see the post would invite a second copy, so the person looks.
 * `hasRef`: the send kept the network's own id for the post (TikTok's
 * publish id, YouTube's video id), so the post itself can be asked about
 * instead of searching. `onSite`: the account posts through the network's
 * own website. TikTok's profile there shows the account all its videos,
 * whoever may watch them; Instagram's grid dates each post, so one without
 * words is the one post made soon after Share (web/instagram.ts).
 */
export function checkAgainBlocker(post: Pick<SocialPost, 'kind' | 'caption' | 'networks'>, network: NetworkId, mediaKinds: MediaKind[] = [], hasRef = false, onSite = false): string | null {
  if ((network === 'tiktok' || network === 'youtube') && hasRef) return null;
  if (post.kind === 'story') return "Stories can't be looked up from here";
  if (!captionFor(post, network).trim() && !(network === 'instagram' && onSite)) return "A post with no words can't be looked up";
  if (network === 'tiktok' && !onSite) {
    const settings = settingsFor('tiktok', post.networks.tiktok?.settings as never);
    if (settings.destination === 'inbox') return "Posts sent to the TikTok inbox can't be looked up";
    if (settings.privacy !== 'PUBLIC_TO_EVERYONE') return 'TikTok only shows apps the videos everyone can see';
    if (!mediaKinds.includes('video')) return 'TikTok only shows apps videos, not photo posts';
  }
  return null;
}

export function canSearchFor(post: Pick<SocialPost, 'kind' | 'caption' | 'networks'>, network: NetworkId, mediaKinds: MediaKind[] = [], hasRef = false, onSite = false): boolean {
  return checkAgainBlocker(post, network, mediaKinds, hasRef, onSite) === null;
}

/**
 * The post with the words a send carried to `network` (Delivery.sent), for
 * asking what Check again can see: it searches with those, and the post may
 * have been edited since.
 */
export function asSent<T extends Pick<SocialPost, 'caption' | 'networks'>>(post: T, network: NetworkId, sent: { text: string } | undefined): T {
  if (!sent) return post;
  return { ...post, networks: { ...post.networks, [network]: { ...post.networks[network], caption: sent.text } } };
}

/** The id in an X community link such as https://x.com/i/communities/1234567890. */
export function communityIdFromUrl(url: string): string | null {
  const match = /(?:x|twitter)\.com\/i\/communities\/(\d{5,25})/i.exec(url.trim());
  return match ? match[1] : null;
}

/** The errors only, for the network or the whole post. */
export function blocking(issues: PostIssue[], network?: NetworkId): PostIssue[] {
  return issues.filter((issue) => issue.level === 'error' && (network === undefined || issue.network === network || issue.network === undefined));
}

/** The networks the post will actually go to: picked, and able to take it. */
export function sendingNetworks(issues: PostIssue[], networks: NetworkId[]): NetworkId[] {
  const leftOut = new Set(issues.filter((issue) => issue.level === 'left-out').map((issue) => issue.network));
  return networks.filter((network) => !leftOut.has(network));
}

/** A caption's length in the network's own unit, for the counter beside it. */
export function captionMeter(text: string, network: NetworkId, account?: SocialAccount): { used: number; limit: number; unit: 'characters' | 'bytes' } {
  const rules = NETWORKS[network];
  const used = rules.count === 'utf8' ? utf8Length(text) : countText(text, rules.count);
  return { used, limit: textLimitFor(network, account), unit: rules.count === 'utf8' ? 'bytes' : 'characters' };
}
