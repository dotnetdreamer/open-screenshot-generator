"use client";

import React from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { megabytes } from '@/lib/cutout/models';
import {
  downloadDespiteDataSaver,
  pauseDownload,
  resumeDownload,
  retryMatching,
  useMatchingStatus,
  type MatchingStatus,
} from '@/lib/intake/semanticMatching';

interface Line {
  text: string;
  busy?: boolean;
  progress?: number;
  action?: { label: string; onClick: () => void };
}

/**
 * The line in Quick start: where matching stands and the one thing to do
 * about it, or null when there is nothing to say. That is while the device is
 * being looked at, and on a browser or GPU that can't run the model, where the
 * designs are matched by size and colour as they always were and a note about
 * a model nobody asked for would only be in the way. Design data that doesn't
 * fit the catalog is still said, since matching is on and stopped. When the
 * model can't be used, the line says what the designs are matched by instead;
 * while a held order still shows the model's ranking and the plain one would
 * change the deck, it names the button that shows it. Only then: a model
 * order that matched the plain one leaves nothing to show and no button.
 */
function describe(status: MatchingStatus, working: boolean, applied: boolean, waiting: boolean): Line | null {
  const percent = status.total > 0 ? Math.floor((status.received / status.total) * 100) : 0;
  const instead = (reason: string) =>
    `${reason}. ${waiting ? 'Show the new order to match designs by size and colour' : 'Designs are matched by size and colour'}`;
  switch (status.phase) {
    case 'off':
    case 'checking':
      return null;
    case 'unsupported':
      return status.bank === 'stale' ? { text: instead(status.error ?? "The model can't be used here") } : null;
    case 'waiting':
      if (status.waitReason === 'offline') return { text: "Downloads the model when you're back online" };
      if (status.waitReason === 'save-data') {
        return { text: 'Waiting while Data Saver is on', action: { label: 'Download now', onClick: downloadDespiteDataSaver } };
      }
      return { text: `Downloads the model (${megabytes(Math.max(0, status.total - status.received))}) in the background`, busy: true };
    case 'downloading':
      if (status.waitReason === 'elsewhere') return { text: 'Downloading the model in another window', busy: true };
      return {
        text: `Downloading the model, ${percent}% of ${megabytes(status.total)}`,
        progress: percent,
        action: { label: 'Pause', onClick: pauseDownload },
      };
    case 'paused':
      return { text: `Download paused at ${percent}%`, progress: percent, action: { label: 'Resume', onClick: resumeDownload } };
    case 'failed':
      return { text: status.error ?? "The download didn't work", action: { label: 'Try again', onClick: retryMatching } };
    case 'ready':
      if (status.model === 'failed') {
        return { text: instead(status.error ?? "The model couldn't start"), action: { label: 'Try again', onClick: retryMatching } };
      }
      if (status.model === 'loading') return { text: 'Starting the model', busy: true };
      if (working) return { text: 'Matching designs to your app', busy: true };
      if (waiting) return { text: 'A new order is ready to show' };
      if (applied) return { text: 'Designs made for apps like yours come first' };
      return { text: 'Add screenshots or words to match designs to your app' };
  }
}

/**
 * Quick start's row for matching with the on-device model. Matching is on
 * unless it was turned off in Settings, and the model downloads in the
 * background from the moment the app opens, so this row is where its progress
 * shows if it is still going, with no switch of its own. It reads the state
 * itself, so a download's progress draws this row again and not the designs
 * around it.
 */
export const MatchingControl = React.memo(function MatchingControl({
  enabled,
  working,
  applied,
  waiting,
}: {
  /** Matching is on (the Settings switch). Off, the row is left out. */
  enabled: boolean;
  working: boolean;
  /** The ranking on screen includes the model's matches. */
  applied: boolean;
  /** A different order is held back while the user browses or has a design picked. */
  waiting: boolean;
}) {
  const status = useMatchingStatus();
  const line = enabled ? describe(status, working, applied, waiting) : null;
  if (!line) return null;
  return (
    <div className="flex basis-full flex-wrap items-center gap-x-3 gap-y-1.5 border-t pt-3">
      <div className="flex items-center gap-2 text-xs font-medium">
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-primary" />
        Match designs to your kind of app
      </div>
      <div role="status" aria-live="polite" className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted-foreground">
        {line.busy && <Loader2 className="h-3 w-3 shrink-0 animate-spin" />}
        <span className="min-w-0">{line.text}</span>
        {line.progress !== undefined && <Progress value={line.progress} className="h-1.5 w-24 shrink-0" />}
      </div>
      {line.action && (
        <Button type="button" variant="outline" size="sm" className="h-7 px-2.5 text-xs" onClick={line.action.onClick}>
          {line.action.label}
        </Button>
      )}
    </div>
  );
});
