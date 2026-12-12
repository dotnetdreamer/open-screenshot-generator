"use client";

// Copies of the editor's settings (src/lib/settingsBackup): a row in Settings
// for each place one can be kept, and in the editor's main window the card
// that offers a copy another computer saved.

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CloudIcon, FileDownIcon, Loader2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ToastAction } from '@/components/ui/toast';
import { useToast } from '@/hooks/use-toast';
import { saveBlobToDisk } from '@/lib/desktop';
import { isDiscoverConfigured } from '@/lib/discover/session';
import { AccountAuthError, AccountCancelledError } from '@/lib/account/types';
import { useEditorPreference } from '@/lib/editorPreferences';
import { isDetachedPanelWindow } from '@/lib/panels/url';
import { PLACE_NAMES, SettingsConflictError, type SettingsPlace } from '@/lib/settingsBackup/places';
import { SETTINGS_MAX_CHARS } from '@/lib/settingsBackup/settingsFile';
import {
  declineOffer,
  lookAt,
  restoreSettingsFrom,
  restoreSettingsFromText,
  saveSettingsTo,
  settingsFileText,
  startSettingsSync,
  useSettingsPlaces,
  type CopySummary,
  type PlaceView,
  type Restored,
} from '@/lib/settingsBackup/sync';
import { cn } from '@/lib/utils';
import { ProviderMark } from '../account/StorageProviderButtons';

const FILE_NAME = 'Open Screenshot Generator settings.json';

/** The place's name inside a sentence. */
const IN_SENTENCE: Record<SettingsPlace, string> = { cloud: 'your cloud', google: 'Google Drive', github: 'GitHub' };

/** "today at 14:02", "3 Dec at 14:02", or with the year when it is another one. */
function when(iso: string): string {
  const date = new Date(iso);
  if (!iso || Number.isNaN(date.getTime())) return '';
  const now = new Date();
  // A no-break space, so "2:02 PM" stays in one piece.
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, '\u{a0}');
  if (date.toDateString() === now.toDateString()) return `today at ${time}`;
  const day = date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
  return `${day} at ${time}`;
}

/** Where and when a copy was saved: "from Mac app, 3 Dec at 14:02". */
function savedWhere(copy: CopySummary): string {
  const at = when(copy.savedAt);
  return [copy.device ? `from ${copy.device}` : '', at].filter(Boolean).join(', ');
}

/** How long a toast with a button stays, longer than the usual 5 seconds. */
const TOAST_MS = 15_000;

/** Restores a copy and says so, with Undo. */
function useRestore() {
  const { toast } = useToast();
  const announce = useCallback(
    (restored: Restored) => {
      const where = savedWhere({ id: '', device: restored.file.device, savedAt: restored.file.savedAt });
      toast({
        title: 'Your settings are restored',
        description: where ? `Saved ${where}` : undefined,
        duration: TOAST_MS,
        action: (
          <ToastAction
            altText="Undo the restore"
            onClick={() => {
              restored.undo();
              toast({ title: 'Your settings are as they were' });
            }}
          >
            Undo
          </ToastAction>
        ),
      });
    },
    [toast]
  );
  const restore = useCallback(
    async (place: SettingsPlace) => {
      try {
        const restored = await restoreSettingsFrom(place);
        if (restored) announce(restored);
        else toast({ title: `No settings in ${IN_SENTENCE[place]} yet` });
      } catch (error) {
        if (error instanceof AccountCancelledError) return;
        toast({
          title: "Your settings weren't restored",
          description: error instanceof Error && error.message ? error.message : 'Try again in a moment.',
        });
      }
    },
    [announce, toast]
  );
  return { announce, restore };
}

/**
 * Keeps the copies of the settings current, and offers one another computer
 * saved, on a card beside the activity bar that stays until it is answered.
 * A toast would be gone first: the app shows one at a time, and a new
 * computer's start screen leaves with one of its own. `enabled` in the
 * editor's main window only: a window opened for a tab or a detached panel
 * leaves it to that one.
 */
