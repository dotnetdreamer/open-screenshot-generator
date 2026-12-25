/**
 * The names exported files are saved under.
 *
 * A browser does not keep every download name it is given. Chrome and Edge
 * turn reserved punctuation, control characters and invisible formatting
 * characters into "_" (the joiners inside a family emoji too), and "~" in a
 * short name; they drop a leading dot, put "_" before a Windows device name
 * such as "con", and cancel a download whose name is longer than the disk
 * takes. That was measured through the CLI's own download path in December
 * 2026.
 *
 * The export used to report the name it asked for, so its notice and the CLI
 * named files that were not on disk. A name is now spelled here once, before
 * it is saved, and that one spelling is saved, reported and looked for. Every
 * rule only turns a character into "_", so a name spelled here comes back
 * unchanged from the browser, and from a second pass through here.
 */

/** What a browser or Windows changes anywhere in a name. */
const UNSAFE = /[\\/:*?"<>|~]|[\p{Cc}\p{Cf}\p{Cs}]|\p{Noncharacter_Code_Point}/gu;

/** Names Windows keeps for devices, with or without an extension. */
const DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9]|clock\$)(\.|$)|^(desktop\.ini|thumbs\.db)$/i;

/**
 * The most an artboard's name takes up in a file name, in UTF-8 bytes. The
 * rest of the name (language, number, device, size, extension) stays under
 * about 90, so the whole stays under the 255 a file system allows, with room
 * left for the folder on Windows.
 */
const BOARD_NAME_BYTES = 120;

/** A file name as a browser download and a desktop write both keep it. */
export function sanitizeFileName(fileName: string): string {
  const name = fileName
    .replace(UNSAFE, '_')
    // Whitespace or a dot at either end: Windows drops it, Chrome swaps it for "_".
    .replace(/^[\s.]+|[\s.]+$/g, (run) => '_'.repeat(run.length));
  return DEVICE_NAME.test(name) ? `_${name}` : name;
}

/**
 * A file name as the desktop app's Save dialog offers it: spelled as above,
 * except that one dot at the start stays. A browser download can't keep that
 * dot, but a desktop app can save a dotfile, and some files have to be one:
 * the store readiness answers go in ".app-review-readiness.json", the name the
 * playbook's guard reads (StoreComplianceReadiness.tsx). The web saves that
 * file without the dot and tells the user to add it back.
 */
export function dialogFileName(fileName: string): string {
  const name = sanitizeFileName(fileName);
  return /^\.[^.\s]/.test(fileName) && name.startsWith('_') ? `.${name.slice(1)}` : name;
}

/**
 * A name no other file of this export has in the same folder: `fileName`, or
 * the same with "_2", "_3" before the extension when it is taken. The desktop
 * app writes over a file of the same name without a word, so two pictures with
 * one name left one picture. `taken` is the run's own list, which this adds
 * to; a file from an earlier export is still replaced. Windows and macOS read
 * "Home.png" and "home.png" as one file, so case does not tell two apart.
 */
export function nameNotTaken(fileName: string, taken: Set<string>, folder = ''): string {
  const key = (name: string) => `${folder}/${name}`.toLowerCase();
  const dot = fileName.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [fileName.slice(0, dot), fileName.slice(dot)] : [fileName, ''];
  let name = fileName;
  for (let n = 2; taken.has(key(name)); n += 1) name = `${stem}_${n}${ext}`;
  taken.add(key(name));
  return name;
}

/**
 * An artboard's name as the names of its exported files spell it: spaces as
 * "_", nothing a browser would change, and no longer than BOARD_NAME_BYTES.
 * `osg manifest` finds a file's artboard by this same spelling.
 */
export function boardFileToken(name: string): string {
  const spelled = name.replace(/\s+/g, '_').replace(UNSAFE, '_');
  const encoder = new TextEncoder();
  if (encoder.encode(spelled).length <= BOARD_NAME_BYTES) return spelled;
  let used = 0;
  let kept = '';
  // By code point, so no character is cut in half.
  for (const char of spelled) {
    used += encoder.encode(char).length;
    if (used > BOARD_NAME_BYTES) break;
    kept += char;
  }
  return kept;
}
