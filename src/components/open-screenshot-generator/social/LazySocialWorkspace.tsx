"use client";

// The Social view, loaded the first time its button on the activity bar is
// pressed rather than with the editor: the calendar, the post form, the
// previews, the database and every network's code stay out of the editor's
// bundle until then. Posts that are due are sent by the small port in
// src/lib/social/senderPort.ts, which loads the sender on its own.
//
// "Try again" loads the code again. next/dynamic and React.lazy keep the
// first answer to the import, a failure included, so the import here is a
// plain import() held in state and each try makes a new one (the SEO view
// does the same, see seo/LazySeoWorkspace.tsx).

import { Component, useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import type { SocialWorkspace as SocialWorkspaceView } from './SocialWorkspace';

type View = typeof SocialWorkspaceView;

function Loading() {
  return (
    <div className="flex h-full w-full items-center justify-center bg-background" role="status" aria-label="Opening Social">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary/30 border-t-primary" />
    </div>
  );
}

function Failed({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="flex h-full w-full flex-col items-center justify-center gap-3 bg-background p-6 text-center">
      <h2 className="text-base font-semibold">Social couldn&apos;t open</h2>
      <p className="max-w-sm text-sm text-muted-foreground">The rest of the app works as before. Try again, or restart the app if it keeps happening.</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

class SocialBoundary extends Component<{ children: ReactNode; onRetry: () => void }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('The Social view failed', error);
  }

  render() {
    return this.state.failed ? <Failed onRetry={this.props.onRetry} /> : this.props.children;
  }
}

export function LazySocialWorkspace(props: ComponentProps<View>) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ attempt: number; view: View | null }>({ attempt: -1, view: null });
  useEffect(() => {
    let current = true;
    import('./SocialWorkspace').then(
      (module) => {
        if (current) setLoaded({ attempt, view: module.SocialWorkspace });
      },
      (error: unknown) => {
        console.error('The Social view failed to load', error);
        if (current) setLoaded({ attempt, view: null });
      }
    );
    return () => {
      current = false;
    };
  }, [attempt]);
  const retry = () => setAttempt((count) => count + 1);
  if (loaded.attempt !== attempt) return <Loading />;
  if (!loaded.view) return <Failed onRetry={retry} />;
  const SocialWorkspace = loaded.view;
  return (
    <SocialBoundary key={attempt} onRetry={retry}>
      <SocialWorkspace {...props} />
    </SocialBoundary>
  );
}
