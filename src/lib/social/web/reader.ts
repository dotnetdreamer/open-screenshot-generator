/**
 * Reads a network's page for Social's windows on the networks' sites
 * (social_web.rs), and never changes it: no element, attribute, global or
 * function of the page is touched. On Windows it runs in a script world of
 * its own, which shares the page's elements but none of its scripts, so the
 * site's code can't see it at all. Everything the app does in the page (a
 * click, the words, the files) goes in through the browser's own input, as a
 * person's would.
 *
 * It knows which site it is on from the page's address and hands each
 * question to that site's reader (reader/x.ts, reader/facebook.ts and the
 * rest). A page it doesn't know, such as a sign-in provider's, answers only
 * where it is. When a site changes, the outline, markers, html, probe and
 * links questions show what the page has now.
 *
 * Bundled to src-tauri/social-web/reader.js by `npm run build:social-web` as
 * `osgReader`, which Rust wraps in a function of its own, so even run in the
 * page's world it leaves nothing behind.
 */

import type { Box, BoxTarget, PageArticle, PageMe, PageProfile, PageState, ReadQuery } from './protocol';
import { atBottom, boxOf, dialogs, html, links, loadingShown, markers, outline, plainState, probe } from './reader/common';
import * as facebook from './reader/facebook';
import * as linkedin from './reader/linkedin';
import * as meta from './reader/meta';
import * as pinterest from './reader/pinterest';
import * as tiktok from './reader/tiktok';
import * as x from './reader/x';
import * as youtube from './reader/youtube';

export { countIn, shortCount } from './reader/common';
export { nameInTitle, statusOf, timeOfId, viewsIn } from './reader/x';

interface SiteReader {
  state(): PageState;
  box(target: BoxTarget, id?: string, name?: string): Box;
  articles?(): PageArticle[];
  fileBox?(): { selector: string };
  profile?(handle: string): PageProfile;
  me?(): PageMe;
  boards?(): Array<{ id: string; name: string }>;
}

const READERS: Record<string, SiteReader> = {
  x: { state: x.state, box: x.box, articles: x.articles, fileBox: x.fileBox, profile: x.profile, me: x.me },
  linkedin: { state: linkedin.state, box: linkedin.box, articles: linkedin.posts, fileBox: linkedin.fileBox, profile: linkedin.profile },
  facebook: { state: facebook.state, box: facebook.box, articles: facebook.articles, fileBox: facebook.fileBox, profile: facebook.profile, me: facebook.me },
  instagram: { state: () => meta.state('instagram'), box: (target) => meta.box('instagram', target), articles: () => meta.posts('instagram'), fileBox: meta.fileBox, profile: (handle) => meta.profile('instagram', handle) },
  threads: { state: () => meta.state('threads'), box: (target) => meta.box('threads', target), articles: () => meta.posts('threads'), fileBox: meta.fileBox, profile: (handle) => meta.profile('threads', handle) },
  tiktok: { state: tiktok.state, box: tiktok.box, articles: tiktok.articles, fileBox: tiktok.fileBox, profile: tiktok.profile, me: tiktok.me },
  youtube: { state: youtube.state, box: youtube.box, articles: youtube.articles, fileBox: youtube.fileBox, profile: youtube.profile, me: youtube.me },
  pinterest: { state: pinterest.state, box: pinterest.box, articles: pinterest.articles, fileBox: pinterest.fileBox, profile: pinterest.profile, me: pinterest.me, boards: pinterest.boards },
};

/** Which network's site a page is on, from its host. */
export function siteOf(host: string): string | null {
  const name = host.toLowerCase().replace(/\.$/, '');
  const on = (domain: string) => name === domain || name.endsWith(`.${domain}`);
  if (on('x.com') || on('twitter.com')) return 'x';
  if (on('linkedin.com')) return 'linkedin';
  if (on('facebook.com')) return 'facebook';
  if (on('instagram.com')) return 'instagram';
  if (on('threads.com') || on('threads.net')) return 'threads';
  if (on('tiktok.com')) return 'tiktok';
  if (on('youtube.com')) return 'youtube';
  if (/(^|\.)pinterest\.[a-z.]+$/.test(name)) return 'pinterest';
  return null;
}

/**
 * The page's state, whichever site's reader answers: when this page began,
 * which tells the page loaded for a step from the one before it
 * (PageState.since); whether it is scrolled to its end with nothing over it
 * (atBottom, covered); and whether it shows it is loading more, by the site's
 * own reader where it knows (X) or by the page's own marks.
 */
function stateOf(reader: SiteReader | null): PageState {
  const state = reader ? reader.state() : plainState();
  return { ...state, since: performance.timeOrigin, atBottom: atBottom(), covered: dialogs().length > 0, loadingMore: state.loadingMore ?? loadingShown() };
}

export function read(query: ReadQuery): unknown {
  switch (query.q) {
    case 'markers':
      return markers();
    case 'outline':
      return outline(query.root);
    case 'html':
      return html(query.root);
    case 'probe':
      return probe(query.text);
    case 'links':
      return links(query.root, query.match);
    default:
      break;
  }
  const site = siteOf(location.hostname);
  const reader = site ? READERS[site] : null;
  switch (query.q) {
    case 'state':
      return stateOf(reader);
    case 'box':
      return reader ? reader.box(query.target, query.id, query.name) : boxOf(null);
    case 'articles':
      return reader?.articles?.() ?? [];
    case 'file-box':
      // With the page as it is in this same read: what the post box holds while its file box is found (site.ts putFiles).
      return { ...(reader?.fileBox?.() ?? { selector: '' }), state: stateOf(reader) };
    case 'profile':
      return reader?.profile?.(query.handle) ?? { found: false, name: '' };
    case 'me':
      return reader?.me?.() ?? { handle: '', name: '' };
    case 'boards':
      return reader?.boards?.() ?? [];
    default:
      return null;
  }
}
