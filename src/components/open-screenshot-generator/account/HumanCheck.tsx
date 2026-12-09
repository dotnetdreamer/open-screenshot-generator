"use client";

// The human check on the email doors: after too many tries the box answers 428
// with a puzzle (src/lib/discover/humanCheck.ts), this device solves it, and
// the same try goes again with the answer.
//
// `useHumanCheck().run(attempt)` wraps one try. It calls `attempt` with no
// answer, and on a 428 solves the puzzle and calls it again with one, up to
// MAX_ROUNDS puzzles: the box asks again when the work went up meanwhile, or
// when the answer was spent or ran out. `view` is what HumanCheckPanel shows
// while that happens. When the box asks for a tick first (`captcha_checkbox`
// in its settings) the run waits for `confirm`.
//
// A run ends with whatever the last try answered, so each screen keeps its own
// error words. A puzzle that cannot be solved, or a box still asking after
// MAX_ROUNDS answers, ends as an EmailSignInError with reason `captcha`.
// `stop`, unmounting and `active` turning false end a run that is solving or
// waiting for the tick, as an AbortError, and a run that was ended never sends
// its answer. A try already on its way to the box is let finish.

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CheckIcon, ShieldIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { EmailSignInError } from '@/lib/discover/session';
import {
  isAbortError,
  solveHumanCheck,
  type HumanCheckChallenge,
  type HumanCheckProof,
} from '@/lib/discover/humanCheck';

/** Puzzles solved for one try before the screen gives up and says so. */
const MAX_ROUNDS = 3;
/** The shortest time the check shows, so a fast device does not flash it. */
const MIN_VISIBLE_MS = 700;
/** How often the progress bar moves, so the screen is not drawn on every slice. */
const PROGRESS_MS = 100;

export type HumanCheckView =
  | { phase: 'idle' }
  | { phase: 'ask' }
  | { phase: 'working'; progress: number }
  | { phase: 'done' };

const IDLE: HumanCheckView = { phase: 'idle' };

const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function stopped(): Error {
  const error = new Error('The check was stopped');
  error.name = 'AbortError';
  return error;
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(stopped());
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(stopped());
      },
      { once: true }
    );
  });
}

interface Run {
  controller: AbortController;
  tick: (() => void) | null;
}

/**
 * `active` is false while the screen holding the check is out of sight, as a
 * closed dialog that keeps its sign-in screen mounted. A check running then
 * stops, so closing the dialog cannot finish a sign-in on its own.
 */
export function useHumanCheck(active = true) {
  const [view, setView] = useState<HumanCheckView>(IDLE);
  const current = useRef<Run | null>(null);

  useEffect(() => () => current.current?.controller.abort(), []);

  /** End the run that is solving or waiting for the tick. */
  const stop = useCallback(() => {
    const run = current.current;
    current.current = null;
    run?.controller.abort();
    setView(IDLE);
  }, []);

  useEffect(() => {
    if (!active) stop();
  }, [active, stop]);

  /** The tick, when the box asked for one. */
  const confirm = useCallback(() => {
    current.current?.tick?.();
  }, []);

  const run = useCallback(async <T,>(attempt: (proof: HumanCheckProof | null) => Promise<T>): Promise<T> => {
    current.current?.controller.abort();
    const mine: Run = { controller: new AbortController(), tick: null };
    current.current = mine;
    const { signal } = mine.controller;
    const live = () => current.current === mine;
    const show = (next: HumanCheckView) => {
      if (live()) setView(next);
    };

    const solve = async (challenge: HumanCheckChallenge): Promise<HumanCheckProof> => {
      if (challenge.checkbox) {
        show({ phase: 'ask' });
        await new Promise<void>((resolve, reject) => {
          if (signal.aborted) return reject(stopped());
          mine.tick = () => {
            mine.tick = null;
            resolve();
          };
          signal.addEventListener('abort', () => reject(stopped()), { once: true });
        });
      }
      const started = clock();
      let drawn = 0;
      show({ phase: 'working', progress: 0 });
      let proof: HumanCheckProof;
      try {
        proof = await solveHumanCheck(challenge, {
          signal,
          onProgress: (share) => {
            const at = clock();
            if (at - drawn < PROGRESS_MS) return;
            drawn = at;
            show({ phase: 'working', progress: share });
          },
        });
      } catch (error) {
        if (isAbortError(error)) throw error;
        console.error('The human check could not be solved', error);
        throw new EmailSignInError('That check could not be solved', 'captcha', 428);
      }
      show({ phase: 'working', progress: 1 });
      const left = MIN_VISIBLE_MS - (clock() - started);
      if (left > 0) await wait(left, signal);
      show({ phase: 'done' });
      return proof;
    };

    try {
      let proof: HumanCheckProof | null = null;
      for (let round = 0; ; round += 1) {
        // An answer solved for a run that was ended is never sent.
        if (signal.aborted) throw stopped();
        try {
          return await attempt(proof);
        } catch (error) {
          const asked = error instanceof EmailSignInError && error.reason === 'captcha' && error.challenge;
          if (!asked || round >= MAX_ROUNDS || signal.aborted) throw error;
          proof = await solve(error.challenge!);
        }
      }
    } finally {
      if (live()) {
        current.current = null;
        setView(IDLE);
      }
    }
  }, []);

  return { view, run, stop, confirm };
}

