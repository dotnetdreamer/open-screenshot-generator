// The Social view's data: workspaces, the accounts connected in each, posts
// and their runs, what went out to each account, the media library, the
// templates and vault, plugs, notices and the numbers read back.
//
// Everything lives in the Social view's own Dexie database (db.ts), never in a
// project. Times are UTC milliseconds; the zone a time was picked in travels
// with it, so a repeat at 09:00 stays at 09:00 on the wall clock across a
// daylight saving change.

export type NetworkId = 'tiktok' | 'instagram' | 'youtube' | 'x' | 'facebook' | 'linkedin' | 'threads' | 'bluesky' | 'pinterest';

export const NETWORK_IDS: NetworkId[] = ['tiktok', 'instagram', 'youtube', 'x', 'facebook', 'linkedin', 'threads', 'bluesky', 'pinterest'];

/** "Post as": a normal post, or a story (Instagram and Facebook only). */
export type PostKind = 'post' | 'story';

export type MediaKind = 'image' | 'video';

/** One of Auto-schedule's weekly times. `day` is JavaScript's: 0 is Sunday. */
export interface WeeklySlot {
  day: number;
  /** Minutes after midnight, 0 to 1439. */
  minute: number;
}

export interface Workspace {
  id: string;
  name: string;
  /** A small square picture as a data URL. */
  logo?: string;
  /** Auto-schedule's times, read in the calendar's time zone. */
  slots: WeeklySlot[];
  /** Posts an AI agent makes or changes wait for the person's approval before they can go out. */
  agentsNeedApproval?: boolean;
  // With sync on, the one computer that sends its posts is in `meta`, under
  // syncRules.senderKey, so a change to the workspace never overwrites it.
  createdAt: number;
}

export interface AccountGroup {
  id: string;
  workspaceId: string;
  name: string;
  accountIds: string[];
  createdAt: number;
}

export interface SocialAccount {
  id: string;
  workspaceId: string;
  network: NetworkId;
  /** The network's own id for the account: a Bluesky DID, an X user id, a Page id. */
  remoteId: string;
  /** Without the @. */
  handle: string;
  name: string;
  avatar?: string;
  /** What a connector needs to find the account again that isn't secret: a server address, a page's Instagram id. */
  details: Record<string, string>;
  /** X Premium allows posts up to 25,000 characters. */
  premium?: boolean;
  /** When the sign-in stops working, where the network says so (LinkedIn and Meta tokens last about 60 days). */
  expiresAt?: number;
  /** needs-sign-in: the network turned the saved sign-in down. */
  status: 'ok' | 'needs-sign-in';
  statusReason?: string;
  connectedAt: number;
}

/** The keys and tokens of one account, kept in a table of their own so nothing else ever reads them by accident. */
export interface AccountSecrets {
  accountId: string;
  values: Record<string, string>;
}

/** A picture's edit inside one post. The crop is in fractions of the turned and flipped picture. */
export interface ImageEdit {
  rotate: 0 | 90 | 180 | 270;
  flipX: boolean;
  flipY: boolean;
  crop?: { x: number; y: number; width: number; height: number };
}

export interface PostMedia {
  mediaId: string;
  edit?: ImageEdit;
  /** A video's cover, in milliseconds into it. */
  coverAt?: number;
  /** Words for people who can't see the picture. */
  alt?: string;
  /**
   * A video made with Quick edit (videoEdit.ts): mediaId is the edited copy,
   * and this keeps the settings and the untouched original's id, so the edit
   * can be changed or reset.
   */
  videoEdit?: VideoEditSettings;
}

/** Quick edit's settings for a video (videoEdit.ts has the maths). */
export interface VideoEditSettings {
  /** Seconds into the original. */
  start: number;
  end: number;
  shape: 'original' | '9:16' | '16:9' | '1:1' | '4:3';
  /** Where the crop sits, from 0 to 1 across the room it has to move. */
  x: number;
  y: number;
  mute: boolean;
  /** The library id of the untouched video. */
  original: string;
}

export interface TikTokSettings {
  /** Who can watch. Empty until the person picks, as TikTok asks of apps. */
  privacy: '' | 'PUBLIC_TO_EVERYONE' | 'MUTUAL_FOLLOW_FRIENDS' | 'FOLLOWER_OF_CREATOR' | 'SELF_ONLY';
  allowComments: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  /** Promotes the person's own business. */
  yourBrand: boolean;
  /** Paid for by someone else. */
  brandedContent: boolean;
  /** profile: posted straight away. inbox: lands in the TikTok app's inbox to finish there. */
  destination: 'profile' | 'inbox';
  /** A photo post's title, up to 90 characters. */
  title: string;
}

export interface InstagramSettings {
  /** Also show a Reel on the profile grid. */
  shareToFeed: boolean;
  /** Up to 3 usernames, without the @. */
  collaborators: string[];
}

export interface YouTubeSettings {
  title: string;
  privacy: 'public' | 'unlisted' | 'private';
  madeForKids: boolean;
  tags: string[];
}

