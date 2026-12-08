/**
 * What to tell the user when a render's files arrived under other names than
 * the export reported: the fix line of `osg render`'s and `osg video`'s "never
 * arrived" error.
 */

const ISSUES = 'https://github.com/dotnetdreamer/open-screenshot-generator/issues';

/**
 * A download the browser has not finished. Chrome and Edge write into
 * "name.crdownload" ("Unconfirmed 123.crdownload" before the name is settled)
 * and rename it when the last byte is in; Firefox writes "name.part".
 */
export function isPartialDownload(name: string): boolean {
  return /\.(crdownload|part)$/i.test(name);
}

/** "name (1).png" back to "name.png": a browser numbers a name the folder already holds. */
function unnumbered(name: string): string {
  return name.replace(/ \(\d+\)(?=\.[^.]*$|$)/, '');
}

/**
 * The fix for files that arrived while the asked-for ones never did. They come
 * in three kinds. A download the browser had not finished when osg stopped
 * waiting needs a longer wait, and nothing about its name is wrong yet. A
 * browser that numbers a name the output folder already holds saves "name
 * (1).png" beside it, and a clean folder ends that. (Chrome, driven the way the
 * CLI drives it, wrote over the old file instead in December 2026; another
 * browser may not.) Any other name is the browser spelling a name another way
 * than the editor did (src/lib/fileNames.ts). Those files are whole, but
 * nothing the user does makes the names match, so it asks for a report.
 */
export function unaskedFilesFix(missing: string[], unexpected: string[], timeoutSeconds: number): string {
  const asked = new Set(missing);
  const partial = unexpected.filter(isPartialDownload);
  const whole = unexpected.filter((name) => !isPartialDownload(name));
  const numbered = whole.filter((name) => unnumbered(name) !== name && asked.has(unnumbered(name)));
  const renamed = whole.filter((name) => !numbered.includes(name));
  const fixes: string[] = [];
  if (partial.length) {
    fixes.push(
      `The browser had not finished saving ${partial.join(', ')} when osg stopped waiting. ` +
        `Raise --timeout above ${timeoutSeconds}s.`
    );
  }
  if (numbered.length) {
    fixes.push(
      `The browser saved ${numbered.join(', ')} beside files of the same name that were already there. ` +
        'Clear the output directory, or render into a fresh --out.'
    );
  }
  if (renamed.length) {
    fixes.push(
      `The browser saved ${renamed.join(', ')} under names the export did not report. ` +
        `The files are whole, but osg looks for the reported names. Please report this at ${ISSUES} with these names.`
    );
  }
  return fixes.join(' ');
}
