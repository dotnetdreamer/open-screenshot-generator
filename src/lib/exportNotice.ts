/**
 * What an export says when it is over: one toast for the whole run.
 *
 * Only one toast shows at a time (TOAST_LIMIT in hooks/use-toast.ts). A video
 * export that toasted after every file let the last file's "Video exported"
 * replace what an earlier file said about a font it went without, and the
 * image export's summary replaced the toast that said an artboard had not
 * been exported with "Export complete" and a Share button. So an export
 * collects what happened, file by file, and says all of it once at the end.
 */

/** One file an export wrote. */
export interface SavedFile {
  filename: string;
  /** Where it went, on desktop. A browser download has none. */
  path?: string;
}

/** An artboard the run went past without writing its file. */
export interface MissedArtboard {
  /** Its name on the canvas. */
  name: string;
  /** The language it was being exported in, when the run exports several. */
  language?: string;
  /** The generated size it was being exported at, when it was one. */
  size?: string;
  /** Its template pictures did not load (MissingPicturesError), rather than some other error. */
  pictures: boolean;
  /**
   * A picture stored on this device was gone from it, or unreadable
   * (LostPicturesError), so adding it again is the way out, not a connection.
   */
  lost?: 'gone' | 'unreadable';
}

export interface ExportRun {
  kind: 'image' | 'video';
  saved: SavedFile[];
  /** How many files the run set out to write. */
  total: number;
  /** The folder the files went to, when the run asked for one up front. */
  folder?: string | null;
  /** The font families the saved files went without (takeFontsLeftOut). */
  families: string[];
  /**
   * The saved files that went without them, by file name. Left out when the
   * run only knows that some file did, and the warning then covers them all.
   */
  fontless?: string[];
  /** The artboards it went past, in the order it reached them. */
  missed?: MissedArtboard[];
  ended: 'done' | 'cancelled' | 'failed';
  /** What went wrong, in words for the person, when the error had some. */
  failure?: string;
}

/** What an export run hands back to its caller. */
export interface ExportOutcome {
  saved: SavedFile[];
  /** ExportNotice.shortfall: set when files are missing that nobody chose to leave out. */
  shortfall?: string;
}

export interface ExportNotice {
  title: string;
  description?: string;
  destructive: boolean;
  /** Several images and nothing wrong: the moment to offer sharing them. */
  offerShare: boolean;
  /**
   * The notice in one line, when the run failed or went past an artboard:
   * files are missing that nobody chose to leave out. For a caller with no
   * toast to show, the CLI's headless bridge, which refuses such a run.
   */
  shortfall?: string;
}

const TITLES = {
  image: {
    one: 'Artboard exported',
    many: 'Export complete',
    stopped: 'Export stopped',
    cancelled: 'Export cancelled',
    failed: 'Export failed',
  },
  video: {
    one: 'Video exported',
    many: 'Videos exported',
    stopped: 'Video export stopped',
    cancelled: 'Video export cancelled',
    failed: 'Video export failed',
  },
} as const;