export interface XSettings {
  replySettings: 'everyone' | 'following' | 'mentionedUsers';
  /** A community's link; the post goes there instead of the timeline. */
  communityUrl: string;
}

export interface ThreadsSettings {
  /** One topic tag, up to 50 characters. */
  topic: string;
  replyControl: 'everyone' | 'accounts_you_follow' | 'mentioned_only';
}

export interface PinterestSettings {
  boardId: string;
  boardName: string;
  title: string;
  link: string;
}

export interface LinkedInSettings {
  visibility: 'PUBLIC' | 'CONNECTIONS';
}

export interface BlueskySettings {
  /** The post's language codes, such as en. */
  languages: string[];
}

export interface NetworkSettingsMap {
  tiktok: TikTokSettings;
  instagram: InstagramSettings;
  youtube: YouTubeSettings;
  x: XSettings;
  facebook: Record<string, never>;
  linkedin: LinkedInSettings;
  threads: ThreadsSettings;
  bluesky: BlueskySettings;
  pinterest: PinterestSettings;
}

/** What one network does differently from the shared post. */
export interface NetworkPart<N extends NetworkId = NetworkId> {
  /** Left out: the shared caption. */
  caption?: string;
  /** Left out: the shared media. */
  media?: PostMedia[];
  settings?: Partial<NetworkSettingsMap[N]>;
}

export type NetworkParts = { [N in NetworkId]?: NetworkPart<N> };

/** A reply under the post (X, Bluesky) or a comment on it (LinkedIn), some time after the one before. */
export interface FollowUp {
  id: string;
  text: string;
  /** Minutes after the post or follow-up before it, 0 to 1440. */
  delay: number;
  media: PostMedia[];
}

export type RepeatEvery = 'weekday' | 'day' | 'week' | 'month';

export interface RepeatRule {
  every: RepeatEvery;
  /** Every so many days, weeks or months. 1 for every weekday. */
  interval: number;
  paused: boolean;
  /** When the series was paused: runs from then until it is resumed are skipped. */
  pausedAt?: number;
  /** Runs skipped one at a time, by their time. */
  skipped: number[];
  /** No runs at or after this time. */
  endedAt?: number;
}

/**
 * How the time was picked: a set time, the next free Auto-schedule time, or
 * now. A next free time is a set time once it is given; the label stays so
 * the calendar can say where it came from.
 */
export type Timing = 'set' | 'next-free' | 'now';

export interface SocialPost {
  id: string;
  workspaceId: string;
  /** draft: kept back, drawn as an outline. scheduled: goes out at `at`. */
  state: 'draft' | 'scheduled';
  /** The first or only run. A draft can keep a time it isn't sent at. */
  at: number | null;
  /** The zone `at` was picked in. */
  timeZone: string;
  timing: Timing;
  kind: PostKind;
  accountIds: string[];
  caption: string;
  media: PostMedia[];
  networks: NetworkParts;
  followUps: FollowUp[];
  repeat: RepeatRule | null;
  /** How many minutes tall the post is drawn on the Week view. */
  length?: number;
  /** The last run the sender has dealt with: every account of it has a delivery. Runs after it are still to go. */
  sentThrough?: number;
  /**
   * When a repeating post's current times were set. Runs before it belong to
   * an earlier schedule, or to days before the series was made: they are
   * never sent, and the calendar leaves them out unless something went out.
   */
  scheduleFrom?: number;
  /**
   * Set while the post waits for someone's OK: waiting, or sent back with a
   * note. Such a post is always saved as a draft, so nothing goes out until
   * it is approved; `at` keeps the time it is meant for.
   */
  approval?: { status: ApprovalStatus; note?: string };
  /** Every request and decision, oldest first, with who and when. */
  approvalLog?: ApprovalEvent[];
  createdAt: number;
  updatedAt: number;
}

/** waiting: nobody has decided yet. changes: sent back with a note, to change and ask again. */
export type ApprovalStatus = 'waiting' | 'changes';

export interface ApprovalEvent {
  at: number;
  /** you: the person in the app. agent: an AI agent through the Social tools. */
  by: 'you' | 'agent';
  action: 'asked' | 'approved' | 'changes' | 'stopped';
  note?: string;
}

export type DeliveryStatus = 'sending' | 'retrying' | 'posted' | 'failed' | 'unsure';

export interface FollowUpDelivery {
  /** sending: written just before the network is called, so a follow-up cut off mid-send is never sent again. */
  status: 'waiting' | 'sending' | 'posted' | 'failed' | 'skipped';
  dueAt: number;
  /**
   * The words and pictures as they were when the post went out, which is
   * what goes out: an edit made since (maybe still waiting for approval) is
   * for the runs after it.
   */
  text?: string;
  media?: PostMedia[];
  tries?: number;
  remoteId?: string;
  remoteRef?: string;
  url?: string;
  error?: string;
}

export interface PlugRun {
  plugId: string;
  /** The checks made so far, by time. */
  checks: number[];
  /** sending: the repost or reply is on its way; written first so a plug never runs twice. */
  status: 'waiting' | 'sending' | 'done' | 'not-reached' | 'failed';
  likes?: number;
  doneAt?: number;
  error?: string;
}

