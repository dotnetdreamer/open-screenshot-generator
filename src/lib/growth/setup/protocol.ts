// What the editor sends the Growth browser's driver (driver.ts) and what
// comes back. A control is named by the number the driver gave it in the
// last outline of the page (`ref`).

/**
 * The control as the app judged it, from `describe`. The driver acts only
 * while the control still matches, checked in the same moment it acts, so a
 * page that relabels a control after the user said yes gets nothing pressed.
 */
export interface Expected {
  name: string;
  role: string;
  /** A link's address. */
  href?: string | null;
  /** The title of the dialog around the control, null for none. The policy reads it, so it is checked too. */
  dialog?: string | null;
  /** The page the control was judged on (`ControlDescription.doc`). Numbers start again on every page. */
  doc?: string;
  /** The page's address then, and its frame's: a single-page console changes it without a new page. */
  url?: string;
}

export type DriverCommand =
  | { cmd: 'ping' }
  /**
   * `hold` (the Social setup): from now on this page puts a mark in place of
   * every key and token in what it gives out, and hands the values over in
   * `held` (credentials.ts).
   */
  | { cmd: 'snapshot'; max?: number; hold?: boolean }
  | { cmd: 'describe'; ref: number }
  | { cmd: 'click'; ref: number; expect?: Expected }
  | { cmd: 'type'; ref: number; text: string; expect?: Expected }
  /**
   * `preview` finds the option without choosing it, and says the value it
   * sets. `exact` takes only the option with exactly that text, and with
   * `value`, only while it still sets that value.
   */
  | { cmd: 'pick'; ref: number; option: string; preview?: boolean; exact?: boolean; value?: string; expect?: Expected }
  | { cmd: 'scroll'; to?: 'up' | 'down' | 'top' | 'bottom' }
  | { cmd: 'point'; ref: number; note?: string }
  | { cmd: 'clear' }
  | { cmd: 'copied'; hold?: boolean }
  /**
   * Before a picture of the page: where every key, token and private key the
   * page shows is, every password, code or card box, and every part of the
   * page the driver can't read (a frame from another site), for the picture
   * to be covered there (growth_browser.rs paints the covers into it; nothing
   * is drawn on the page). From then on the page is watched for scrolling.
   * `check` measures nothing and says whether the page has drawn two frames
   * since; with `again`, the count starts over. `recheck` measures again and
   * says whether the page scrolled since `cover`.
   */
  | { cmd: 'cover'; check?: boolean; again?: boolean }
  | { cmd: 'recheck' }
  | { cmd: 'uncover' };

export interface CoverBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CoverAnswer {
  ok: boolean;
  /** How many boxes there are to cover. */
  covered: number;
  /** The page has drawn two frames since `cover` (or `check` with `again`): it is on screen, and a picture taken now shows the page as measured. */
  painted: boolean;
  /** Where to cover, in CSS pixels from the top left of the page's view. `cover` and `recheck` say. */
  boxes?: CoverBox[];
  /** The width and height of the page's view in CSS pixels, to scale the boxes to the picture. */
  width?: number;
  height?: number;
  /** Something to cover is moving (an animation on it or around it), so where it is now won't hold. */
  moving?: boolean;
  /** `recheck`: the page or a part of it scrolled, or the view changed size, since `cover`. */
  changed?: boolean;
}

export interface PingAnswer {
  url: string;
  title: string;
  ready: DocumentReadyState;
  /** How long since the page last changed. */
  quietMs: number;
  /** Requests the page has under way. */
  pending: number;
}

export interface PageSnapshot {
  url: string;
  title: string;
  /** The outline the assistant reads: headings, text, and numbered controls. */
  text: string;
  /** A sign-in form is on the page. */
  signIn: boolean;
  /** A dialog is open, and the outline shows only the dialog. */
  dialog: boolean;
  /** The outline stops before the end of the page. */
  cut: boolean;
  /** In hold mode: the value behind each credential mark this page has given out, by the mark's id. */
  held?: Record<string, string>;
}

export interface ActionAnswer {
  ok: boolean;
  error?: string;
  name?: string;
  picked?: string;
  /** The value the picked option sets. */
  value?: string;
}

export interface ControlDescription {
  ok: boolean;
  error?: string;
  role?: string;
  name?: string;
  disabled?: boolean;
  shown?: boolean;
  href?: string | null;
  inDialog?: boolean;
  /** The title of the dialog the control sits in, empty when it has none. */
  dialog?: string | null;
  /** Which page this is: the driver's own id for the document. */
  doc?: string;
  /** The page's address, and the frame's when the control is in one. */
  url?: string;
}

export interface CopiedAnswer {
  texts: string[];
  /** In hold mode, as PageSnapshot.held. */
  held?: Record<string, string>;
}
