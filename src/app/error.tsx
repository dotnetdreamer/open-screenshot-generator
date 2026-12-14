'use client';

// What the page shows when React meets an error it cannot draw past, in place
// of Next.js's own "Application error: a client-side exception has occurred".
// It loads the page again at a clean address, and the editor opens a blank
// project and says what happened (src/lib/editorRecovery.ts). When the errors
// keep coming it stops restarting, says so, and offers to try again.

import { useEffect, useState } from 'react';
import { EditorChromeSkeleton } from '@/components/open-screenshot-generator/EditorChromeSkeleton';
import { Button } from '@/components/ui/button';
import { signalAppReady } from '@/lib/desktop';
import { restartAfterError, startAgain, STUCK_COPY } from '@/lib/editorRecovery';

export default function EditorError({ error }: { error: Error & { digest?: string }; reset: () => void }) {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    console.error('The editor stopped on an error', error);
    if (restartAfterError() === 'restarting') return;
    setStuck(true);
    // The desktop splash waits for the editor's first paint, which is not coming.
    void signalAppReady();
  }, [error]);

  return (
    <main className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
      {stuck ? (
        <div className="flex h-full w-full items-center justify-center p-6">
          <div role="alert" className="flex max-w-sm flex-col items-center gap-3 text-center">
            <h1 className="text-lg font-semibold">{STUCK_COPY.title}</h1>
            <p className="text-sm text-muted-foreground">{STUCK_COPY.body}</p>
            <Button onClick={startAgain}>{STUCK_COPY.action}</Button>
          </div>
        </div>
      ) : (
        // Up for the moment before the page goes: the frame the next one starts with.
        <EditorChromeSkeleton />
      )}
    </main>
  );
}