// ---------------------------------------------------------------------------
// The panel
// ---------------------------------------------------------------------------

/**
 * What the person sees while the check runs. Always rendered, so the live
 * region exists before its words change and a screen reader hears them. It is
 * a live region without the status role, since the code step already has one
 * status line and the specs read it by that role.
 */
export function HumanCheckPanel({
  view,
  onConfirm,
  compact = false,
  className,
}: {
  view: HumanCheckView;
  onConfirm: () => void;
  /** The account view's smaller row, in the app's own colours. */
  compact?: boolean;
  className?: string;
}) {
  const asking = view.phase === 'ask';
  const done = view.phase === 'done';
  const detailId = useId();
  const percent = view.phase === 'working' ? Math.round(view.progress * 100) : done ? 100 : 0;

  return (
    <div aria-live="polite" className={cn(view.phase === 'idle' && 'sr-only')}>
      {view.phase !== 'idle' && (
        <div
          data-testid="human-check"
          data-phase={view.phase}
          className={cn(
            'flex items-start gap-3 duration-200 animate-in fade-in-0 slide-in-from-top-1 motion-reduce:animate-none',
            compact
              ? 'rounded-md border bg-background p-2.5'
              : 'rounded-2xl border border-black/10 bg-white/80 px-3.5 py-3 shadow-[inset_0_1px_2px_rgba(16,24,40,0.04)] dark:border-white/10 dark:bg-black/25',
            className
          )}
        >
          {asking ? (
            // The whole row is the label, so a click anywhere on it ticks the
            // box, and the box sits where the shield does in the other states.
            <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
              <span className={cn('relative flex shrink-0 items-center justify-center', compact ? 'h-7 w-7' : 'h-9 w-9')}>
                {/* A real tick box, drawn over: the click, the keyboard and a
                    screen reader all reach the input itself. */}
                <input
                  type="checkbox"
                  // Its own short name: the row around it is its label too,
                  // and the sentence there is a description, not a name.
                  aria-label="I'm a person"
                  aria-describedby={detailId}
                  className={cn(
                    'peer cursor-pointer appearance-none border transition-colors focus-visible:outline-none focus-visible:ring-4',
                    compact
                      ? 'h-5 w-5 rounded-[5px] border-input bg-background checked:border-primary checked:bg-primary focus-visible:ring-ring/30'
                      : 'h-[22px] w-[22px] rounded-[7px] border-black/25 bg-white shadow-[inset_0_1px_2px_rgba(16,24,40,0.06)] checked:border-[#3B6E70] checked:bg-[#46807F] focus-visible:ring-[#5F9EA0]/30 dark:border-white/25 dark:bg-black/30'
                  )}
                  onChange={(event) => {
                    if (event.target.checked) onConfirm();
                  }}
                />
                <CheckIcon
                  aria-hidden="true"
                  className={cn(
                    'pointer-events-none absolute inset-0 m-auto h-3.5 w-3.5 opacity-0 transition-opacity peer-checked:opacity-100',
                    compact ? 'text-primary-foreground' : 'text-white'
                  )}
                  strokeWidth={3}
                />
              </span>
              <span className="min-w-0 flex-1 self-center">
                <span className={cn('block font-medium', compact ? 'text-xs' : 'text-[14px] text-neutral-900 dark:text-neutral-100')}>
                  I&apos;m a person
                </span>
                <span id={detailId} className={cn('mt-0.5 block leading-snug', compact ? 'text-xs text-muted-foreground' : 'text-[12.5px] text-neutral-500 dark:text-neutral-400')}>
                  There have been a lot of sign-in tries. Tick the box and your device solves a short puzzle
                </span>
              </span>
            </label>
          ) : (
            <>
              <Badge done={done} working={view.phase === 'working'} compact={compact} />
              <div className="min-w-0 flex-1 self-center">
                <p className={cn('font-medium', compact ? 'text-xs' : 'text-[14px] text-neutral-900 dark:text-neutral-100')}>
                  {done ? 'Check done' : 'One more step'}
                </p>
                {!done && (
                  <p className={cn('mt-0.5 leading-snug', compact ? 'text-xs text-muted-foreground' : 'text-[12.5px] text-neutral-500 dark:text-neutral-400')}>
                    There have been a lot of sign-in tries, so your device is solving a short puzzle
                  </p>
                )}
                <div
                  role="progressbar"
                  aria-label="Check progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent}
                  className={cn('mt-2 h-1 overflow-hidden rounded-full', compact ? 'bg-muted' : 'bg-black/[0.06] dark:bg-white/10')}
                >
                  <div
                    className={cn(
                      'h-full rounded-full transition-[width] duration-200 ease-out motion-reduce:transition-none',
                      compact && 'bg-primary'
                    )}
                    style={{
                      width: `${percent}%`,
                      ...(compact ? {} : { backgroundImage: 'linear-gradient(100deg, #5A9B9D 0%, #46807F 50%, #386B6D 100%)' }),
                    }}
                  />
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** A shield with a turning ring while the puzzle runs, and a tick when it is done. */
function Badge({ done, working, compact }: { done: boolean; working: boolean; compact: boolean }) {
  const size = compact ? 'h-7 w-7' : 'h-9 w-9';
  if (done) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          'flex shrink-0 items-center justify-center rounded-full text-white duration-300 animate-in zoom-in-50 motion-reduce:animate-none',
          size,
          compact && 'bg-primary text-primary-foreground'
        )}
        style={compact ? undefined : { backgroundImage: 'linear-gradient(135deg, #5A9B9D 0%, #386B6D 100%)' }}
      >
        <CheckIcon className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} strokeWidth={3} />
      </span>
    );
  }
  return (
    <span aria-hidden="true" className={cn('relative flex shrink-0 items-center justify-center', size)}>
      <span
        className={cn(
          'absolute inset-0 rounded-full border-2',
          compact ? 'border-muted' : 'border-black/[0.07] dark:border-white/10'
        )}
      />
      {working && (
        <span
          className={cn(
            'absolute inset-0 animate-spin rounded-full border-2 border-transparent motion-reduce:animate-none',
            compact ? 'border-t-primary' : 'border-t-[#46807F]'
          )}
          style={{ animationDuration: '900ms' }}
        />
      )}
      <ShieldIcon className={cn(compact ? 'h-3.5 w-3.5 text-primary' : 'h-4 w-4 text-[#46807F]')} />
    </span>
  );
}
