// What the app asks of Social's windows on the networks' sites
// (social_web.rs): what to read on the page (reader.ts, which changes
// nothing), and what to do there through the browser's own input. The reader
// knows which site it is on from the page's address, so a question means the
// same on every site, and each site's reader answers it its own way.

/** What to read. */
export type ReadQuery =
  /** Where the page is and what it shows. */
  | { q: 'state' }
  /** Where something to press is, in the page's own pixels. */
  | { q: 'box'; target: BoxTarget; id?: string; name?: string }
  /** The posts on the page. */
  | { q: 'articles' }
  /** Where the post box's own file box is, as an address the browser can find again. */
  | { q: 'file-box' }
  /** A profile page's name, picture and followers. */
  | { q: 'profile'; handle: string }
  /** The signed-in account, from the page's menus. */
  | { q: 'me' }
  /** Pinterest's boards, from the board picker on the page. */
  | { q: 'boards' }
  /** For developers, when a site changes its page: the test ids and roles on it. */
  | { q: 'markers' }
  /** For developers: what can be typed in, pressed or followed inside `root`, with its attributes. */
  | { q: 'outline'; root?: string }
  /** For developers: the HTML of the first element `root` finds, cut short. */
  | { q: 'html'; root: string }
  /** For developers: the elements around the smallest one whose words hold `text`, from it up to the page. */
  | { q: 'probe'; text: string }
  /** For developers: every link inside `root` (or the page), with where it goes and what it says. */
  | { q: 'links'; root?: string; match?: string };

/**
 * Something to press. Each site's reader knows the ones its flow uses:
 * - editor, post: the post box and its Post (or Share, Publish) button
 * - start: what opens the post box (Facebook's "What's on your mind?", LinkedIn's Start a post)
 * - next: Next in a post window of several steps (Instagram, YouTube, LinkedIn's media editor)
 * - media: what opens the post window's own file box (LinkedIn's Add media)
 * - close, discard: closing a post window, and leaving its draft behind
 * - remove-media: taking a picture out of the post box
 * - reply, repost, repost-confirm: X's buttons on a post (`id` names the post)
 * - comment-editor, comment-post: the comment box under a post and its button (LinkedIn)
 * - option: an item in an open list, by its words (`name`), such as a Pinterest board
 * - setting: a site's own control for a post setting (`name` says which)
 */
export type BoxTarget =
  | 'editor'
  | 'post'
  | 'start'
  | 'next'
  | 'media'
  | 'close'
  | 'discard'
  | 'remove-media'
  | 'reply'
  | 'repost'
  | 'repost-confirm'
  | 'comment-editor'
  | 'comment-post'
  | 'option'
  | 'setting'
  | 'title'
  | 'description'
  | 'link'
  | 'board'
  /** Facebook: the date link at the top of the post the page lists at `id` (its aria-posinset), which Facebook fills in on hover. */
  | 'permalink';

