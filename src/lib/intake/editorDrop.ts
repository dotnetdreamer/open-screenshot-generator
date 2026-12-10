/**
 * Files dropped anywhere on the editor: what each one is, and the one toast
 * that reports the drop.
 *
 * Each kind goes where its own button already puts it. A project file opens
 * the way Import project opens it, a font joins the font list the way the
 * font picker's import does, and pictures, videos and sounds become layers on
 * the artboard. The kinds come from the accept lists those buttons give their
 * file pickers, so the drop takes the same files the pickers offer.
 */

import { AUDIO_ACCEPT, VIDEO_ACCEPT } from '@/lib/mediaStore';
import { FONT_FILE_ACCEPT } from '@/services/customFonts';
import { looksLikeImage } from './intakeFiles';

/** What the Import project picker takes. */
export const PROJECT_FILE_ACCEPT = '.json';

/**
 * - `image`: a picture that can be a screenshot, so it may fill a device frame.
 * - `vector`: an SVG, which is never a screenshot and always becomes an image layer.
 */
export type DroppedFileKind = 'project' | 'font' | 'image' | 'vector' | 'video' | 'sound';

/**
 * Whether a file matches an `<input accept>` list: an extension (".mp4"), a
 * MIME type ("video/mp4") or a family ("audio/*"), case aside.
 */
export function matchesAccept(file: { name: string; type: string }, accept: string): boolean {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return accept
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .some((entry) => {
      if (entry.startsWith('.')) return name.endsWith(entry);
      if (entry.endsWith('/*')) return type.startsWith(entry.slice(0, -1));
      return type === entry;
    });
}

/** What a dropped file is, or null for a kind the editor does not use. */
export function droppedFileKind(file: File): DroppedFileKind | null {
  if (matchesAccept(file, PROJECT_FILE_ACCEPT)) return 'project';
  if (matchesAccept(file, FONT_FILE_ACCEPT)) return 'font';
  if (matchesAccept(file, 'image/svg+xml,.svg')) return 'vector';
  if (looksLikeImage(file)) return 'image';
  // Before sound, so a .webm is read as a video whatever type it was given.
  // A .webm can also hold sound alone, so the drop checks for a picture
  // before it makes a video layer.
  if (matchesAccept(file, VIDEO_ACCEPT)) return 'video';
  if (matchesAccept(file, AUDIO_ACCEPT)) return 'sound';
  return null;
}

/**
 * Whether a drop has a project file in it. Only the files dropped loose
 * count, as in keepEditorDrop: a folder's own files are not in `files`.
 */
export function dropHasProjectFile(dataTransfer: { files?: ArrayLike<File> | null }): boolean {
  return Array.from(dataTransfer.files ?? []).some((file) => matchesAccept(file, PROJECT_FILE_ACCEPT));
}

/**
 * Which files of a drop the editor reads (collectDroppedFiles). A loose file
 * is kept whatever it is, so the toast can name one the editor does not use.
 * Inside a dropped folder only pictures, videos, sounds and fonts count. A
 * simulator's export folder holds a metadata .json beside its screenshots,
 * and read as a project file it would stop the screenshots from being placed.
 */
export function keepEditorDrop(file: File, inFolder: boolean): boolean {
  if (!inFolder) return true;
  const kind = droppedFileKind(file);
  return kind !== null && kind !== 'project';
}

/**
 * The box a dropped video gets: its own shape, at most 60% of the artboard
 * either way. A video that did not say its size gets the palette's portrait
 * box.
 */
export function videoLayerSize(
  video: { width: number; height: number },
  board: { width: number; height: number }
): { width: number; height: number } {
  if (!(video.width > 0 && video.height > 0)) return { width: 500, height: 900 };
  const scale = Math.min((board.width * 0.6) / video.width, (board.height * 0.6) / video.height);
  return { width: Math.round(video.width * scale), height: Math.round(video.height * scale) };
}

/** What one drop did, for its toast. */
export interface DropReport {
  /** Screenshots that went into device frames. */
  framed: number;
  /** Layers added to `artboardName`, by kind. */
  images: number;
  videos: number;
  sounds: number;
  artboardName: string;
  /** Families now in the font list. */
  fonts: string[];
  /** Files of a kind the editor uses that could not be read, with the reason when one is known. */
  unreadable: { name: string; reason?: string }[];
  /** Files of a kind the editor does not use. */
  unsupported: string[];
}

export interface DropToast {
  title: string;
  description?: string;
  variant?: 'destructive';
}

function count(n: number, one: string): string {
  return `${n} ${one}${n === 1 ? '' : 's'}`;
}

