'use client';

// The root layout itself threw, so this replaces the whole document and has no
// theme, stylesheet or toaster to lean on. It does what error.tsx does: loads
// the page again at a clean address, and says so in plain markup if the errors
// keep coming.

import { useEffect, useState } from 'react';
import { signalAppReady } from '@/lib/desktop';
import { restartAfterError, startAgain, STUCK_COPY } from '@/lib/editorRecovery';

export default function GlobalError({ error }: { error: Error & { digest?: string }; reset: () => void }) {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    console.error('The app stopped on an error', error);
    if (restartAfterError() === 'restarting') return;
    setStuck(true);
    void signalAppReady();
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          fontFamily: 'system-ui, -apple-system, sans-serif',
          colorScheme: 'light dark',
          background: 'Canvas',
          color: 'CanvasText',
        }}
      >
        {stuck && (
          <div
            role="alert"
            style={{
              display: 'flex',
              minHeight: '100vh',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              padding: 24,
              boxSizing: 'border-box',
              textAlign: 'center',
            }}
          >
            <h1 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>{STUCK_COPY.title}</h1>
            <p style={{ margin: 0, fontSize: 14, opacity: 0.7 }}>{STUCK_COPY.body}</p>
            <button
              type="button"
              onClick={startAgain}
              style={{
                font: 'inherit',
                fontSize: 14,
                padding: '8px 16px',
                borderRadius: 6,
                border: '1px solid currentColor',
                background: 'transparent',
                color: 'inherit',
                cursor: 'pointer',
              }}
            >
              {STUCK_COPY.action}
            </button>
          </div>
        )}
      </body>
    </html>
  );
}
