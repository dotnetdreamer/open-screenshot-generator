"use client";

// Social: posts about the app planned on a calendar and sent to Instagram,
// TikTok, YouTube, X, LinkedIn, Facebook, Threads, Bluesky and Pinterest.
// One of the views the activity bar switches between (ActivityBar.tsx),
// loaded the first time it opens (LazySocialWorkspace.tsx).
//
// Everything lives in the Social database on this computer (src/lib/social/db.ts),
// in workspaces, one per brand. Posts go out from here while the app is open
// (src/lib/social/sender.ts); a post more than a day late fails instead.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarkedIcon,
  CalendarDaysIcon,
  CalendarClockIcon,
  ChartColumnIcon,
  ChevronDownIcon,
  ImagesIcon,
  InboxIcon,
  LayersIcon,
  Loader2Icon,
  PenToolIcon,
  PlugIcon,
  PlusIcon,
  Settings2Icon,
  Share2Icon,
  SparklesIcon,
  SquareStackIcon,
  UsersIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { track } from '@/lib/analytics';
import { isTauri } from '@/lib/desktop';
import { cn } from '@/lib/utils';
import { loadSocial, switchWorkspace, tidyMedia, useSocial } from '@/lib/social/store';
import { markSocialUsed, signedInSomewhere, socialSyncOn } from '@/lib/social/syncState';
import type { NetworkId } from '@/lib/social/types';
import { SocialAccounts } from './SocialAccounts';
import { SocialAnalytics } from './SocialAnalytics';
import { SocialAutoSchedule } from './SocialAutoSchedule';
import { SocialBulk } from './SocialBulk';
import { SocialCalendar } from './SocialCalendar';
import { SocialComposer } from './SocialComposer';
import { SocialInbox } from './SocialInbox';
import { SocialMedia } from './SocialMedia';
import { SocialPlugs } from './SocialPlugs';
import { SocialSettings, WorkspaceDialog } from './SocialSettings';
import { SenderNote } from './SocialSync';
import { SocialTemplates, SocialVault } from './SocialTemplates';
import { SocialProvider, type CaptureRequest, type CapturedBoard, type ComposerRequest, type SocialProject, type SocialSection, type SocialView } from './SocialShared';

interface NavItem {
  section: SocialSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV: Array<{ label?: string; items: NavItem[] }> = [
  { items: [{ section: 'calendar', label: 'Calendar', icon: CalendarDaysIcon }] },
  {
    label: 'Plan',
    items: [
      { section: 'queue', label: 'Auto-schedule', icon: CalendarClockIcon },
      { section: 'bulk', label: 'Bulk tools', icon: SquareStackIcon },
      { section: 'templates', label: 'Templates', icon: LayersIcon },
      { section: 'vault', label: 'Vault', icon: BookMarkedIcon },
      { section: 'media', label: 'Media', icon: ImagesIcon },
    ],
  },
  {
    label: 'Results',
    items: [
      { section: 'analytics', label: 'Analytics', icon: ChartColumnIcon },
      { section: 'plugs', label: 'Plugs', icon: PlugIcon },
    ],
  },
  { label: 'Connect', items: [{ section: 'accounts', label: 'Accounts', icon: UsersIcon }] },
];

export interface SocialWorkspaceProps {
  active: boolean;
  request: { section: 'inbox' | 'calendar'; nonce: number } | null;
  project: SocialProject;
  captureBoards: (request: CaptureRequest) => Promise<CapturedBoard[]>;
  onBackToEditor: () => void;
  /**
   * The app's own agent chat (Claude Code or Codex), the same one the editor
   * has: it reaches every Social tool through the app's MCP server. Left out
   * where there is no agent (the browser).
   */
  assistant?: React.ReactNode;
  /**
   * Opens Ask AI on the Social setup, which walks the person through a
   * network's developer site in its own browser and connects the account.
   * Left out where there is no such browser (the web).
   */
  onSetUpWithAi?: (network: NetworkId | null) => void;
}

function WorkspaceMark({ name, logo, size = 28 }: { name: string; logo?: string; size?: number }) {
  if (logo) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={logo} alt="" className="shrink-0 rounded-md object-cover ring-1 ring-border" style={{ width: size, height: size }} />;
  }
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-[hsl(var(--social-accent))] to-[hsl(var(--social-accent))]/60 text-xs font-semibold text-white dark:text-background"
      style={{ width: size, height: size }}
      aria-hidden
    >
      {(name.trim()[0] ?? 'W').toUpperCase()}
    </span>
  );
}