export function SettingsOffer({ enabled }: { enabled: boolean }) {
  const { toast } = useToast();
  const { restore } = useRestore();
  useEffect(() => {
    if (!enabled || isDetachedPanelWindow()) return;
    return startSettingsSync();
  }, [enabled]);

  const view = useSettingsPlaces().find(({ status }) => status.offer && status.copy);
  const copy = view?.status.copy;
  const busy = !!view?.status.busy;
  return (
    <div aria-live="polite">
      {view && copy && (
        <div
          role="group"
          aria-label="Settings from another computer"
          data-testid="settings-offer"
          // Over the canvas's floating buttons (z-40), under the dialogs
          // (z-50), and no wider than the palette. On a phone, with no bar, it
          // goes to the top, clear of those buttons.
          className={cn(
            'fixed inset-x-3 top-16 z-[45] rounded-lg border bg-card p-4 text-card-foreground shadow-xl',
            'md:inset-x-auto md:top-auto md:bottom-4 md:left-[5.25rem] md:w-[16.5rem]',
            'animate-in fade-in-0 slide-in-from-bottom-2 duration-200 motion-reduce:animate-none'
          )}
        >
          <div className="flex items-start gap-2.5">
            <PlaceMark place={view.place} />
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium">{`Your settings are in ${IN_SENTENCE[view.place]}`}</p>
              <p className="text-xs leading-relaxed text-muted-foreground">{`Saved ${savedWhere(copy)}. Use them here too?`}</p>
            </div>
          </div>
          <div className="mt-3 flex justify-end gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8"
              disabled={busy}
              onClick={() => {
                declineOffer(view.place);
                toast({ title: 'You can bring them back in Settings anytime' });
              }}
            >
              Not now
            </Button>
            <Button type="button" size="sm" className="h-8" disabled={busy} onClick={() => void restore(view.place)}>
              {busy && <Loader2Icon className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              Restore
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** A cloud for ours, the provider's own mark for the user's storage. */
function PlaceMark({ place }: { place: SettingsPlace }) {
  if (place !== 'cloud') return <ProviderMark id={place} className="mt-0.5" />;
  return <CloudIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />;
}

function statusLine({ status }: PlaceView, asking: boolean): string {
  if (status.busy === 'reading') return 'Checking';
  if (status.busy === 'saving') return 'Saving';
  if (status.busy === 'restoring') return 'Restoring';
  if (status.problem) return status.problem.text;
  if (status.copy === undefined) return 'Not checked yet';
  if (status.copy === null) return 'No copy yet';
  if (!status.other) return `Saved ${when(status.copy.savedAt)}`;
  const saved = `Saved ${savedWhere(status.copy)}`;
  return asking ? saved : `${saved}. Restore to use it here, or Save to replace it`;
}

function PlaceRow({ view, onSignIn }: { view: PlaceView; onSignIn?: (tab: 'cloud' | 'storage') => void }) {
  const { place, status } = view;
  const switchId = useId();
  const [keep, setKeep] = useEditorPreference(place === 'cloud' ? 'settingsCloudSync' : 'settingsAccountSync');
  const [asking, setAsking] = useState(false);
  const { restore } = useRestore();
  const busy = !!status.busy;

  const save = async (replace = false) => {
    setAsking(false);
    try {
      await saveSettingsTo(place, { replace });
    } catch (error) {
      // The row shows any other failure.
      if (error instanceof SettingsConflictError) setAsking(true);
    }
  };

  // For the user's own storage the click is what renews a browser's Google
  // sign-in, so it saves straight away. Still turned down, the connection
  // itself has to be made again, in the account dialog.
  const signInAgain = async () => {
    if (place === 'cloud') {
      onSignIn?.('cloud');
      return;
    }
    setAsking(false);
    try {
      await saveSettingsTo(place);
    } catch (error) {
      if (error instanceof SettingsConflictError) setAsking(true);
      else if (error instanceof AccountAuthError) onSignIn?.('storage');
    }
  };

  const toggleKeep = (on: boolean) => {
    setKeep(on);
    // Turned on for the user's own storage with no copy of ours there yet,
    // the first one goes now: it is what the switch asked for.
    if (on && place !== 'cloud' && (!status.copy || status.other)) void save();
  };

  return (
    <div className="space-y-2.5" data-settings-place={place}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <PlaceMark place={place} />
          <div className="min-w-0">
            <p className="text-sm font-medium">{PLACE_NAMES[place]}</p>
            <p
              className={cn(
                'text-xs leading-relaxed',
                // The theme's red is under 4.5:1 on the dialog in both themes, too faint for small text.
                status.problem && !busy ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground'
              )}
              data-testid="settings-place-status"
              aria-live="polite"
            >
              {busy && <Loader2Icon className="mr-1 inline h-3 w-3 animate-spin align-[-1px]" aria-hidden="true" />}
              {statusLine(view, asking)}
            </p>
          </div>
        </div>
        {status.problem?.signIn && (place !== 'cloud' || onSignIn) ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 shrink-0"
            disabled={busy}
            onClick={() => void signInAgain()}
          >
            Sign in
          </Button>
        ) : (
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8"
              disabled={busy}
              aria-label={`Save your settings to ${IN_SENTENCE[place]}`}
              onClick={() => void save()}
            >
              Save
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8"
              disabled={busy || status.copy === null}
              aria-label={`Restore your settings from ${IN_SENTENCE[place]}`}
              onClick={() => {
                setAsking(false);
                void restore(place);
              }}
            >
              Restore
            </Button>
          </div>
        )}
      </div>

      {asking && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/60 p-2.5 text-xs" role="alert">
          <span>Replace it with the settings on this computer?</span>
          <span className="flex gap-1.5">
            <Button type="button" size="sm" className="h-7 text-xs" onClick={() => void save(true)}>
              Replace
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setAsking(false)}>
              Cancel
            </Button>
          </span>
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={switchId} className="text-xs font-normal text-muted-foreground">
          Keep this copy up to date
        </Label>
        <Switch id={switchId} checked={keep} onCheckedChange={toggleKeep} />
      </div>
    </div>
  );
}

/** The rows of the "Back up and restore" section: each place signed in to, a file on the computer, and where to sign in. */
export function SettingsCopies({ open, onSignIn }: { open: boolean; onSignIn?: (tab: 'cloud' | 'storage') => void }) {
  const { toast } = useToast();
  const { announce } = useRestore();
  const all = useSettingsPlaces();
  const places = all.filter((view) => view.available);
  const signedInTo = places.map((view) => view.place).join();
  const fileRef = useRef<HTMLInputElement>(null);

  // What each place holds, whenever the dialog opens.
  useEffect(() => {
    if (!open || !signedInTo) return;
    signedInTo.split(',').forEach((place) => void lookAt(place as SettingsPlace));
  }, [open, signedInTo]);

  const openFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (file.size > SETTINGS_MAX_CHARS * 4) throw new Error("That file isn't a settings file from Open Screenshot Generator");
      announce(restoreSettingsFromText(await file.text()));
    } catch (error) {
      toast({ title: 'Those settings could not be used', description: error instanceof Error ? error.message : undefined });
    }
  };

  // Where a copy could go that nobody is signed in to yet.
  const missing: Array<{ tab: 'cloud' | 'storage'; text: string }> = [];
  if (isDiscoverConfigured() && all.some((view) => view.place === 'cloud' && view.supported && !view.available)) {
    missing.push({ tab: 'cloud', text: 'Sign in to keep a copy in your cloud' });
  }
  if (!places.some((view) => view.place !== 'cloud')) {
    missing.push({ tab: 'storage', text: 'Connect Google Drive or GitHub to keep a copy there' });
  }

  return (
    <div className="space-y-4">
      <p className="text-xs leading-relaxed text-muted-foreground">
        Keep a copy of the theme, these switches and how the panels are laid out, and bring it back on any computer
      </p>
      {places.map((view) => (
        <PlaceRow key={view.place} view={view} onSignIn={onSignIn} />
      ))}
      {onSignIn &&
        missing.map(({ tab, text }) => (
          <div key={tab} className="flex items-center justify-between gap-3">
            <p className="text-xs leading-relaxed text-muted-foreground">{text}</p>
            <Button type="button" size="sm" variant="outline" className="h-8 shrink-0" onClick={() => onSignIn(tab)}>
              {tab === 'cloud' ? 'Sign in' : 'Connect'}
            </Button>
          </div>
        ))}
      <div className="flex items-center justify-between gap-3 border-t pt-4">
        <div className="flex min-w-0 items-start gap-2.5">
          <FileDownIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm font-medium">A file on this computer</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8"
            onClick={() => void saveBlobToDisk(new Blob([settingsFileText()], { type: 'application/json' }), FILE_NAME)}
          >
            Save a file
          </Button>
          <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => fileRef.current?.click()}>
            Open a file
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            className="sr-only"
            aria-label="Open a settings file"
            tabIndex={-1}
            onChange={(event) => {
              void openFile(event.target.files?.[0]);
              // The same file can be picked again.
              event.target.value = '';
            }}
          />
        </div>
      </div>
    </div>
  );
}
