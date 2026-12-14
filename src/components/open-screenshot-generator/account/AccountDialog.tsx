"use client";

// Sign in, then browse what is stored for you.
//
// Two lists live here now, behind tabs, because "where are my projects" has two
// answers and it is one question:
//
//   In the cloud       on our backend (src/lib/cloud). We hold these, they count
//                      against a quota, and they are the only ones that can
//                      produce a share link.
//   In your <provider> in the user's own Drive or gists. We never hold a copy,
//                      there is no plan and no quota from us, and there is
//                      nothing on our side to delete. The copy in here should
//                      keep saying that.
//
// Signed out, the dialog shows SignInScreen instead: Google, GitHub, or a code
// sent by email. Google and GitHub connect storage and, with a backend, mint the
// community session the cloud list needs. An email code gives that session on
// its own, with no storage, so somebody signed in that way sees the cloud list
// and a storage tab that offers to connect Drive or GitHub. When that email
// session runs out with storage still connected, the account view offers a new
// code rather than letting the storage account stand in for it.
//
// Delete account is here too, because this is where accounts are made: the
// App Store asks for deletion inside any app that makes them (5.1.1(v)).

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CloudIcon,
  DownloadIcon,
  FolderOpenIcon,
  Loader2Icon,
  LogOutIcon,
  RefreshCwIcon,
  SearchIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { useToast } from '@/hooks/use-toast';
import { CloudProjectsPanel } from '../cloud/CloudProjectsPanel';
import { InfoTip } from '../capture/InfoTip';
import type { CloudProject } from '@/lib/cloud';
import {
  deleteAccountProject,
  fetchAccountProjectFile,
  getProvider,
  listAccountProjects,
  useAccount,
  type CloudProjectSummary,
} from '@/lib/account';
import { deleteMyAccount, type DeleteTarget } from '@/lib/discover/deleteAccount';
import { readClocks } from '@/lib/discover/clocks';
import { isAbortError } from '@/lib/discover/humanCheck';
import {
  EmailSignInError,
  forgetLapsedEmailSignIn,
  isDiscoverConfigured,
  refreshDiscoverCapabilities,
  requestEmailCode,
  setDiscoverName,
  signOutOfDiscover,
  useDiscoverSession,
} from '@/lib/discover/session';
import { useEditorPreference } from '@/lib/editorPreferences';
import { nameMatches, searchWords } from '@/lib/projectSearch';
import { cn } from '@/lib/utils';
import { SignInScreen, sendErrorText, type SentCode } from './SignInScreen';
import { HumanCheckPanel, useHumanCheck } from './HumanCheck';
import { StorageProviderButtons, StorageSignInInfo } from './StorageProviderButtons';
import { useProjectFileDownload } from './useProjectFileDownload';
import { useStorageSignIn } from './useStorageSignIn';

type AccountTab = 'cloud' | 'storage';

/** The account the delete confirmation names, as the dialog showed it when it opened. */
interface AccountToDelete extends DeleteTarget {
  name: string;
  detail?: string;
}

function targetKey(target: DeleteTarget | null): string {
  return target ? `${target.provider}:${target.accountId}:${target.viewerId}` : '';
}

interface AccountDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Shown at the top when opened from a gated action. */
  hint?: string;
  /** Load a project from the user's own storage into the editor. */
  onOpenProject?: (remoteId: string, name: string) => void;

  // --- our cloud, when this build has a backend ---------------------------
  /** Undefined hides the cloud tab entirely, leaving the dialog as it was. */
  cloud?: {
    /** A community session exists, so the cloud list can be attributed. */
    isSignedIn: boolean;
    activeProjectId: string | null;
    activeProjectName: string;
    isSaving: boolean;
    onSave: () => void;
    onOpenProject: (project: CloudProject, asCopy: boolean) => Promise<void>;
    localProjectIds: Set<string>;
  };
  /** Which list to land on. Ignored when there is no cloud tab. */
  initialTab?: AccountTab;
}

