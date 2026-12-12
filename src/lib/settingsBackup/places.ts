"use client";

// Where a copy of the settings file is kept: our cloud, and the Google Drive or
// GitHub account connected as the user's own storage. Each place keeps one
// copy per account. A write checks first that the copy there is the one this
// computer last saw, and stops with SettingsConflictError when it is another,
// so a computer never writes over a copy it has read from another one unless
// the person chose to (`replaces: null`). Our cloud makes that check on the
// box, in one transaction. Drive and gists cannot refuse a write, so there it
// is a read just before the write, and a save that lands at the same moment
// as another computer's can still replace it: sync.ts reads each save there
// back to find that.

import { isTauri } from '@/lib/desktop';
import { getSession } from '@/lib/account/store';
import { withFreshSession } from '@/lib/account';
import { googleDriveSettings } from '@/lib/account/providers/googleDrive';
import { githubSettings } from '@/lib/account/providers/github';
import { cloudApi } from '@/lib/cloud/api';
import { CloudRequestError } from '@/lib/cloud/types';
import { getDiscoverSession, isDiscoverConfigured } from '@/lib/discover/session';
import { readSettingsFile, type SettingsFile } from './settingsFile';

export type SettingsPlace = 'cloud' | 'google' | 'github';

export const PLACE_NAMES: Record<SettingsPlace, string> = {
  cloud: 'Your cloud',
  google: 'Google Drive',
  github: 'GitHub',
};

/** The copy at a place is not the one this computer last saw. `copy` is the one there, when it could be read. */
export class SettingsConflictError extends Error {
  constructor(readonly copy: SettingsFile | null) {
    super('Another computer saved settings there');
    this.name = 'SettingsConflictError';
  }
}

/** Our cloud cannot keep settings: the box it runs on is from before the routes for them, and answers 404. */
export class SettingsPlaceMissingError extends Error {
  constructor() {
    super("Your cloud can't keep settings yet");
    this.name = 'SettingsPlaceMissingError';
  }
}

function asMissing(error: unknown): unknown {
  return error instanceof CloudRequestError && error.status === 404 ? new SettingsPlaceMissingError() : error;
}

export interface PlaceAccess {
  place: SettingsPlace;
  /** The account the copy belongs to there. */
  account: string;
  /**
   * Whether it can be used without anybody watching. A Google sign-in in a
   * browser lasts about an hour, and renewing one that ran out can open a
   * window, which only a click may do.
   */
  quiet: boolean;
  /** The copy's text, or null when there is none. */
  read(): Promise<string | null>;
  /** `replaces`: the id of the copy this computer last saw, '' for none, null to write over any copy. */
  write(text: string, replaces: string | null): Promise<void>;
}

/** A copy's text as a file, or null when it cannot be read as one. */
export function fileOrNull(text: string | null | undefined): SettingsFile | null {
  if (!text) return null;
  try {
    return readSettingsFile(text);
  } catch {
    return null;
  }
}

/** The place, or null while nobody is signed in there in this build. */
export function placeAccess(place: SettingsPlace): PlaceAccess | null {
  if (place === 'cloud') {
    if (!isDiscoverConfigured()) return null;
    const session = getDiscoverSession();
    const account = session?.viewer?.id;
    if (!session || !account) return null;
    return {
      place,
      account,
      quiet: true,
      async read() {
        try {
          return await cloudApi.readSettings(session);
        } catch (error) {
          throw asMissing(error);
        }
      },
      async write(text, replaces) {
        try {
          await cloudApi.writeSettings(text, replaces, session);
        } catch (error) {
          if (error instanceof CloudRequestError && error.status === 409) {
            throw new SettingsConflictError(fileOrNull(typeof error.body.file === 'string' ? error.body.file : null));
          }
          throw asMissing(error);
        }
      },
    };
  }

  const session = getSession();
  if (!session || session.provider !== place) return null;
  const remote = place === 'google' ? googleDriveSettings : githubSettings;
  return {
    place,
    account: session.account.id,
    quiet: place !== 'google' || isTauri() || !session.expiresAt || session.expiresAt - Date.now() > 60_000,
    read: async () => remote.read(await withFreshSession(session)),
    async write(text, replaces) {
      const fresh = await withFreshSession(session);
      if (replaces !== null) {
        const there = await remote.read(fresh);
        const copy = fileOrNull(there);
        // A copy this build cannot read counts as another computer's too: writing over it would lose it unasked.
        if (there && (!copy?.id || copy.id !== replaces)) throw new SettingsConflictError(copy);
      }
      await remote.write(fresh, text);
    },
  };
}
