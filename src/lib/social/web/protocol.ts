// What the app asks of Social's windows on the networks' sites
// (social_web.rs): what to read on the page (reader.ts, which changes
// nothing), and what to do there through the browser's own input.

/** What to read. */
export type ReadQuery =
  /** Where the page is and what it shows. */
  | { q: 'state' }
  /** Where something to press is, in the page's own pixels. */
  | { q: 'box'; target: BoxTarget; id?: string }
  /** The posts on the page. */
  | { q: 'articles' }
  /** Where the post box's own file box is, as an address the browser can find again. */
  | { q: 'file-box' }
  /** A profile page's name, picture and followers. */
  | { q: 'profile'; handle: string }
  /** The signed-in account, from the side menu. */
  | { q: 'me' }
  /** For developers, when X changes its page: the test ids and roles on it. */
  | { q: 'markers' }
  /** For developers: what can be typed in, pressed or followed inside `root`, with its attributes. */
  | { q: 'outline'; root?: string }
  /** For developers: the HTML of the first element `root` finds, cut short. */
  | { q: 'html'; root: string };

export type BoxTarget = 'editor' | 'post' | 'reply' | 'repost' | 'repost-confirm';

export interface PageState {
  url: string;
  ready: string;
  /** visible or hidden: a page the engine thinks no one sees may hold its work back. */
  visibility: string;
  /** The engine says it's driven by automation (navigator.webdriver). Never true in the app. */
  automated: boolean;
  /** true when the page shows an account, false on a sign-in page, null while it can't tell. */
  signedIn: boolean | null;
  handle: string;
  /** X locked the account or wants a check before it can be used. */
  locked: boolean;
  /** A post box is on the page. */
  composer: boolean;
  /** It is in a window over the page (X's compose or reply window), not the page's own. */
  inDialog: boolean;
  /** The words in it. */
  text: string;
  postButton: 'enabled' | 'disabled' | null;
  /** Pictures and videos in the post box. */
  attached: number;
  uploading: boolean;
  alerts: string[];
  /** X's last toast, with the id and address of the post its link goes to ("Your post was sent. View"). */
  toast: { text: string; status: string; href: string } | null;
  width: number;
  height: number;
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
  pinned: boolean;
  thumb?: string;
}

export interface PageProfile {
  found: boolean;
  name: string;
  avatar?: string;
  followers?: number;
}

export interface PageMe {
  handle: string;
  name: string;
  avatar?: string;
}

/** One thing done through the browser's own input. Coordinates are the page's pixels. */
export type WebAction =
  | { do: 'click'; x: number; y: number }
  /** Words, as typed: what a keyboard or a paste puts in. A new line is Enter. */
  | { do: 'text'; text: string }
  | { do: 'key'; key: 'enter' | 'select-all' | 'backspace' | 'escape' }
  /** Files for the file box matching `selector`, from where the app staged them. */
  | { do: 'files'; selector: string; paths: string[] }
  | { do: 'wheel'; x: number; y: number; dy: number }
  | { do: 'pause'; ms: number };

/** Whether the window's sign-in is there, from its cookies, without reading the page. */
export interface SignedIn {
  signedIn: boolean;
  userId: string;
}