export function AccountDialog({
  open,
  onOpenChange,
  hint,
  onOpenProject,
  cloud,
  initialTab = 'cloud',
}: AccountDialogProps) {
  const { session, isSignedIn, signOut } = useAccount();
  const { session: community, capabilities, lapsed } = useDiscoverSession();
  // A session from an email code. Google and GitHub sessions follow the
  // storage account and need nothing from this dialog.
  const emailSession = community?.provider === 'email' ? community : null;
  // Keeps the sign-in screen up for its name step, after the session exists.
  const [holdSignIn, setHoldSignIn] = useState(false);
  // A code sent from the account view to somebody whose email sign-in ran out:
  // the sign-in screen takes over on its code step until they finish or leave.
  const [resume, setResume] = useState<SentCode | null>(null);
  // Captured when the confirmation opens, so the delete and any retry go to the
  // account it names even if the connection changes underneath.
  const [accountToDelete, setAccountToDelete] = useState<AccountToDelete | null>(null);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  // Lives here rather than in Settings because it is a fact about this storage,
  // not about the editor: it belongs next to the list of what is in there and
  // the account it belongs to. The value itself is still a shared preference
  // (AGENTS.md rule 25), because the syncer reads it from outside React.
  const [autoSync, setAutoSync] = useEditorPreference('accountAutoSync');
  const { toast } = useToast();
  const [tab, setTab] = useState<AccountTab>(initialTab);

  const storageSignIn = useStorageSignIn({
    open,
    /*
     * Connecting Google or GitHub from the sign-in screen is choosing the
     * account, so an email sign-in that ran out stops holding its place. Only
     * once the provider has connected, so a cancelled or failed attempt keeps
     * it, and before the session is stored, so the box hears of the new
     * account straight away. Not from Save > To your own storage, which only
     * connects somewhere to save.
     */
    beforeConnect: () => {
      if (initialTab !== 'storage') forgetLapsedEmailSignIn();
    },
    // A hint means this dialog was opened by something the person was
    // already trying to do (share a design, like a post, save a project).
    // Hand them straight back to it: leaving them parked in a project list
    // they never asked for makes signing in feel like a detour.
    onConnected: () => {
      if (hint) onOpenChange(false);
    },
  });
  const [projects, setProjects] = useState<CloudProjectSummary[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [isListing, setIsListing] = useState(false);
  const [projectToDelete, setProjectToDelete] = useState<CloudProjectSummary | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const files = useProjectFileDownload();
  /*
   * The search at the top right. It looks through every list the dialog has:
   * our cloud and the connected Drive or GitHub. While it has words, the tabs
   * step aside and both lists show their matches, one under the other.
   */
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const words = useMemo(() => searchWords(query), [query]);
  const searching = words.length > 0;
  // The dialog sits in the middle of the window, so a list that gets shorter
  // as somebody types would move the search box under their typing. A search
  // keeps the dialog's top where it was when the search began, and only the
  // bottom edge moves. Clearing it brings back the whole list at the height
  // it had then, so the dialog goes back to the middle without a jump. The
  // dialog has no transition: its classes animate every change for 200 ms,
  // which would carry it down to the middle of the shorter list and back up
  // on the first key, and wobble it on the way back. Opening and closing are
  // CSS animations, which `transition: none` leaves alone.
  const contentRef = useRef<HTMLDivElement>(null);
  const [pinnedTop, setPinnedTop] = useState<number | null>(null);
  const pinned = searching && pinnedTop !== null;
  // Something to search: the Drive or GitHub list, or the cloud's.
  const canSearch = !!session || !!cloud?.isSignedIn;
  // With nothing left to search the box goes, and so do its words, or the
  // tabs would stay hidden for a search nobody can see.
  useEffect(() => {
    if (!canSearch) setQuery('');
  }, [canSearch]);

  const handleDialogOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) storageSignIn.cancel();
    onOpenChange(nextOpen);
  };

  const refreshProjects = useCallback(async () => {
    if (!isSignedIn) return;
    setIsListing(true);
    setListError(null);
    try {
      setProjects(await listAccountProjects());
    } catch (error) {
      setListError(error instanceof Error ? error.message : "Couldn't load your projects");
    } finally {
      setIsListing(false);
    }
  }, [isSignedIn]);

  useEffect(() => {
    if (open && isSignedIn) void refreshProjects();
    if (open) {
      // Reopening from a different entry point has to land on the list that
      // entry point meant, not on whichever tab was left showing last time.
      setTab(initialTab);
      // Opened to connect storage, so not to a code step left from before.
      if (initialTab === 'storage') setResume(null);
    }
    if (!open) {
      setProjectToDelete(null);
      setHoldSignIn(false);
      setAccountToDelete(null);
      setQuery('');
    }
  }, [open, isSignedIn, refreshProjects, initialTab]);

  // Which doors the box has open can change while the editor stays open: the
  // email door shuts for a while when mail cannot go out.
  useEffect(() => {
    if (open) void refreshDiscoverCapabilities(5_000);
  }, [open]);

  /**
   * Sign out of everything this dialog shows: the email session and the
   * storage connection both, because one Sign out button that left half of it
   * signed in would be a surprise. A lapsed email sign-in is forgotten too.
   * Storage is dropped before its token is revoked, so nothing can sign in to
   * the box with it while that request is out.
   */
  const handleSignOut = async () => {
    const storage = session;
    if (!storage && !emailSession && !lapsed) return;
    signOutOfDiscover();
    if (storage) signOut();
    setProjects(null);
    setResume(null);
    try {
      if (storage) await getProvider(storage.provider).signOut(storage);
    } finally {
      toast({ title: 'Signed out' });
    }
  };

  const handleDeleteAccount = async (target: AccountToDelete) => {
    setIsDeletingAccount(true);
    try {
      await deleteMyAccount(target);
      setProjects(null);
      setResume(null);
      setAccountToDelete(null);
      handleDialogOpenChange(false);
      toast({ title: 'Account deleted', description: "You're signed out. Projects on this device are still here" });
    } catch (error) {
      if (!(error instanceof Error)) console.error('Could not delete the account', error);
      toast({
        title: "Couldn't delete your account",
        description: error instanceof Error ? error.message : 'Try again in a minute',
        variant: 'destructive',
      });
    } finally {
      setIsDeletingAccount(false);
    }
  };

  /** Drop only the storage connection, under an email session that stays. */
  const handleDisconnectStorage = async () => {
    if (!session) return;
    const label = getProvider(session.provider).label;
    try {
      await getProvider(session.provider).signOut(session);
    } finally {
      signOut();
      setProjects(null);
      toast({ title: `Disconnected from ${label}`, description: 'Your saved projects are still there' });
    }
  };

  const handleDelete = async (project: CloudProjectSummary) => {
    setIsDeleting(true);
    try {
      await deleteAccountProject(project.remoteId);
      setProjects((current) => current?.filter((p) => p.remoteId !== project.remoteId) ?? null);
      setProjectToDelete(null);
      toast({ title: `Deleted ${project.name}` });
    } catch (error) {
      toast({
        title: 'Could not delete project',
        description: error instanceof Error ? error.message : 'Try again in a moment',
        variant: 'destructive',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const providerLabel = session ? getProvider(session.provider).label : '';
  /**
   * The product the projects are actually in.
   *
   * `provider.label` is "Google" / "GitHub", which reads fine in "connected to
   * Google" and badly on a tab, where "Google" alone does not say Drive. The
   * tabs are two proper nouns and nothing else, so they stay short enough to sit
   * side by side at this dialog's width.
   */
  const storageLabel = session?.provider === 'github' ? 'GitHub' : 'Google Drive';
  /**
   * With no cloud tab there is only one list, so the Tabs root has to sit on it
   * whatever `initialTab` said. Without this, a build with no backend opens on a
   * 'cloud' tab that renders nothing and looks like an empty dialog.
   */
  const effectiveTab: AccountTab = cloud ? tab : 'storage';

  const showSignIn = holdSignIn || !!resume || (!isSignedIn && !emailSession);
  /*
   * The email form needs a box that can send mail, and an entry point that
   * wanted an account rather than storage: "save to your own storage" opens on
   * the storage tab, and a code would leave that person with no storage at all.
   */
  const emailOffered = isDiscoverConfigured() && initialTab !== 'storage';
  const emailEnabled = emailOffered && capabilities?.email === true;
  // The box paused sending codes after its mail server failed, and has not said
  // otherwise since. A code already sent still works meanwhile.
  const sendingPaused =
    (emailOffered || !!resume) && capabilities?.email === false && !!capabilities.emailPausedUntil;
  // An email sign-in that ran out while storage stayed connected.
  const lapsedWithStorage = lapsed && !emailSession && isSignedIn ? lapsed : null;

  // Signed in by email, the header is that account; storage, when connected
  // under it, is shown on its own tab with its own Disconnect.
  const emailAddress = emailSession?.email;
  const accountName = emailSession
    ? (emailSession.needsName ? emailAddress ?? 'Email account' : emailSession.viewer.name)
    : session?.account.name ?? '';
  const identityDetail = emailSession
    ? (emailSession.needsName ? undefined : emailAddress)
    : (session?.account.email || providerLabel);
  const avatarUrl = emailSession ? emailSession.viewer.avatarUrl : session?.account.avatarUrl;

  /*
   * The account the header shows, which is the one Delete account deletes: the
   * email account when signed in by code, otherwise the connected Google or
   * GitHub account. Only once this device holds a session for that very account
   * on our server, so the confirmation can pin the server's id for it: while a
   * switch of accounts is still signing in, or after a lapsed email sign-in
   * (a new code first), there is nothing to delete here yet.
   */
  const storageCommunity =
    session && community && community.provider === session.provider && community.accountId === session.account.id
      ? community
      : null;
  const shownAccount: AccountToDelete | null = emailSession
    ? {
        provider: 'email',
        accountId: emailSession.accountId,
        viewerId: emailSession.viewer.id,
        name: accountName,
        detail: identityDetail,
      }
    : session && storageCommunity
      ? {
          provider: session.provider,
          accountId: session.account.id,
          viewerId: storageCommunity.viewer.id,
          name: accountName,
          detail: identityDetail,
        }
      : null;
  const shownKey = targetKey(shownAccount);
  const canDeleteAccount = isDiscoverConfigured() && !!shownAccount;
  // A confirmation for an account the dialog no longer shows is closed, never
  // carried over to the new one.
  useEffect(() => {
    if (accountToDelete && !isDeletingAccount && targetKey(accountToDelete) !== shownKey) setAccountToDelete(null);
  }, [accountToDelete, isDeletingAccount, shownKey]);
  const avatarLetter = accountName.slice(0, 1).toUpperCase() || '?';

  const description = cloud
    ? 'Find your saved projects and manage your sign-in'
    : session
      ? `Find your projects in ${storageLabel}`
      : 'Connect storage to save projects';

  const shownProjects = projects && searching ? projects.filter((project) => nameMatches(project.name, words)) : projects;
  // A search shows the cloud's list above this one, so this one needs a heading then.
  const storageHeading = !cloud ? `Projects in your ${storageLabel}` : searching ? `In ${storageLabel}` : null;

  const storageList = (
    <>
      <div className="mb-2 flex items-center justify-between">
        {/* With tabs and no search, the tab above already says where these
            are, so there is no heading. */}
        {storageHeading && <h3 className="text-sm font-medium">{storageHeading}</h3>}
        <Button
          variant="ghost"
          size="sm"
          className={storageHeading ? undefined : 'ml-auto'}
          onClick={refreshProjects}
          aria-label="Refresh projects"
          disabled={isListing}
        >
          {isListing ? (
            <Loader2Icon className="h-4 w-4 animate-spin" />
          ) : (
            <RefreshCwIcon className="h-4 w-4" />
          )}
        </Button>
      </div>

      {listError && <p className="text-sm text-destructive">{listError}</p>}

      {!listError && isListing && !projects && (
        <p className="py-6 text-center text-sm text-muted-foreground">Loading projects…</p>
      )}

      {!listError && projects?.length === 0 && (
        <p className="py-6 text-center text-sm text-muted-foreground">
          To save a project here, go to Save &gt; To your own storage
        </p>
      )}

      {!listError && !!projects?.length && shownProjects?.length === 0 && (
        <p className="py-3 text-center text-sm text-muted-foreground">
          No projects match &quot;{query.trim()}&quot;
        </p>
      )}

      {!!shownProjects?.length && (
        <ul className="max-h-60 space-y-1 overflow-y-auto pr-1">
          {shownProjects.map((project) => (
            <li
              key={project.remoteId}
              className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{project.name}</p>
                <p className="text-xs text-muted-foreground">
                  {project.modifiedAt.toLocaleString()}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                title="Download the project file"
                disabled={files.isDownloading(project.remoteId)}
                onClick={() =>
                  void files.download(project.remoteId, project.name, () => fetchAccountProjectFile(project.remoteId))
                }
              >
                {files.isDownloading(project.remoteId) ? (
                  <Loader2Icon className="h-4 w-4 animate-spin" />
                ) : (
                  <DownloadIcon className="h-4 w-4" />
                )}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                title="Open this project"
                onClick={() => {
                  onOpenProject?.(project.remoteId, project.name);
                  onOpenChange(false);
                }}
              >
                <FolderOpenIcon className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                title="Delete from your storage"
                onClick={() => setProjectToDelete(project)}
              >
                <Trash2Icon className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </>
  );

  /** Signed in by email with no storage yet: the way to add it. */
  const connectStorage = (
    <div className="space-y-3">
      {hint && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">{hint}</p>
      )}
      <div className="flex items-start gap-1">
        <p className="text-sm text-muted-foreground">Save projects to your Google Drive or GitHub</p>
        <StorageSignInInfo />
      </div>
      <StorageProviderButtons signIn={storageSignIn} variant="panel" />
    </div>
  );

  return (
    <>
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      {showSignIn ? (
        <SignInScreen
          open={open}
          storage={storageSignIn}
          hint={hint}
          // A code sent from the account view goes on to its code step
          // whatever the entry point.
          emailEnabled={emailEnabled || !!resume}
          emailOffered={emailOffered || !!resume}
          sendingPaused={sendingPaused}
          hasBackend={isDiscoverConfigured()}
          lapsedEmail={isSignedIn ? undefined : lapsed?.email}
          resume={resume}
          onLeaveResume={() => setResume(null)}
          onHold={setHoldSignIn}
          onEmailSignedIn={({ email, isNew }) => {
            setResume(null);
            toast({ title: isNew ? 'Account created' : 'Signed in', description: email });
            // Same as a storage sign-in: back to whatever asked for it.
            if (hint) onOpenChange(false);
          }}
        />
      ) : (
      <DialogContent
        ref={contentRef}
        className="outline-none sm:max-w-lg"
        style={
          {
            transition: 'none',
            ...(pinned && {
              top: pinnedTop,
              '--tw-translate-y': '0px',
              maxHeight: `calc(100dvh - ${pinnedTop}px - 1rem)`,
              overflowY: 'auto',
            }),
          } as React.CSSProperties
        }
        // The dialog takes the first focus itself rather than its first control.
        // After a code typed or pasted on the sign-in screen the browser treats
        // any focus as keyboard focus, so the (i) beside the description would
        // open its tooltip over Sign out, and a focused search box would bring
        // up the keyboard on a tablet. Tab reaches the search box, then the (i).
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
        }}
        // Escape in the search empties it first, and the next one closes the dialog.
        onEscapeKeyDown={(event) => {
          if (query && document.activeElement === searchRef.current) {
            event.preventDefault();
            setQuery('');
          }
        }}
      >
        <DialogHeader>
          {/* The search sits at the top right, clear of the close button, and
              under the title on a narrow screen. */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:pr-6">
            <DialogTitle className="flex items-center gap-2">
              <CloudIcon className="h-5 w-5" />
              Your account
            </DialogTitle>
            {canSearch && (
              <div className="relative sm:w-56">
                <SearchIcon
                  aria-hidden
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  ref={searchRef}
                  value={query}
                  onChange={(event) => {
                    const next = event.target.value;
                    // Measured before the list changes, where the dialog still sits in the middle.
                    if (!searching && searchWords(next).length && contentRef.current) {
                      setPinnedTop(contentRef.current.getBoundingClientRect().top);
                    }
                    setQuery(next);
                  }}
                  placeholder="Search saved projects"
                  aria-label="Search saved projects"
                  autoComplete="off"
                  spellCheck={false}
                  enterKeyHint="search"
                  className={cn('h-8 pl-8 text-sm', query ? 'pr-7' : 'pr-2')}
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      searchRef.current?.focus();
                    }}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                    title="Clear search"
                    aria-label="Clear search"
                  >
                    <XIcon className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="flex items-center justify-center gap-1 sm:justify-start">
            <DialogDescription>{description}</DialogDescription>
            {cloud && (
              <InfoTip label="Where projects are saved">
                <p>Cloud projects are stored by Open Screenshot Generator and can be shared by link</p>
                <p>Projects in Your storage stay in your Google Drive or GitHub</p>
              </InfoTip>
            )}
          </div>
        </DialogHeader>

        {/*
         * One Tabs root either way, with the list of triggers rendered only
         * when there is a second list to switch to. That keeps the storage
         * panel inside a Tabs context in both shapes (a bare TabsContent
         * throws), and `effectiveTab` is what stops a build with no backend
         * from sitting on a 'cloud' tab that does not exist.
         */}
        <Tabs
          value={effectiveTab}
          onValueChange={(next) => setTab(next as AccountTab)}
          // A grid item, so without min-w-0 one long unbroken address in
          // the header widens the whole dialog instead of truncating.
          className="min-w-0 space-y-4"
        >
          <div className="flex items-center gap-3 rounded-md border p-3">
            <Avatar className="h-10 w-10">
              {avatarUrl && <AvatarImage src={avatarUrl} alt="" />}
              <AvatarFallback>{avatarLetter}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{accountName}</p>
              {identityDetail && <p className="truncate text-xs text-muted-foreground">{identityDetail}</p>}
            </div>
            <Button variant="outline" size="sm" onClick={handleSignOut}>
              <LogOutIcon className="mr-1.5 h-4 w-4" />
              Sign out
            </Button>
          </div>

          {lapsedWithStorage && (
            <SignInAgainRow
              open={open}
              email={lapsedWithStorage.email}
              emailOpen={capabilities?.email === true}
              onSent={setResume}
            />
          )}

          {emailSession?.needsName && <AddNameRow />}

          {/* Directly under the account and above the tabs, because it is a
              fact about the connection rather than about whichever list is
              showing: it applies to the projects in that storage no matter
              which tab somebody happens to be on. It is also the only place
              that answers "why has nothing synced", so burying it under a
              scrolling list would be the wrong half of the dialog. */}
          {session && (
            <div className="flex items-start justify-between gap-3 rounded-md border p-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <Label htmlFor="account-auto-sync" className="text-sm font-medium">
                    Keep saved projects up to date
                  </Label>
                  <InfoTip label="How automatic updates work">
                    <p>Edits are saved a few seconds after you stop working</p>
                    <p>Use Save to upload a new project or remove unused files</p>
                  </InfoTip>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Save edits automatically to {storageLabel}
                </p>
              </div>
              <Switch
                id="account-auto-sync"
                checked={autoSync}
                onCheckedChange={setAutoSync}
                aria-label="Keep saved projects up to date"
              />
            </div>
          )}

          {/* Tabs only when there are two lists to choose between. With no
              backend configured this renders exactly the single list it
              always did. A search shows both lists at once, so the tabs
              step aside while it has words. */}
          {cloud && (
            <TabsList className={cn('grid w-full grid-cols-2', searching && 'hidden')}>
              <TabsTrigger value="cloud">Cloud</TabsTrigger>
              <TabsTrigger value="storage">{session ? storageLabel : 'Your storage'}</TabsTrigger>
            </TabsList>
          )}

          {/*
           * During a search both panels are mounted, the one whose tab is not
           * selected too (`forceMount`), and `hidden` leaves out a list with
           * nothing to search. Otherwise only the selected tab's panel is.
           */}
          {cloud && (
            // No bare `flex` on TabsContent: it defeats [hidden]{display:none}
            // and the inactive panel leaks its spacing into the active one.
            <TabsContent value="cloud" className="mt-0" forceMount={searching || undefined}>
              <CloudProjectsPanel
                isVisible={open && (tab === 'cloud' || searching)}
                isSignedIn={cloud.isSignedIn}
                signedOutText={lapsedWithStorage ? 'Sign in again above to see your cloud projects' : undefined}
                activeProjectId={cloud.activeProjectId}
                activeProjectName={cloud.activeProjectName}
                isSaving={cloud.isSaving}
                onSave={cloud.onSave}
                onOpenProject={cloud.onOpenProject}
                localProjectIds={cloud.localProjectIds}
                onOpened={() => onOpenChange(false)}
                query={query}
              />
            </TabsContent>
          )}

          <TabsContent
            value="storage"
            className="mt-0"
            forceMount={searching || undefined}
            hidden={searching ? !session : effectiveTab !== 'storage'}
          >
            {session ? (
              <>
                {emailSession && !searching && (
                  <div className="mb-3 flex items-center justify-between gap-3 text-xs text-muted-foreground">
                    <span className="min-w-0 truncate">
                      {storageLabel} account: {session.account.name}
                    </span>
                    <Button variant="ghost" size="sm" className="h-7 shrink-0 px-2 text-xs" onClick={handleDisconnectStorage}>
                      Disconnect
                    </Button>
                  </div>
                )}
                {storageList}
              </>
            ) : (
              connectStorage
            )}
          </TabsContent>
        </Tabs>

        <DialogFooter className={canDeleteAccount ? 'gap-2 sm:justify-between sm:space-x-0' : undefined}>
          {canDeleteAccount && (
            <Button
              variant="ghost"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => setAccountToDelete(shownAccount)}
            >
              <Trash2Icon className="mr-1.5 h-4 w-4" />
              Delete account
            </Button>
          )}
          <Button variant="outline" onClick={() => handleDialogOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
      )}
    </Dialog>

    <AlertDialog
      open={!!accountToDelete}
      onOpenChange={(next) => {
        if (!next && !isDeletingAccount) setAccountToDelete(null);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete your account?</AlertDialogTitle>
          {accountToDelete && (
            <div className="flex min-w-0 items-baseline gap-2 rounded-md border px-3 py-2 text-sm">
              <span className="min-w-0 truncate font-medium">{accountToDelete.name}</span>
              {accountToDelete.detail && (
                <span className="min-w-0 truncate text-muted-foreground">{accountToDelete.detail}</span>
              )}
            </div>
          )}
          <AlertDialogDescription>
            This deletes your account and everything it keeps on our server: cloud projects, Discover posts,
            comments, likes and follows. You&apos;ll be signed out on this device. Projects on this device and in
            your Google Drive or GitHub stay. You can&apos;t undo this
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isDeletingAccount}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            disabled={isDeletingAccount}
            onClick={(event) => {
              // Keep the dialog up until the server answers.
              event.preventDefault();
              if (accountToDelete) void handleDeleteAccount(accountToDelete);
            }}
          >
            {isDeletingAccount && <Loader2Icon className="mr-1.5 h-4 w-4 animate-spin" />}
            Delete account
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

    <AlertDialog
      open={!!projectToDelete}
      onOpenChange={(next) => {
        if (!next && !isDeleting) setProjectToDelete(null);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete from {providerLabel || 'your storage'}?</AlertDialogTitle>
          <AlertDialogDescription>
            Deleting &quot;{projectToDelete?.name}&quot; from {storageLabel} is permanent. Your local copy stays on this device
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            disabled={isDeleting}
            onClick={(event) => {
              // Keep the dialog up until the request finishes.
              event.preventDefault();
              if (projectToDelete) void handleDelete(projectToDelete);
            }}
          >
            {isDeleting && <Loader2Icon className="mr-1.5 h-4 w-4 animate-spin" />}
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  );
}

/**
 * An email sign-in that ran out while Drive or GitHub stayed connected.
 *
 * A new code is the way back to that account. The storage account is not
 * offered in its place: it can be a different account on our server, with
 * other cloud projects, and switching to it is not something to do quietly.
 * Sign out, above, is the way to start over with something else.
 */
function SignInAgainRow({
  open,
  email,
  emailOpen,
  onSent,
}: {
  /** The dialog is open. Closing it stops a check, even while the row fades out. */
  open: boolean;
  email: string;
  /** The box can send mail right now. */
  emailOpen: boolean;
  onSent: (sent: SentCode) => void;
}) {
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The puzzle the box asks for after too many tries (HumanCheck.tsx).
  const check = useHumanCheck(open);

  const send = async () => {
    if (isSending) return;
    setIsSending(true);
    setError(null);
    const askedAt = readClocks();
    try {
      const sent = await check.run((proof) => requestEmailCode(email, proof));
      onSent({ email, resendAfter: sent.resendAfter, expiresIn: sent.expiresIn, askedAt });
    } catch (err) {
      // The row went away while the check was running.
      if (isAbortError(err)) return;
      // A code went out moments ago: straight to the box for it. How long that
      // code works is not known here, so the code step does not say.
      if (err instanceof EmailSignInError && err.reason === 'wait') {
        onSent({ email, resendAfter: err.retryAfter, expiresIn: 0, askedAt });
      } else if (err instanceof EmailSignInError && err.reason === 'off') {
        setError("Email sign-in isn't working right now. Try again later");
      } else {
        setError(sendErrorText(err));
      }
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">Your email sign-in ended</p>
        <p className="mt-1 break-words text-xs text-muted-foreground">
          Send a new code to {email} to get back to your cloud projects
        </p>
      </div>
      {emailOpen ? (
        <Button size="sm" onClick={() => void send()} disabled={isSending}>
          {isSending && check.view.phase !== 'ask' && <Loader2Icon className="mr-1.5 h-4 w-4 animate-spin" />}
          Send code
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground">Email sign-in isn&apos;t working right now. Try again later</p>
      )}
      <HumanCheckPanel view={check.view} onConfirm={check.confirm} compact />
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * A name for an account made with an email code that skipped the name step.
 * Without one, Discover shows the handle the account was given.
 */
function AddNameRow() {
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const value = name.trim();
    if (!value || isSaving) return;
    setIsSaving(true);
    try {
      await setDiscoverName(value);
      toast({ title: 'Name saved' });
    } catch (error) {
      console.error('Could not save the account name', error);
      toast({ title: 'Could not save your name', description: 'Try again in a moment', variant: 'destructive' });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-2 rounded-md border p-3">
      <div className="flex items-center gap-1">
        <Label htmlFor="account-name" className="text-sm font-medium">
          Add your name
        </Label>
        <InfoTip label="Who can see your name">
          <p>People will see this name on your Discover posts and when you edit together</p>
        </InfoTip>
      </div>
      <div className="flex items-center gap-2">
        <Input
          id="account-name"
          value={name}
          maxLength={60}
          autoComplete="name"
          placeholder="Your name"
          className="h-9"
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" size="sm" disabled={!name.trim() || isSaving}>
          {isSaving && <Loader2Icon className="mr-1.5 h-4 w-4 animate-spin" />}
          Save
        </Button>
      </div>
    </form>
  );
}
