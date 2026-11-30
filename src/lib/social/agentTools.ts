// The Social tools agents call over MCP (Claude Code, Codex, any MCP client):
// see the accounts and each network's rules, read the calendar, put the open
// project's artboards in the media library, and schedule, change and delete
// posts. Loaded by the layout only when one of these tools is called
// (`social` on its McpDesignApi), so the editor's bundle carries none of it.
//
// Like plan.video's assistant, a tool asks for `confirmed: true` before it
// posts right away, deletes, schedules something due within ten minutes, or
// sends straight to a TikTok profile: the agent has to ask the person first.
//
// When the workspace's "Approval for AI agents" is on, or the agent passes
// askApproval, its post waits for the person's OK instead of being scheduled
// (approval.ts): nothing goes out until they approve it in the app. If they
// ask for changes, list_social_posts shows their note, and the agent's next
// update asks again. No tool can approve.

import { socialDb } from './db';
import { bestTimes, rankPosts, totals } from './insights';
import { NETWORKS, NETWORK_ORDER, formatDuration } from './networks';
import { changeRepeat, describeRepeat } from './schedule';
import { refreshPort, sendDue } from './sender';
import { syncDevice } from '@/lib/sync/device';
import { occurrences, STATUS_LABELS } from './status';
import { addMedia, askApproval, blankPost, canHostPictures, deletePost, duplicatePost, freeTimes, getSocial, loadSocial, savePost, sendingAccountIds } from './store';
import { fromZoned, isTimeZone } from './tz';
import { NETWORK_IDS, type FollowUp, type NetworkId, type NetworkParts, type RepeatRule, type SocialPost } from './types';
import { validatePost, type MediaInfo } from './validate';

export interface SocialToolHost {
  /** The project open in the editor, for artboards. */
  project: { id: string | null; name: string; artboards: Array<{ id: string; name?: string; size: { width: number; height: number } }> };
  captureBoards(request: { projectId: string; locale: string | null; boardIds: string[]; maxWidth: number }): Promise<Array<{ boardId: string; dataUrl: string; width: number; height: number }>>;
}

const DAY = 24 * 60 * 60 * 1000;
const SOON = 10 * 60 * 1000;

class ToolError extends Error {}

function iso(at: number | null): string | null {
  return at === null ? null : new Date(at).toISOString();
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

/** "2026-12-01T09:00:00Z", "2026-12-01T09:00+01:00", or a wall time "2026-12-01 09:00" read in `zone`. */
function readWhen(value: string, zone: string): number {
  const trimmed = value.trim();
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(trimmed)) {
    const at = Date.parse(trimmed);
    if (Number.isFinite(at)) return at;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})/.exec(trimmed);
  if (!match) throw new ToolError(`"${value}" isn't a time. Use 2026-12-01 09:00 (in the calendar's time zone) or an ISO time with an offset.`);
  const [, year, month, day, hour, minute] = match.map(Number);
  return fromZoned({ year, month, day, hour, minute }, zone);
}

/** A repeat from the tool's arguments. A change to a series keeps its skipped runs and whether it's paused. */
function readRepeat(value: unknown, existing: RepeatRule | null = null): RepeatRule | null {
  if (!value || typeof value !== 'object') return null;
  const { every, interval } = value as { every?: string; interval?: number };
  if (every !== 'weekday' && every !== 'day' && every !== 'week' && every !== 'month') throw new ToolError('repeat.every is weekday, day, week or month.');
  return changeRepeat(existing, every, Number(interval) || 1);
}

function readFollowUps(value: unknown): FollowUp[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 10).map((entry, index) => {
    const item = entry as { text?: string; delayMinutes?: number };
    return { id: `fu_agent_${Date.now()}_${index}`, text: String(item.text ?? ''), delay: Math.max(0, Math.min(1440, Math.round(Number(item.delayMinutes) || 0))), media: [] };
  });
}