/** "Outfit", "Inter and Outfit", "Inter, Lilita One and Outfit". */
function listed(items: string[]): string {
  return items.length === 1 ? items[0] : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function withStop(sentence: string): string {
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

/**
 * "Outfit did not load", "Inter, Lilita One and Outfit did not load", or null
 * when nothing is missing. Every family is named: a count alone sent people
 * looking through the whole project for the fonts that went wrong.
 */
export function fontsDidNotLoad(families: string[]): string | null {
  return families.length === 0 ? null : `${listed(families)} did not load`;
}

/** `"Duel"`, or `"Duel" in German at iPad 13-inch` when the run makes several of it. */
function missedName(entry: MissedArtboard): string {
  return `"${entry.name}"${entry.language ? ` in ${entry.language}` : ''}${entry.size ? ` at ${entry.size}` : ''}`;
}

/**
 * The words a store upload uses for a file it rendered without a font:
 * `"Home" in de-DE has its text in a different font, because Outfit did not
 * load. Check your connection, then upload again.`
 */
export function uploadFontWarning(name: string, language: string | null | undefined, families: string[]): string {
  return `"${name}"${language ? ` in ${language}` : ''} has its text in a different font, because ${fontsDidNotLoad(families)}. Check your connection, then upload again.`;
}

/** The toast for a finished, stopped or failed export, or null when there is nothing to say. */
export function exportNotice(run: ExportRun): ExportNotice | null {
  const { kind, saved, total, ended } = run;
  const titles = TITLES[kind];
  const noun = kind === 'image' ? 'images' : 'videos';
  const missed = run.missed ?? [];
  // A file that was never written went without nothing.
  const fonts = saved.length > 0 ? fontsDidNotLoad(run.families) : null;
  const fontless = run.fontless ?? saved.map((file) => file.filename);
  const single = saved.length === 1 && total === 1;
  const where =
    saved.length === 0
      ? null
      : single
        ? saved[0].path
          ? `Saved to ${saved[0].path}`
          : `"${saved[0].filename}" has been downloaded.`
        : run.folder
          ? `${saved.length} of ${total} ${noun} saved to ${run.folder}`
          : `${saved.length} of ${total} ${noun} downloaded`;

  if (!fonts && missed.length === 0 && ended === 'done') {
    if (!where) return null;
    return { title: single ? titles.one : titles.many, description: where, destructive: false, offerShare: kind === 'image' && saved.length > 1 };
  }
  if (!fonts && missed.length === 0 && ended === 'cancelled') {
    return where
      ? { title: titles.stopped, description: where, destructive: true, offerShare: false }
      : { title: titles.cancelled, destructive: false, offerShare: false };
  }

  // A failure, a stop, an artboard gone past, a font that did not load, or
  // several of those. The title takes the first of them, the description the rest.
  const missedNames = missed.map(missedName);
  const title =
    ended === 'failed'
      ? titles.failed
      : ended === 'cancelled'
        ? where
          ? titles.stopped
          : titles.cancelled
        : missed.length === 1
          ? `${missedNames[0]} wasn't exported`
          : missed.length === 2
            ? `${missedNames[0]} and ${missedNames[1]} weren't exported`
            : missed.length > 2
              ? `${missed.length} ${noun} weren't exported`
              : fonts!;

  const sentences: string[] = [];
  if (ended === 'failed' && run.failure) sentences.push(withStop(run.failure));
  if (where) {
    const every = fontless.length >= saved.length;
    sentences.push(fonts && every ? `${where.replace(/\.$/, '')}, with the text in a different font.` : withStop(where));
    // Every one of them by name: a count sent people opening each file to
    // find the ones in the wrong font.
    if (fonts && !every) {
      sentences.push(`${listed(fontless.map((name) => `"${name}"`))} ${fontless.length === 1 ? 'has its' : 'have their'} text in a different font.`);
    }
  }
  // Named here when the title does not name them.
  const missedInTitle = ended === 'done' && missed.length > 0 && missed.length <= 2;
  if (missed.length > 0 && !missedInTitle) {
    sentences.push(`${listed(missedNames)} ${missed.length === 1 ? "wasn't" : "weren't"} exported.`);
  }
  const lostPictures = missed.filter((entry) => entry.pictures).map(missedName);
  if (lostPictures.length > 0) sentences.push(`Some pictures in ${listed(lostPictures)} did not load.`);
  // Pictures this device no longer has, or can't read: no connection brings those.
  const gone = missed.filter((entry) => entry.lost === 'gone').map(missedName);
  const unreadable = missed.filter((entry) => entry.lost === 'unreadable').map(missedName);
  if (gone.length > 0) sentences.push(`Some pictures in ${listed(gone)} are no longer on this device.`);
  if (unreadable.length > 0) sentences.push(`Some pictures in ${listed(unreadable)} can't be read.`);
  if (fonts && title !== fonts) sentences.push(`${fonts}.`);
  const addAgain = gone.length + unreadable.length > 0;
  if (fonts || lostPictures.length > 0) {
    sentences.push(addAgain ? 'Add the pictures again, check your connection, then export again.' : 'Check your connection, then export again.');
  } else if (addAgain) sentences.push('Add the pictures again, then export.');
  else if (missed.length > 0 || (ended === 'failed' && !run.failure)) sentences.push('Try the export again.');

  const description = sentences.join(' ');
  const short = ended === 'failed' || missed.length > 0;
  return {
    title,
    description,
    destructive: true,
    offerShare: false,
    ...(short ? { shortfall: title === titles.failed ? description : `${title}. ${description}` } : {}),
  };
}
