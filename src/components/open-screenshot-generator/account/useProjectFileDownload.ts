"use client";

// The Download button on a saved project, in the cloud list and in the Drive or
// GitHub list: the project comes down as one project file, the same one Export
// project writes, without opening it in the editor.
//
// On the desktop the Save panel opens first and the download starts once a
// place is picked (saveBlobToDisk), so nothing is fetched for a save somebody
// cancels. On the web the file is fetched, then handed to the browser.

import { useCallback, useRef, useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { saveBlobToDisk } from '@/lib/desktop';
import type { ProjectFile } from '@/lib/account';

/** The file name a project downloads under, before the save makes it safe for the disk. */
export function projectFileName(name: string): string {
  return `${name.trim() || 'Project'}.json`;
}

export function useProjectFileDownload(): {
  /** Download one project. `key` tells the rows of one list apart. */
  download: (key: string, name: string, readFile: () => Promise<ProjectFile>) => Promise<void>;
  isDownloading: (key: string) => boolean;
} {
  const { toast } = useToast();
  // A ref as well as state, so a second click that lands before the first
  // click's render still sees the download running.
  const running = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());

  const download = useCallback(
    async (key: string, name: string, readFile: () => Promise<ProjectFile>) => {
      if (running.current.has(key)) return;
      running.current.add(key);
      setBusy(new Set(running.current));
      let missing = 0;
      try {
        const path = await saveBlobToDisk(async () => {
          const file = await readFile();
          missing = file.missingFiles;
          return new Blob([file.text], { type: 'application/json' });
        }, projectFileName(name));
        // The Save panel was closed without a place picked.
        if (path === null) return;
        const lines = [
          path ? `Saved to ${path}` : '',
          missing
            ? `${missing} ${missing === 1 ? "file the project uses isn't" : "files the project uses aren't"} in the download`
            : '',
        ].filter(Boolean);
        toast({ title: `Downloaded ${name}`, description: lines.length ? lines.join('. ') : undefined });
      } catch (error) {
        console.error(`Could not download ${name}`, error);
        toast({
          title: `Couldn't download ${name}`,
          description: error instanceof Error ? error.message : 'Try again in a moment',
          variant: 'destructive',
        });
      } finally {
        running.current.delete(key);
        setBusy(new Set(running.current));
      }
    },
    [toast]
  );

  const isDownloading = useCallback((key: string) => busy.has(key), [busy]);
  return { download, isDownloading };
}