function readNetworkParts(captions: unknown, settings: unknown, base: NetworkParts = {}): NetworkParts {
  const parts: NetworkParts = structuredClone(base);
  if (captions && typeof captions === 'object') {
    for (const [network, caption] of Object.entries(captions as Record<string, unknown>)) {
      if (!(NETWORK_IDS as string[]).includes(network) || typeof caption !== 'string') continue;
      parts[network as NetworkId] = { ...(parts[network as NetworkId] ?? {}), caption } as never;
    }
  }
  if (settings && typeof settings === 'object') {
    for (const [network, value] of Object.entries(settings as Record<string, unknown>)) {
      if (!(NETWORK_IDS as string[]).includes(network) || !value || typeof value !== 'object') continue;
      const current = parts[network as NetworkId] ?? {};
      parts[network as NetworkId] = { ...current, settings: { ...((current as { settings?: object }).settings ?? {}), ...(value as object) } } as never;
    }
  }
  return parts;
}

function mediaInfos(): Map<string, MediaInfo> {
  return new Map(getSocial().media.map((row) => [row.id, row]));
}

function describePost(post: SocialPost) {
  const state = getSocial();
  const accounts = post.accountIds.map((id) => state.accounts.find((account) => account.id === id)).filter(Boolean);
  return {
    postId: post.id,
    state: post.state,
    kind: post.kind,
    at: iso(post.at),
    timeZone: post.timeZone,
    repeat: post.repeat ? `${describeRepeat(post.repeat)}${post.repeat.paused ? ', paused' : ''}` : null,
    accounts: accounts.map((account) => ({ accountId: account!.id, network: account!.network, handle: account!.handle })),
    caption: post.caption,
    networkCaptions: Object.fromEntries(Object.entries(post.networks).filter(([, part]) => part?.caption !== undefined).map(([network, part]) => [network, part!.caption])),
    mediaIds: post.media.map((item) => item.mediaId),
    followUps: post.followUps.map((followUp) => ({ text: followUp.text, delayMinutes: followUp.delay })),
    // waiting: the person hasn't decided. changes: they sent it back, with changesNote saying what to change.
    approval: post.approval?.status ?? null,
    changesNote: post.approval?.status === 'changes' ? (post.approval.note ?? '') : null,
  };
}

/** What a post needs before it can be saved as asked, or the question to ask the person first. */
function needsConfirmation(post: SocialPost, when: string, confirmed: boolean): string | null {
  if (confirmed) return null;
  if (when === 'now') return 'Posting right away needs the person to say yes. Ask them, then call again with confirmed: true.';
  if (post.at !== null && post.at - Date.now() < SOON && post.state === 'scheduled') return 'This post would go out within ten minutes. Ask the person first, then call again with confirmed: true.';
  const tiktok = getSocial().accounts.some((account) => account.network === 'tiktok' && post.accountIds.includes(account.id));
  const destination = (post.networks.tiktok?.settings as { destination?: string } | undefined)?.destination ?? 'profile';
  if (tiktok && destination === 'profile' && post.state === 'scheduled') return 'This post goes straight to a TikTok profile. Ask the person first, then call again with confirmed: true.';
  return null;
}

/** Whether an agent's post waits for the person's approval: the workspace asks for it, or the agent did. */
function agentsAsk(args: Record<string, unknown>): boolean {
  return getSocial().workspace?.agentsNeedApproval === true || args.askApproval === true;
}

async function finishPost(post: SocialPost, when: string, confirmed: boolean, approval = false) {
  const state = getSocial();
  if (approval && when === 'now') {
    throw new ToolError("Posts from AI agents wait for the person's approval here, so one can't go out right away. Give it a time with when, and it waits for their OK.");
  }
  const accounts = state.accounts.filter((account) => post.accountIds.includes(account.id));
  const issues = validatePost(post, {
    accounts,
    media: mediaInfos(),
    now: Date.now(),
    desktop: typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window,
    publicMedia: canHostPictures(state),
    scheduling: post.state === 'scheduled',
  });
  const errors = issues.filter((issue) => issue.level === 'error');
  // A post that waits for approval can't go out on its own, so the questions about going out soon don't apply.
  const waits = approval && errors.length === 0 && post.state === 'scheduled';
  const question = errors.length === 0 && !waits ? needsConfirmation(post, when, confirmed) : null;
  if (question) return { saved: false, needsConfirmation: question, post: describePost(post) };
  const final: SocialPost = errors.length > 0 ? { ...post, state: 'draft' } : post;
  const saved = waits ? await askApproval(final, 'agent') : (await savePost(final), final);
  if (saved.state === 'scheduled' && when === 'now') void sendDue();
  return {
    saved: true,
    state: saved.approval ? 'waiting for approval' : saved.state,
    note: waits
      ? "Waiting for the person's approval: nothing goes out until they approve it in Social. If they ask for changes, list_social_posts shows their note; update the post and it waits for approval again."
      : errors.length > 0
        ? 'Saved as a draft: fix the errors below, then update it with when set to a time.'
        : saved.state === 'scheduled'
          ? state.sender && state.sender.device !== syncDevice()
            ? `Scheduled. It goes out from ${state.sender.name}, which sends this workspace's posts, at its next sync while the app is open there.`
            : 'Scheduled. It goes out while the app is open.'
          : 'Saved as a draft.',
    post: describePost(saved),
    errors: errors.map((issue) => ({ network: issue.network ?? null, message: issue.message })),
    leftOut: issues.filter((issue) => issue.level === 'left-out').map((issue) => ({ network: issue.network ?? null, message: issue.message })),
    warnings: issues.filter((issue) => issue.level === 'warning').map((issue) => ({ network: issue.network ?? null, message: issue.message })),
  };
}

