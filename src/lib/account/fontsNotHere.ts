// The imported fonts a project uses that this device hasn't got.
//
// A text layer names its font by family, and a family with no font on this
// device is usually one of the app's own. So once a project opens without one
// of its imported fonts (the download failed, or the copy it came from hadn't
// got it), the document alone can't tell that the family was an imported font.
// This record can. A cloud save reads it and lists the font as one the copy is
// without (src/lib/cloud/index.ts), the way it lists a picture this device
// lacks, so the save and a share link warn about it.
//
// Kept apart from the project row, keyed by the local project id, for the
// reason src/lib/cloud/links.ts gives: the editor rewrites that row from four
// fields on every edit, so a fifth would not last. fontsNotHereDb.ts says why
// it's a database of its own.

import { fontsNotHereTable, type FontsNotHereRow } from './fontsNotHereDb';
import type { BundledFontMeta } from './types';

/**
 * Remember the fonts a project came to this device without, or forget the
 * record when it came with every one. Never throws.
 */
export async function rememberFontsNotHere(projectId: string, fonts: BundledFontMeta[]): Promise<void> {
  try {
    if (fonts.length) await fontsNotHereTable().put({ projectId, fonts });
    else await fontsNotHereTable().delete(projectId);
  } catch (error) {
    // The save then says nothing about these fonts, as it did before the record.
    console.error('Could not remember which fonts this project came without', error);
  }
}

/**
 * The remembered fonts the project still uses and this device still hasn't
 * got, one per family. A family that has a font here now, from Try again or an
 * import by hand, is left out. Never throws.
 */
export async function fontsNotHere(
  projectId: string,
  familiesUsed: string[],
  familiesHere: string[]
): Promise<BundledFontMeta[]> {
  let row: FontsNotHereRow | undefined;
  try {
    row = await fontsNotHereTable().get(projectId);
  } catch {
    return [];
  }
  const used = new Set(familiesUsed.map((family) => family.trim().toLowerCase()));
  const seen = new Set(familiesHere.map((family) => family.trim().toLowerCase()));
  const fonts: BundledFontMeta[] = [];
  for (const meta of row?.fonts ?? []) {
    const family = typeof meta?.family === 'string' ? meta.family.trim().toLowerCase() : '';
    if (!family || !meta.id || !used.has(family) || seen.has(family)) continue;
    seen.add(family);
    fonts.push(meta);
  }
  return fonts;
}

/** Forget the record, because the project is deleted. Never throws. */
export async function forgetFontsNotHere(projectId: string): Promise<void> {
  try {
    await fontsNotHereTable().delete(projectId);
  } catch {
    // Unreachable table: the row names a project that no longer exists, and
    // nothing reads it without that project.
  }
}