export interface PageState {
  url: string;
  /**
   * When the document the reader read began (performance.timeOrigin). A
   * navigation makes a new document with a later one, so a page that has one
   * later than the page before is the new page, not the old one still showing.
   */
  since?: number;
  ready: string;
  /** visible or hidden: a page the engine thinks no one sees may hold its work back. */
  visibility: string;
  /** The engine says it's driven by automation (navigator.webdriver). Never true in the app. */
  automated: boolean;
  /** true when the page shows an account, false on a sign-in page, null while it can't tell. */
  signedIn: boolean | null;
  handle: string;
  /** The site locked the account or wants a check before it can be used. */
  locked: boolean;
  /** A post box is on the page. */
  composer: boolean;
  /** It is in a window over the page (a compose or reply window), not the page's own. */
  inDialog: boolean;
  /** The words in it. */
  text: string;
  postButton: 'enabled' | 'disabled' | null;
  /** Pictures and videos in the post box. */
  attached: number;
  uploading: boolean;
  alerts: string[];
  /**
   * The site's last toast, with the id and address of the post its link goes
   * to ("Your post was sent. View"). `linked` when it holds a link of any kind,
   * even one the reader can't follow to a post: a toast that offers to take
   * the person somewhere is the site telling them about something it did,
   * never its words of refusal (X's "Your post was sent. View" has shown no
   * address in its link).
   */
  toast: { text: string; status: string; href: string; linked?: boolean } | null;
  width: number;
  height: number;
  /** Where a post window of several steps is, in the site reader's own words ('caption', 'media', 'details'...). */
  step?: string;
  /**
   * What tells one step of that window from the next where the reader names
   * several alike (Instagram's crop and edit steps are both 'media'): its
   * heading's words. A flow presses Next once a step.
   */
  stepKey?: string;
  /** That window's Next (or Done) button. */
  nextButton?: 'enabled' | 'disabled' | null;
  /** A question the site put over the post window (Facebook's "Save this post as a draft?"). */
  asking?: boolean;
  /**
   * Something of the site's that the flow doesn't know shows in front of the
   * post window (a dialog that isn't the question `asking` names): nothing
   * is pressed under it, and the post stops.
   */
  blocked?: boolean;
  /** How far an upload is, from 0 to 1, when the site shows it. */
  progress?: number;
  /** What the site's own controls for a post's settings say now, by name (YouTube's visibility, TikTok's who can watch). */
  settings?: Record<string, string>;
  /**
   * The page shows the site's own sign that more is loading: X's spinner
   * below its list (reader/x.ts), elsewhere a progress bar or a box the page
   * marks busy or loading (reader/common.ts loadingShown).
   */
  loadingMore?: boolean;
  /**
   * The page is as far down as the wheel can take it: the document, and any
   * box that scrolls on its own under the middle of the window (a site that
   * keeps its list in one). A scroll that brings no more posts says a list
   * ended only then, and only with nothing over the page (`covered`) and
   * nothing loading (`loadingMore`).
   */
  atBottom?: boolean;
  /**
   * A dialog shows over the page (a cookie notice, a prompt), which keeps the
   * scroll from moving the page under it: Threads shows one to a new visitor
   * and reports its page at its bottom all the while.
   */
  covered?: boolean;
  /**
   * How many menus the page shows open (X: its Repost menu is one). A flow
   * that presses a menu's item opens the menu itself, on a page that showed
   * none before, so the one that shows after is the one it opened.
   */
  menus?: number;
}

export interface Box {
  found: boolean;
  /** The middle, in the page's pixels from its top left corner. */
  x: number;
  y: number;
  width: number;
  height: number;
  inView: boolean;
  /** Nothing covers its middle, so a click there lands on it. */
  clear: boolean;
}

export interface PageArticle {
  id: string;
  /** Who posted it, from the link of its time. */
  handle: string;
  text: string;
  /** The real addresses of its links. */
  links: string[];
  postedAt: number;
  replies: number;
  reposts: number;
  likes: number;
  views?: number;
  /** The signed-in account reposted it. */
  reposted: boolean;
  /**
   * X: its Repost button is marked as one that reposts (not Undo repost), so
   * the first item of the menu it opens is Repost. Unset where the page
   * doesn't mark it.
   */
  repostable?: boolean;
  pinned: boolean;
  thumb?: string;
  /** Its own address, when the page gives one. */
  url?: string;
  /** Its place in the page's list where the page numbers its posts (Facebook's aria-posinset): the same before and after its address fills in. */
  place?: string;
  /** On a post's own page: the page has drawn the post, so words it shows none of are none, not words still loading. */
  drawn?: boolean;
  /** On a post's own page, for a site whose posts have a title apart from their words (a Pin): its title. */
  title?: string;
  /**
   * Where the page drew it when it was read, in the window's pixels from its
   * top: above the window when `bottom` is 0 or less. A list reader (ListSeen)
   * tells a post scrolled out of sight from one the page took away by it.
   */
  top?: number;
  bottom?: number;
}

export interface PageProfile {
  found: boolean;
  name: string;
  avatar?: string;
  followers?: number;
  /** The handle the page shows, when it shows one (YouTube's @handle). */
  handle?: string;
}

export interface PageMe {
  handle: string;
  name: string;
  avatar?: string;
  /** The account's own address on the site. */
  url?: string;
}

/** One thing done through the browser's own input. Coordinates are the page's pixels. */
export type WebAction =
  | { do: 'click'; x: number; y: number }
  /** The pointer moved over a spot without pressing: some sites fill a link in only then (Facebook's post dates). */
  | { do: 'hover'; x: number; y: number }
  /** Words, as typed: what a keyboard or a paste puts in. A new line is Enter. */
  | { do: 'text'; text: string }
  | { do: 'key'; key: 'enter' | 'select-all' | 'backspace' | 'escape' | 'tab' }
  /** Files for the file box matching `selector`, from where the app staged them. */
  | { do: 'files'; selector: string; paths: string[] }
  | { do: 'wheel'; x: number; y: number; dy: number }
  | { do: 'pause'; ms: number };

/** Whether the window's sign-in is there, from its cookies, without reading the page. */
export interface SignedIn {
  signedIn: boolean;
  userId: string;
}