/** One run of one post to one account: the record that keeps a post from going out twice. */
export interface Delivery {
  /** `${postId}|${runAt}|${accountId}` */
  id: string;
  postId: string;
  workspaceId: string;
  runAt: number;
  accountId: string;
  network: NetworkId;
  status: DeliveryStatus;
  attempts: number;
  nextTryAt?: number;
  /**
   * The time the 24 hour rule counts from instead of the run's own: the time
   * the person picked with Post now or a new time. Later tries count from it
   * too, so a picked time can be at most a day late, like any other.
   */
  lateFrom?: number;
  /** When the sender next has work here: a try, a follow-up or a plug check. Indexed; left out once nothing is left. */
  pendingAt?: number;
  /** In plain words. */
  error?: string;
  remoteId?: string;
  /** A second id some networks need to reply under the post (Bluesky's cid). */
  remoteRef?: string;
  /**
   * While unsure: what Check again asks with. The network's own id for a post
   * it may still be making (TikTok's publish id, YouTube's video id), or the
   * posts the account already had that the new one could be taken for
   * (Facebook, Pinterest: site.ts earlierRef).
   */
  pendingRef?: string;
  /**
   * While unsure: when the send pressed the network's Post (or, after the app
   * closed mid-send, when the send began), by this computer's clock. Check
   * again counts only posts made since then.
   */
  pressedAt?: number;
  url?: string;
  postedAt?: number;
  updatedAt: number;
  /**
   * What this send carried, kept from the moment it started: the words for
   * this network (and a Pin's title, a YouTube video's visibility), and the
   * post's follow-ups as they were.
   * Check again searches with these, a post found later goes on with these
   * follow-ups, and Analytics labels it with them, never with a later edit
   * (which may still be waiting for approval).
   */
  sent?: { text: string; title?: string; privacy?: string; followUps: FollowUp[] };
  followUps?: FollowUpDelivery[];
  plug?: PlugRun;
}

export interface MediaItem {
  id: string;
  workspaceId: string;
  name: string;
  kind: MediaKind;
  type: string;
  size: number;
  width: number;
  height: number;
  /** Milliseconds, videos only. */
  duration?: number;
  blob: Blob;
  /** A small JPEG as a data URL, for lists. */
  thumb: string;
  /** False once deleted from the library. The row stays while a post still uses it. */
  inLibrary: boolean;
  /** When it was deleted from the library, for Undo. */
  removedAt?: number;
  createdAt: number;
  /** Made from the open project's artboards. */
  fromProject?: string;
}

export type TemplateTiming = { kind: 'none' } | { kind: 'next-free' } | { kind: 'set'; minute: number; days: number[]; repeat: Omit<RepeatRule, 'paused' | 'skipped' | 'pausedAt' | 'endedAt'> | null };

export interface PostTemplate {
  id: string;
  workspaceId: string;
  name: string;
  kind: PostKind;
  accountIds: string[];
  caption: string;
  /** Captions and settings per network. Never media: each post brings its own. */
  networks: NetworkParts;
  followUps: Array<Pick<FollowUp, 'text' | 'delay'>>;
  timing: TemplateTiming;
  createdAt: number;
  updatedAt: number;
}

export type VaultKind = 'caption' | 'hashtags' | 'snippet';

export interface VaultItem {
  id: string;
  workspaceId: string;
  kind: VaultKind;
  name: string;
  text: string;
  createdAt: number;
  updatedAt: number;
}

/** Repost a post or reply under it once it reaches a number of likes (X and Bluesky). */
export interface Plug {
  id: string;
  workspaceId: string;
  accountId: string;
  likes: number;
  action: 'repost' | 'reply';
  text: string;
  on: boolean;
  createdAt: number;
}

export type NoticeKind = 'failed' | 'unsure' | 'late' | 'posted' | 'plug' | 'sign-in' | 'expiring' | 'approval' | 'sync';

export interface SocialNotice {
  id: string;
  workspaceId: string;
  kind: NoticeKind;
  title: string;
  body: string;
  postId?: string;
  runAt?: number;
  accountId?: string;
  createdAt: number;
  read: boolean;
}

/** One post's numbers as the network reports them, ours or made in the network's own app. */
export interface PostStat {
  /** `${accountId}|${remoteId}` */
  key: string;
  accountId: string;
  workspaceId: string;
  network: NetworkId;
  remoteId: string;
  url?: string;
  text: string;
  thumb?: string;
  postedAt: number;
  views?: number;
  likes?: number;
  comments?: number;
  reposts?: number;
  fetchedAt: number;
  /** Set when the post went out from here. */
  postId?: string;
}

export interface FollowerDay {
  /** `${accountId}|${date}` */
  key: string;
  accountId: string;
  /** YYYY-MM-DD in the calendar's time zone. */
  date: string;
  followers: number;
}

export interface SocialSettings {
  /** Left out: the device's own zone. */
  timeZone?: string;
  /** 1: Monday, 0: Sunday. */
  weekStartsOn: 0 | 1;
  activeWorkspaceId?: string;
}