/** "a", "a and b", "a, b and c". */
function listOf(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Up to three file names, then how many more. */
function fileNames(names: string[]): string {
  if (names.length <= 3) return listOf(names);
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

/** Names the files of a kind the editor does not use. */
function unsupportedSentence(names: string[]): string {
  return names.length === 1
    ? `${names[0]} is not a picture, video, sound, font or project file.`
    : `${fileNames(names)} are not pictures, videos, sounds, fonts or project files.`;
}

/** A .json file that did not open as a project, and why. */
export interface ProjectFileFailure {
  name: string;
  reason: string;
  /** Not a project file at all, rather than one that could not be opened. */
  notProject: boolean;
}

/**
 * The toast for project files that did not open, from Import project or a
 * drop on the start dialog. A drop on the editor reports them in its own
 * toast instead (dropToast).
 */
export function projectNotOpenedToast(failed: ProjectFileFailure[]): DropToast {
  if (failed.length === 1) {
    return { title: `${failed[0].name} could not be imported`, description: failed[0].reason, variant: 'destructive' };
  }
  return {
    title: 'Those files could not be imported',
    description: `${fileNames(failed.map((file) => file.name))} could not be opened as projects.`,
    variant: 'destructive',
  };
}

/** The rest of a drop that opened a project, for the toast that says so. */
export interface ProjectDropRest {
  /** Pictures, videos, sounds and fonts. Dropped again, they go in. */
  addable: string[];
  /** Other project files. Each opens when dropped on its own. */
  projects: string[];
  /** Project files that could not be read. */
  unreadable: string[];
  /** Files of a kind the editor does not use. */
  unsupported: string[];
}

/**
 * What the toast for a project opened from a drop says about the rest of the
 * drop. Only the project opens, so every other file is named, with a way to
 * add it only when there is one.
 */
export function projectDropNote(rest: ProjectDropRest): string {
  const { addable, projects, unreadable, unsupported } = rest;
  const sentences: string[] = [];
  if (addable.length > 0) {
    sentences.push(
      addable.length === 1
        ? `${addable[0]} was not added. Drop it again to add it.`
        : `${fileNames(addable)} were not added. Drop them again to add them.`
    );
  }
  if (projects.length > 0) {
    sentences.push(
      projects.length === 1
        ? `${projects[0]} was not opened. Drop it on its own to open it.`
        : `${fileNames(projects)} were not opened. Drop each one on its own to open it.`
    );
  }
  if (unreadable.length > 0) sentences.push(`${fileNames(unreadable)} could not be read.`);
  if (unsupported.length > 0) sentences.push(unsupportedSentence(unsupported));
  return sentences.join(' ');
}

/**
 * The toast for a drop. Only one toast shows at a time, so this one says
 * everything: what was placed and where, which fonts are ready, and which
 * files were left out.
 */
export function dropToast(report: DropReport): DropToast {
  const { framed, fonts, unreadable, unsupported } = report;
  const layerParts = [
    report.images > 0 ? count(report.images, 'image') : '',
    report.videos > 0 ? count(report.videos, 'video') : '',
    report.sounds > 0 ? count(report.sounds, 'sound') : '',
  ].filter(Boolean);
  const layers = listOf(layerParts);

  let title: string;
  const sentences: string[] = [];
  let variant: DropToast['variant'];

  if (framed > 0) {
    title = 'Screenshots placed';
    sentences.push(
      `${framed} in device frames${layers ? `, ${layers} added to ${report.artboardName}` : ''}.`
    );
  } else if (layers) {
    title = `${layers} added`;
    sentences.push(`On ${report.artboardName}.`);
  } else if (fonts.length > 0) {
    title = fonts.length === 1 ? `${fonts[0]} is ready` : `${fonts.length} fonts are ready`;
    sentences.push(
      `${fonts.length === 1 ? 'It is' : 'They are'} now in the font list for every project on this device.`
    );
  } else if (unreadable.length === 1 && unsupported.length === 0) {
    return {
      title: `${unreadable[0].name} could not be read`,
      ...(unreadable[0].reason ? { description: unreadable[0].reason } : {}),
      variant: 'destructive',
    };
  } else {
    title = unreadable.length > 0 ? 'Those files could not be read' : 'Nothing was added';
    variant = 'destructive';
  }

  // Fonts that came with pictures, said after them.
  if ((framed > 0 || layers) && fonts.length > 0) {
    sentences.push(`${listOf(fonts)} ${fonts.length === 1 ? 'is' : 'are'} in the font list.`);
  }
  if (unreadable.length > 0) {
    sentences.push(`${fileNames(unreadable.map((file) => file.name))} could not be read.`);
  }
  if (unsupported.length > 0) sentences.push(unsupportedSentence(unsupported));

  return {
    title,
    ...(sentences.length ? { description: sentences.join(' ') } : {}),
    ...(variant ? { variant } : {}),
  };
}
