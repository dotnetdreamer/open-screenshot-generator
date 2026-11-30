"use client";

// Pieces every section of the Social view uses: the view's context, the
// network badges and account pictures, status chips, and times written in
// the calendar's zone.

import React, { createContext, useContext } from 'react';
import { CircleAlertIcon, CircleCheckIcon, CircleDashedIcon, Clock4Icon, HourglassIcon, MessageSquareWarningIcon, PauseIcon, RefreshCwIcon, SkipForwardIcon } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { NETWORK_LOGO_PATHS } from '@/lib/social/logos';
import { NETWORKS } from '@/lib/social/networks';
import type { RunStatus } from '@/lib/social/status';
import { STATUS_LABELS } from '@/lib/social/status';
import type { SocialState } from '@/lib/social/store';
import type { NetworkId, SocialAccount, SocialPost } from '@/lib/social/types';
import type { ArtboardState } from '@/types/artboard';

export type SocialSection =
  | 'calendar'
  | 'queue'
  | 'bulk'
  | 'templates'
  | 'vault'
  | 'media'
  | 'analytics'
  | 'plugs'
  | 'accounts'
  | 'inbox'
  | 'settings';

export interface SocialProject {
  id: string | null;
  name: string;
  artboards: ArtboardState[];
}

export interface CapturedBoard {
  boardId: string;
  dataUrl: string;
  width: number;
  height: number;
}

export interface CaptureRequest {
  projectId: string;
  locale: string | null;
  boardIds: string[];
  maxWidth: number;
}

export interface ComposerRequest {
  post?: SocialPost;
  /** A new post at this time. */
  at?: number;
  /** A new post's first media. */
  mediaIds?: string[];
  /** A new post started from this template. */
  templateId?: string;
}

export interface SocialView {
  state: SocialState;
  desktop: boolean;
  /** Ticks every half minute, so "in 5 min" stays true. */
  now: number;
  section: SocialSection;
  goTo(section: SocialSection): void;
  openComposer(request?: ComposerRequest): void;
  project: SocialProject;
  captureBoards(request: CaptureRequest): Promise<CapturedBoard[]>;
  onBackToEditor(): void;
  /** Ask AI's Social setup, for one network or any (desktop only, SocialWorkspaceProps.onSetUpWithAi). */
  setUpWithAi?: (network: NetworkId | null) => void;
}

const SocialContext = createContext<SocialView | null>(null);

export const SocialProvider = SocialContext.Provider;

export function useSocialView(): SocialView {
  const view = useContext(SocialContext);
  if (!view) throw new Error('useSocialView outside the Social view');
  return view;
}

/** A network's mark on its own colour. Black marks get a ring in the dark so they don't vanish. */
export function NetworkBadge({ network, size = 20, className, title }: { network: NetworkId; size?: number; className?: string; title?: string }) {
  const rules = NETWORKS[network];
  const instagram = network === 'instagram';
  const dark = rules.color === '#000000';
  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center rounded-full', dark && 'ring-1 ring-white/15', className)}
      style={{
        width: size,
        height: size,
        background: instagram ? 'radial-gradient(circle at 30% 107%, #fdf497 0%, #fdf497 5%, #fd5949 45%, #d6249f 60%, #285AEB 90%)' : rules.color,
      }}
      title={title ?? rules.name}
      aria-label={title ?? rules.name}
      role="img"
    >
      <svg viewBox="0 0 24 24" width={size * 0.58} height={size * 0.58} aria-hidden fill={rules.ink}>
        <path d={NETWORK_LOGO_PATHS[network]} />
      </svg>
    </span>
  );
}

/** Just the mark, in the brand's colour (or the text colour for black marks). */
export function NetworkMark({ network, className }: { network: NetworkId; className?: string }) {
  const rules = NETWORKS[network];
  const dark = rules.color === '#000000';
  return (
    <svg viewBox="0 0 24 24" className={cn('shrink-0', dark && 'text-foreground', className)} aria-label={rules.name} role="img" fill={dark ? 'currentColor' : rules.color}>
      <path d={NETWORK_LOGO_PATHS[network]} />
    </svg>
  );
}

/**
 * An account's picture with its network's badge in the corner. Without a
 * picture, the network's own mark fills the circle: clearer at small sizes
 * than initials under a badge.
 */
export function AccountAvatar({ account, size = 32, className, dim = false }: { account: SocialAccount; size?: number; className?: string; dim?: boolean }) {
  const [broken, setBroken] = React.useState(false);
  const label = `@${account.handle} on ${NETWORKS[account.network].name}`;
  if (!account.avatar || broken) {
    return (
      <span className={cn('relative inline-flex shrink-0', dim && 'opacity-40 grayscale', className)} style={{ width: size, height: size }} title={label}>
        <NetworkBadge network={account.network} size={size} title={label} />
      </span>
    );
  }
  return (
    <span className={cn('relative inline-flex shrink-0', dim && 'opacity-40 grayscale', className)} style={{ width: size, height: size }} title={label}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={account.avatar} alt="" className="h-full w-full rounded-full object-cover ring-1 ring-border" onError={() => setBroken(true)} referrerPolicy="no-referrer" />
      <span className="absolute -bottom-0.5 -right-0.5 rounded-full ring-2 ring-background">
        <NetworkBadge network={account.network} size={Math.max(12, Math.round(size * 0.45))} />
      </span>
    </span>
  );
}