function applyWhen(post: SocialPost, args: Record<string, unknown>, zone: string): { post: SocialPost; when: string } {
  const when = typeof args.when === 'string' ? args.when.trim() : 'draft';
  const next = { ...post, timeZone: zone };
  if (when === 'draft') return { post: { ...next, state: 'draft' }, when };
  if (when === 'now') return { post: { ...next, state: 'scheduled', timing: 'now', at: Date.now(), repeat: null }, when };
  if (when === 'next-free') {
    const at = freeTimes(1, post.id)[0];
    if (at === undefined) throw new ToolError((getSocial().workspace?.slots.length ?? 0) === 0 ? 'Auto-schedule has no weekly times yet. Set them in Social > Auto-schedule, or give a time.' : 'Every Auto-schedule time in the next two months is taken. Give a time instead.');
    return { post: { ...next, state: 'scheduled', timing: 'next-free', at, repeat: null }, when };
  }
  return { post: { ...next, state: 'scheduled', timing: 'set', at: readWhen(when, zone) }, when };
}

export async function runSocialTool(tool: string, args: Record<string, unknown>, host: SocialToolHost): Promise<unknown> {
  await loadSocial();
  const state = getSocial();
  const zone = typeof args.timeZone === 'string' && isTimeZone(args.timeZone) ? args.timeZone : state.zone;
  try {
    switch (tool) {
      case 'list_social_accounts':
        return {
          workspace: state.workspace?.name,
          timeZone: state.zone,
          accounts: state.accounts.map((account) => ({
            accountId: account.id,
            network: account.network,
            handle: account.handle,
            name: account.name,
            signedIn: account.status === 'ok',
            signInRunsOutInDays: account.expiresAt ? Math.ceil((account.expiresAt - Date.now()) / DAY) : null,
          })),
          note: state.accounts.length === 0 ? 'No accounts yet. The person connects them in Social > Accounts.' : undefined,
        };

      case 'get_social_rules': {
        const wanted = strings(args.networks).filter((network): network is NetworkId => (NETWORK_IDS as string[]).includes(network));
        return (wanted.length > 0 ? wanted : NETWORK_ORDER).map((network) => {
          const rules = NETWORKS[network];
          return {
            network,
            name: rules.name,
            captionLimit: rules.textLimit,
            counting: rules.count === 'x' ? 'X weighting: a link is 23, an emoji or CJK character 2' : rules.count === 'utf8' ? 'bytes' : rules.count === 'graphemes' ? 'characters as people see them' : rules.count === 'threads' ? 'characters, an emoji counts its bytes' : 'characters',
            takes: rules.takes,
            maxPictures: rules.maxImages,
            video: rules.video ? `${formatDuration(rules.video.minMs)} to ${formatDuration(rules.video.maxMs)}` : 'no video',
            hashtags: rules.hashtags ?? null,
            followUps: rules.followUps ? `${rules.followUps.as === 'reply' ? 'replies' : 'comments'} up to ${rules.followUps.limit} characters` : 'none',
            desktopAppOnly: rules.desktopOnly,
          };
        });
      }

      case 'list_social_posts': {
        const from = typeof args.from === 'string' ? readWhen(`${args.from}${/\d{2}:\d{2}/.test(args.from) ? '' : ' 00:00'}`, zone) : Date.now() - DAY;
        const to = typeof args.to === 'string' ? readWhen(`${args.to}${/\d{2}:\d{2}/.test(args.to) ? '' : ' 23:59'}`, zone) : Date.now() + 30 * DAY;
        const list = occurrences(state.posts, state.deliveries, from, to, Date.now(), (post) => sendingAccountIds(post, state));
        const drafts = state.posts.filter((post) => post.at === null);
        return {
          timeZone: zone,
          runs: list.slice(0, 200).map((item) => ({ ...describePost(item.post), runAt: iso(item.run.at), status: STATUS_LABELS[item.status] })),
          draftsWithoutTime: drafts.map(describePost),
        };
      }

      case 'list_social_media':
        return state.media
          .filter((row) => row.inLibrary)
          .map((row) => ({ mediaId: row.id, name: row.name, kind: row.kind, width: row.width, height: row.height, seconds: row.duration ? Math.round(row.duration / 1000) : undefined, megabytes: Math.round((row.size / 1_000_000) * 10) / 10 }));

      case 'add_artboards_to_social_media': {
        if (!host.project.id || host.project.artboards.length === 0) throw new ToolError('No project is open in the editor.');
        const ids = strings(args.artboardIds);
        const boardIds = ids.length > 0 ? ids : host.project.artboards.map((board) => board.id);
        const shots = await host.captureBoards({ projectId: host.project.id, locale: typeof args.locale === 'string' ? args.locale : null, boardIds, maxWidth: 2160 });
        const files = await Promise.all(
          shots.map(async (shot) => {
            const board = host.project.artboards.find((entry) => entry.id === shot.boardId);
            return { blob: await (await fetch(shot.dataUrl)).blob(), name: `${board?.name || 'Artboard'}.png` };
          })
        );
        const added = await addMedia(files, { fromProject: host.project.id });
        return { added: added.added.map((row) => ({ mediaId: row.id, name: row.name, width: row.width, height: row.height })), problems: added.problems };
      }

      case 'next_social_free_times':
        return { timeZone: state.zone, times: freeTimes(Math.max(1, Math.min(20, Number(args.count) || 5))).map((at) => iso(at)) };

      case 'schedule_social_post': {
        const accountIds = strings(args.accountIds);
        const unknown = accountIds.filter((id) => !state.accounts.some((account) => account.id === id));
        if (unknown.length > 0) throw new ToolError(`Unknown accountIds: ${unknown.join(', ')}. Call list_social_accounts.`);
        const mediaIds = strings(args.mediaIds);
        const missing = mediaIds.filter((id) => !state.media.some((row) => row.id === id));
        if (missing.length > 0) throw new ToolError(`Unknown mediaIds: ${missing.join(', ')}. Call list_social_media.`);
        const base = blankPost(null);
        const draft: SocialPost = {
          ...base,
          kind: args.kind === 'story' ? 'story' : 'post',
          accountIds,
          caption: typeof args.caption === 'string' ? args.caption : '',
          networks: readNetworkParts(args.networkCaptions, args.settings),
          media: mediaIds.map((mediaId) => ({ mediaId })),
          followUps: readFollowUps(args.followUps),
          repeat: readRepeat(args.repeat),
        };
        const { post, when } = applyWhen(draft, args, zone);
        return finishPost(post, when, args.confirmed === true, agentsAsk(args));
      }

      case 'update_social_post': {
        const postId = String(args.postId ?? '');
        const existing = state.posts.find((post) => post.id === postId);
        if (!existing) throw new ToolError('No such post. Call list_social_posts.');
        // A post that only failed can be fixed and sent again; one that went out (or may have) can't change.
        if (!existing.repeat && state.deliveries.some((delivery) => delivery.postId === postId && delivery.status !== 'failed')) throw new ToolError('This post already went out, or is going out now. Make a new post instead.');
        let next: SocialPost = structuredClone(existing);
        if (Array.isArray(args.accountIds)) {
          // Only this workspace's accounts: the sender would read any id it is given.
          const accountIds = strings(args.accountIds);
          const unknown = accountIds.filter((id) => !state.accounts.some((account) => account.id === id));
          if (unknown.length > 0) throw new ToolError(`Unknown accountIds: ${unknown.join(', ')}. Call list_social_accounts.`);
          next.accountIds = accountIds;
        }
        if (typeof args.caption === 'string') next.caption = args.caption;
        if (args.networkCaptions || args.settings) next.networks = readNetworkParts(args.networkCaptions, args.settings, next.networks);
        if (Array.isArray(args.mediaIds)) {
          const mediaIds = strings(args.mediaIds);
          const missing = mediaIds.filter((id) => !state.media.some((row) => row.id === id));
          if (missing.length > 0) throw new ToolError(`Unknown mediaIds: ${missing.join(', ')}. Call list_social_media.`);
          // A file the post already has keeps its description, crop, cover and Quick edit.
          const had = next.media;
          next.media = mediaIds.map((mediaId) => had.find((item) => item.mediaId === mediaId) ?? { mediaId });
        }
        if (Array.isArray(args.followUps)) next.followUps = readFollowUps(args.followUps);
        if (args.repeat !== undefined) next.repeat = args.repeat === null ? null : readRepeat(args.repeat, existing.repeat);
        // A post waiting for approval, or sent back with changes, asks again with the agent's change: it keeps its time.
        const reasks = !!existing.approval && next.at !== null;
        if (reasks) next = { ...next, state: 'scheduled' };
        let when = next.state === 'draft' ? 'draft' : 'set';
        if (typeof args.when === 'string') {
          const applied = applyWhen(next, args, zone);
          next = applied.post;
          when = applied.when;
        }
        return finishPost(next, when, args.confirmed === true, agentsAsk(args) || reasks);
      }

      case 'copy_social_post': {
        const postId = String(args.postId ?? '');
        if (!state.posts.some((post) => post.id === postId)) throw new ToolError('No such post. Call list_social_posts.');
        const copy = await duplicatePost(postId);
        if (!copy) throw new ToolError('No such post. Call list_social_posts.');
        return { copied: true, post: describePost(copy), note: 'A draft copy with no time. Give it a time with update_social_post.' };
      }

      case 'delete_social_post': {
        const postId = String(args.postId ?? '');
        const existing = state.posts.find((post) => post.id === postId);
        if (!existing) throw new ToolError('No such post. Call list_social_posts.');
        if (args.confirmed !== true) return { deleted: false, needsConfirmation: 'Deleting needs the person to say yes. Ask them, then call again with confirmed: true.', post: describePost(existing) };
        await deletePost(postId);
        return { deleted: true };
      }

      case 'get_social_analytics': {
        const days = Math.max(1, Math.min(365, Number(args.days) || 28));
        const stats = await socialDb().stats.where('workspaceId').equals(state.workspace?.id ?? '').toArray();
        const to = Date.now();
        const from = to - days * DAY;
        const inRange = stats.filter((stat) => stat.postedAt >= from && stat.postedAt < to);
        const refreshed = (await socialDb().meta.get(`analyticsAt:${state.workspace?.id}`))?.value as number | undefined;
        return {
          refreshedAt: refreshed ? iso(refreshed) : null,
          note: stats.length === 0 ? 'No numbers yet. The person presses Refresh in Social > Analytics.' : undefined,
          days,
          totals: totals(stats, from, to),
          before: totals(stats, from - days * DAY, from),
          topPosts: rankPosts(inRange)
            .slice(0, 10)
            .map(({ stat, times }) => ({ network: stat.network, text: stat.text.slice(0, 200), postedAt: iso(stat.postedAt), views: stat.views, likes: stat.likes, comments: stat.comments, reposts: stat.reposts, againstAverage: Math.round(times * 10) / 10, url: stat.url })),
          bestTimes: bestTimes(stats, state.zone, to)
            .slice(0, 8)
            .map((time) => ({ weekday: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][time.weekday], hour: time.hour, posts: time.posts, middle: time.median })),
        };
      }

      default:
        throw new ToolError(`Unknown Social tool ${tool}`);
    }
  } finally {
    // A write may have changed what's due next.
    if (tool === 'schedule_social_post' || tool === 'update_social_post' || tool === 'delete_social_post') await refreshPort().catch(() => {});
  }
}

export { ToolError as SocialToolError };