export function SocialWorkspace({ active, request, project, captureBoards, onBackToEditor, assistant, onSetUpWithAi }: SocialWorkspaceProps) {
  const [assistantOpen, setAssistantOpen] = useState(false);
  const state = useSocial();
  const [section, setSection] = useState<SocialSection>('calendar');
  const [visit, setVisit] = useState(0);
  const [composer, setComposer] = useState<(ComposerRequest & { key: number }) | null>(null);
  const [workspaceDialog, setWorkspaceDialog] = useState<'new' | null>(null);
  const [desktop, setDesktop] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const started = useRef(false);

  useEffect(() => {
    setDesktop(isTauri());
  }, []);

  useEffect(() => {
    if (!active) return;
    if (!started.current) {
      started.current = true;
      void loadSocial()
        .then(() => tidyMedia())
        .then(() => {
          // From now on the app keeps Social in sync in the background here (syncPort.ts); and once now.
          markSocialUsed();
          if (socialSyncOn() && signedInSomewhere()) return import('@/lib/social/sync').then((sync) => void sync.syncSocial());
        })
        .catch((error) => console.error('Social: the view could not read its data', error));
      track('social_open');
    }
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [active]);

  const lastRequest = useRef<number | null>(null);
  useEffect(() => {
    if (!request || request.nonce === lastRequest.current) return;
    lastRequest.current = request.nonce;
    setSection(request.section);
    setVisit((count) => count + 1);
  }, [request]);

  const goTo = useCallback((next: SocialSection) => {
    setSection(next);
    setVisit((count) => count + 1);
    track('social_section', { section: next });
  }, []);

  const openComposer = useCallback((next: ComposerRequest = {}) => {
    setComposer({ ...next, key: Date.now() });
  }, []);

  const view: SocialView = useMemo(
    () => ({ state, desktop, now, section, goTo, openComposer, project, captureBoards, onBackToEditor, setUpWithAi: onSetUpWithAi }),
    [state, desktop, now, section, goTo, openComposer, project, captureBoards, onBackToEditor, onSetUpWithAi]
  );

  const unread = state.notices.filter((notice) => !notice.read && notice.kind !== 'posted').length;
  const signIns = state.accounts.filter((account) => account.status === 'needs-sign-in').length;

  // N opens a new post from anywhere in the view, as long as nobody is typing.
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(input|textarea|select)$/i.test(target.tagName))) return;
      if (composer || document.querySelector('[role="dialog"]')) return;
      if (event.key === 'n' || event.key === 'N') {
        event.preventDefault();
        openComposer();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, composer, openComposer]);

  const workspace = state.workspace;

  return (
    <section className="flex h-full min-h-0 flex-col bg-background" data-testid="social-view" aria-labelledby="social-view-title">
      <header className="flex flex-wrap items-center gap-3 border-b px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[hsl(var(--social-accent))] to-[hsl(var(--social-accent))]/70 text-white shadow-sm dark:text-background">
            <Share2Icon className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h1 id="social-view-title" className="text-sm font-semibold leading-tight">
              Social
            </h1>
            <p className="truncate text-[11px] text-muted-foreground">Plan your posts and send them to every network</p>
          </div>
        </div>
        {workspace && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="ml-2 flex min-w-0 max-w-[16rem] items-center gap-2 rounded-lg border bg-card px-2 py-1 text-left text-sm shadow-sm transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`Workspace: ${workspace.name}. Switch workspace`}
                data-testid="social-workspace-switcher"
              >
                <WorkspaceMark name={workspace.name} logo={workspace.logo} size={22} />
                <span className="truncate font-medium">{workspace.name}</span>
                <ChevronDownIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-64">
              <DropdownMenuLabel className="text-xs text-muted-foreground">Workspaces, one for each brand</DropdownMenuLabel>
              {state.workspaces.map((entry) => (
                <DropdownMenuItem key={entry.id} onSelect={() => void switchWorkspace(entry.id)} className={cn('gap-2', entry.id === workspace.id && 'font-medium')}>
                  <WorkspaceMark name={entry.name} logo={entry.logo} size={20} />
                  <span className="truncate">{entry.name}</span>
                  {entry.id === workspace.id && <span className="ml-auto text-[11px] text-muted-foreground">Open</span>}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setWorkspaceDialog('new')} className="gap-2">
                <PlusIcon className="h-4 w-4" />
                New workspace
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => goTo('settings')} className="gap-2">
                <Settings2Icon className="h-4 w-4" />
                Workspace settings
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <div className="ml-auto flex items-center gap-2">
          {assistant && (
            <Button
              variant={assistantOpen ? 'secondary' : 'outline'}
              size="sm"
              className="h-8"
              onClick={() => setAssistantOpen((open) => !open)}
              aria-pressed={assistantOpen}
              title="Ask the assistant to write, plan or change posts"
              data-testid="social-assistant-toggle"
            >
              <SparklesIcon className="mr-1.5 h-3.5 w-3.5" />
              Assistant
            </Button>
          )}
          <Button variant="ghost" size="sm" className="hidden h-8 text-muted-foreground lg:inline-flex" onClick={onBackToEditor}>
            <PenToolIcon className="mr-1.5 h-3.5 w-3.5" />
            Back to the editor
          </Button>
          <Button
            size="sm"
            className="h-8 bg-[hsl(var(--social-accent))] text-white shadow-sm hover:bg-[hsl(var(--social-accent))]/90 dark:text-background"
            onClick={() => openComposer()}
            disabled={!state.loaded}
            title="New post (N)"
            data-testid="social-new-post"
          >
            <PlusIcon className="mr-1.5 h-4 w-4" />
            New post
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav className="flex shrink-0 gap-1 overflow-x-auto border-b p-2 md:w-48 md:flex-col md:overflow-y-auto md:overflow-x-hidden md:border-b-0 md:border-r" aria-label="Social sections">
          {NAV.map((group, index) => (
            <div key={group.label ?? index} role="group" aria-label={group.label} className={cn('flex shrink-0 gap-1 md:flex-col', index > 0 && 'border-l pl-1 md:mt-2 md:border-l-0 md:border-t md:pl-0 md:pt-2')}>
              {group.label && (
                <p className="hidden px-3 pb-0.5 pt-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground md:block" aria-hidden>
                  {group.label}
                </p>
              )}
              {group.items.map((item) => (
                <NavButton key={item.section} item={item} current={section === item.section} count={item.section === 'accounts' ? signIns : 0} onClick={() => goTo(item.section)} />
              ))}
            </div>
          ))}
          <div className="flex shrink-0 gap-1 md:mt-auto md:flex-col md:border-t md:pt-2">
            <NavButton item={{ section: 'inbox', label: 'Inbox', icon: InboxIcon }} current={section === 'inbox'} count={unread} onClick={() => goTo('inbox')} />
            <NavButton item={{ section: 'settings', label: 'Settings', icon: Settings2Icon }} current={section === 'settings'} count={0} onClick={() => goTo('settings')} />
          </div>
        </nav>

        {/* Keyed by workspace too: a half-made batch or form never carries one brand's media into another. */}
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden" key={`${workspace?.id ?? ''}:${section}:${visit}`}>
          {!state.loaded ? (
            <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
              <Loader2Icon className="h-4 w-4 animate-spin" />
              Opening Social
            </div>
          ) : (
            <SocialProvider value={view}>
              <SenderNote />
              <div className="min-h-0 flex-1">
                {section === 'calendar' && <SocialCalendar active={active} />}
                {section !== 'calendar' && (
                  <div className="h-full overflow-y-auto">
                    <div className="mx-auto max-w-6xl p-4 md:p-6">
                      {section === 'queue' && <SocialAutoSchedule />}
                      {section === 'bulk' && <SocialBulk />}
                      {section === 'templates' && <SocialTemplates />}
                      {section === 'vault' && <SocialVault />}
                      {section === 'media' && <SocialMedia />}
                      {section === 'analytics' && <SocialAnalytics />}
                      {section === 'plugs' && <SocialPlugs />}
                      {section === 'accounts' && <SocialAccounts />}
                      {section === 'inbox' && <SocialInbox />}
                      {section === 'settings' && <SocialSettings />}
                    </div>
                  </div>
                )}
              </div>
              {composer && <SocialComposer key={composer.key} request={composer} onClose={() => setComposer(null)} />}
              {workspaceDialog && <WorkspaceDialog mode="new" onClose={() => setWorkspaceDialog(null)} />}
            </SocialProvider>
          )}
        </main>
        {assistant && assistantOpen && (
          <aside className="flex w-[380px] shrink-0 flex-col border-l bg-background" aria-label="Assistant" data-testid="social-assistant">
            {assistant}
          </aside>
        )}
      </div>
    </section>
  );
}

function NavButton({ item, current, count, onClick }: { item: NavItem; current: boolean; count: number; onClick: () => void }) {
  const Icon = item.icon;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn('flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors', current ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground')}
      aria-current={current ? 'page' : undefined}
    >
      <Icon className={cn('h-4 w-4 shrink-0', current && 'text-[hsl(var(--social-accent))]')} />
      <span className="flex-1">{item.label}</span>
      {count > 0 && (
        <span className="rounded-full bg-[hsl(var(--social-accent))]/15 px-1.5 text-[11px] font-medium tabular-nums text-[hsl(var(--social-accent))]" aria-label={`${count} new`}>
          {count > 99 ? '99+' : count}
        </span>
      )}
    </button>
  );
}