const STATUS_STYLE: Record<RunStatus, { icon: React.ComponentType<{ className?: string }>; className: string }> = {
  draft: { icon: CircleDashedIcon, className: 'text-muted-foreground bg-muted' },
  scheduled: { icon: Clock4Icon, className: 'text-sky-700 bg-sky-500/10 dark:text-sky-300' },
  sending: { icon: RefreshCwIcon, className: 'text-sky-700 bg-sky-500/10 dark:text-sky-300' },
  retrying: { icon: RefreshCwIcon, className: 'text-amber-700 bg-amber-500/15 dark:text-amber-300' },
  posted: { icon: CircleCheckIcon, className: 'text-emerald-700 bg-emerald-500/10 dark:text-emerald-300' },
  partly: { icon: CircleAlertIcon, className: 'text-amber-700 bg-amber-500/15 dark:text-amber-300' },
  failed: { icon: CircleAlertIcon, className: 'text-red-700 bg-red-500/10 dark:text-red-300' },
  unsure: { icon: CircleAlertIcon, className: 'text-amber-700 bg-amber-500/15 dark:text-amber-300' },
  missed: { icon: CircleAlertIcon, className: 'text-red-700 bg-red-500/10 dark:text-red-300' },
  skipped: { icon: SkipForwardIcon, className: 'text-muted-foreground bg-muted' },
  paused: { icon: PauseIcon, className: 'text-muted-foreground bg-muted' },
  approval: { icon: HourglassIcon, className: 'text-violet-700 bg-violet-500/10 dark:text-violet-300' },
  changes: { icon: MessageSquareWarningIcon, className: 'text-amber-700 bg-amber-500/15 dark:text-amber-300' },
};

export function StatusChip({ status, className }: { status: RunStatus; className?: string }) {
  const style = STATUS_STYLE[status];
  const Icon = style.icon;
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium', style.className, className)}>
      <Icon className={cn('h-3 w-3', status === 'sending' && 'animate-spin')} />
      {STATUS_LABELS[status]}
    </span>
  );
}

/** The left edge colour of a post on the calendar. */
export function statusEdge(status: RunStatus): string {
  switch (status) {
    case 'posted':
      return 'border-l-emerald-500';
    case 'failed':
    case 'missed':
      return 'border-l-red-500';
    case 'partly':
    case 'unsure':
    case 'retrying':
    case 'changes':
      return 'border-l-amber-500';
    case 'approval':
      return 'border-l-violet-500';
    case 'draft':
    case 'skipped':
    case 'paused':
      return 'border-l-muted-foreground/40';
    default:
      return 'border-l-[hsl(var(--social-accent))]';
  }
}

const formats = new Map<string, Intl.DateTimeFormat>();

function format(zone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${zone}|${JSON.stringify(options)}`;
  let found = formats.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat(undefined, { ...options, timeZone: zone });
    formats.set(key, found);
  }
  return found;
}

export function formatTime(at: number, zone: string): string {
  return format(zone, { hour: 'numeric', minute: '2-digit' }).format(at);
}

export function formatDay(at: number, zone: string): string {
  return format(zone, { weekday: 'short', day: 'numeric', month: 'short' }).format(at);
}

export function formatLongDay(at: number, zone: string): string {
  return format(zone, { weekday: 'long', day: 'numeric', month: 'long' }).format(at);
}

export function formatDateTime(at: number, zone: string): string {
  return format(zone, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(at);
}

export function formatMonth(at: number, zone: string): string {
  return format(zone, { month: 'long', year: 'numeric' }).format(at);
}

/** "in 5 min", "in 3 h", "2 days ago". */
export function relativeTime(at: number, now: number): string {
  const diff = at - now;
  const ahead = diff >= 0;
  const minutes = Math.round(Math.abs(diff) / 60_000);
  let words: string;
  if (minutes < 1) return ahead ? 'now' : 'just now';
  if (minutes < 60) words = `${minutes} min`;
  else if (minutes < 24 * 60) words = `${Math.round(minutes / 60)} h`;
  else {
    const days = Math.round(minutes / 1440);
    words = days === 1 ? '1 day' : `${days} days`;
  }
  return ahead ? `in ${words}` : `${words} ago`;
}

/** A minute count as a clock time, 18:00 or 6:00 PM as the device writes times. */
export function minuteLabel(minute: number): string {
  const date = new Date(Date.UTC(2000, 0, 1, Math.floor(minute / 60), minute % 60));
  return format('UTC', { hour: 'numeric', minute: '2-digit' }).format(date);
}

export function SectionHeader({ title, hint, actions }: { title: string; hint?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {hint && <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">{hint}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function accountLabel(account: SocialAccount): string {
  return `@${account.handle} on ${NETWORKS[account.network].name}`;
}

/** A text box in the app's own font: a bare textarea falls back to the browser's monospace one. */
export const SocialTextarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<typeof Textarea>>(function SocialTextarea({ className, ...props }, ref) {
  return <Textarea ref={ref} className={cn('font-sans', className)} {...props} />;
});

/** The class of a section's main button, in the view's own colour. */
export const ACCENT_BUTTON = 'bg-[hsl(var(--social-accent))] text-white shadow-sm hover:bg-[hsl(var(--social-accent))]/90 dark:text-background';

export interface ConfirmRequest {
  title: string;
  body: string;
  action: string;
  destructive?: boolean;
  onConfirm: () => void;
}

/** A yes or no question before something that can't be undone. */
export function ConfirmDialog({ request, onClose }: { request: ConfirmRequest | null; onClose: () => void }) {
  return (
    <AlertDialog open={!!request} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{request?.title}</AlertDialogTitle>
          <AlertDialogDescription>{request?.body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className={cn(request?.destructive && 'bg-red-600 text-white hover:bg-red-700')}
            onClick={() => {
              request?.onConfirm();
              onClose();
            }}
          >
            {request?.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
