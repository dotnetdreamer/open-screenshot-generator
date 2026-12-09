/**
 * Which of Google Fonts' answers the font cache keeps (launch.ts): a
 * stylesheet from fonts.googleapis.com or a font file from fonts.gstatic.com
 * (text/css and font/woff2, measured), nothing else. Errors were kept too,
 * and a kept answer is every later run's: after one 503 for the stylesheet,
 * each warm asked Google for nothing and said it was done, with no faces.
 * An entry kept before this is asked for again unless it passes too.
 */
export function worthKeeping(url: string, status: number, contentType: string): boolean {
  if (status < 200 || status > 299) return false;
  let host = '';
  try {
    host = new URL(url).host;
  } catch {
    return false;
  }
  const type = contentType.toLowerCase();
  if (host === 'fonts.googleapis.com') return type.startsWith('text/css');
  if (host === 'fonts.gstatic.com') return type.startsWith('font/');
  return false;
}
