"use client";

// Growth: how the app is doing on the App Store or Google Play, in the same
// window as the screenshots that sell it. It is one of the views the activity
// bar switches between (ActivityBar.tsx), beside the editor.
//
// It reads App Store Connect and Google Play with the keys the upload dialog
// already has, keeps everything in a database on this computer
// (src/lib/growth/db.ts), and works out the insights here without any AI. AI is
// used where it writes something: a review reply, a listing field, a report
// summary, an answer. The picker lists the App Store Connect account's apps and
// the Google Play app of the service account key (Play has no list of apps to
// ask for, so the upload dialog's package name names it).
//
// What no store dashboard can do, and this one does, is tie the numbers back
// to the designs: every screenshot upload from the editor lands on the
// timeline, and the overview measures the conversion rate before and after the
// version carrying it went live.
//
// Only real apps are shown. Without one (the web build, which cannot reach the
// stores, or the desktop app before a key is connected) every screen is
// there and empty, and each action is disabled with the reason (`blocked`).
// Competitors and Keywords are the exceptions: they read Apple's public
// lookup and search, which need no key, so they work everywhere.
//
// Growth opens on Ask AI, whose assistant sets Growth up in a browser beside
// the chat and answers questions about the numbers (setup/assistant.ts). This
// view hands the assistant what it knows and can do (`configureAssistant`):
// the keys and settings, saving them, and a refresh it can wait for.
//
// The view stays mounted once opened, so the section, its filters and a sync
// under way are still there after a visit to the editor. What only counts
// while the view shows (insights marked as seen, the automatic sync check)
// follows `active`.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3Icon,
  BotIcon,
  CalendarClockIcon,
  ExternalLinkIcon,
  EyeIcon,
  FileTextIcon,
  GlobeIcon,
  LayoutDashboardIcon,
  LightbulbIcon,
  ListOrderedIcon,
  Loader2Icon,
  MessageSquareIcon,
  MessageSquareReplyIcon,
  PlugIcon,
  RefreshCwIcon,
  SearchIcon,
  SparklesIcon,
  SquareIcon,
  StarIcon,
  SunIcon,
  TypeIcon,
  UsersIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { openExternal } from '@/lib/desktop';
import { track } from '@/lib/analytics';
import {
  growthAiInUse,
  growthAiLabel,
  growthAiUnavailableReason,
  isGrowthAiAvailable,
  onGrowthAiChange,
  runAssistantTurn,
} from '@/lib/growth/ai';
import { listApps, type AscApp } from '@/lib/growth/asc';
import { addDays, formatWindow, today } from '@/lib/growth/dates';
import { onGrowthChange, readMeta, writeMeta } from '@/lib/growth/db';
import { buildDigest } from '@/lib/growth/digest';
import { formatAgo } from '@/lib/growth/format';
import { buildInsights } from '@/lib/growth/insights';
import { checkListing } from '@/lib/growth/listingChecks';
import { EMPTY_GROWTH_DATA } from '@/lib/growth/loadData';
import { completeThrough, defaultWindow, indexRecords } from '@/lib/growth/metrics';
import { getGrowthSettings, setGrowthSettings, useGrowthSettings } from '@/lib/growth/settings';
import { localDay, manualCounts, useManualTodos } from '@/lib/growth/manualTodos';
import { configureAssistant, useAssistantNeedsYou, type RefreshResult } from '@/lib/growth/setup/assistant';
import { isSyncing, metaKeys, stopAppSync, syncApp } from '@/lib/growth/sync';
import { bucketFromUri } from '@/lib/growth/play';
import { syncPlayApp } from '@/lib/growth/playSync';
import { STORE_WORDS, isPlayApp, playAppId, storeOf, type GrowthStore } from '@/lib/growth/stores';
import { autoSyncDueAt, dueForAutoSync, forgetAutoSync, noteAutoSync, waitUntil } from '@/lib/growth/autoSync';
import { noteUserStop, stopHeldUntil } from '@/lib/growth/userStops';
import { appsListKey, markInsightsSeen } from '@/lib/growth/monitor';
import type { GrowthApp, SyncProgress, SyncStatus } from '@/lib/growth/types';
import { useGrowthData } from '@/lib/growth/useGrowthData';
import { isScreenshotChange } from '@/lib/growth/rivals';
import { RIVAL_NEWS_DAYS } from '@/lib/growth/rivalWatch';
import { useRivals } from '@/lib/growth/useRivals';
import { useKeywords } from '@/lib/growth/useKeywords';
import { keywordDigest } from '@/lib/growth/keywords';
import { clearUntoldReviews } from '@/lib/growth/reviewAlerts';
import { statusCounts } from '@/lib/growth/reviewInbox';
import { useReviewInbox } from '@/lib/growth/useReviewInbox';
import {
  forgetAppStoreToken,
  forgetPlayToken,
  getStoreCredentials,
  isStorePublishingAvailable,
  serviceAccountEmail,
  setAppStoreCredentials,
  setPlayCredentials,
  useStoreCredentials,
} from '@/lib/publish';
import { cn } from '@/lib/utils';
import { SidePanel, useSidePanelShape } from '../SidePanel';
import { GrowthAsk } from './GrowthAsk';
import { GrowthCompetitors } from './GrowthCompetitors';
import { FEEDS, GrowthConnect, STATE_LABEL } from './GrowthConnect';
import { GrowthInsights } from './GrowthInsights';
import { GrowthKeywords } from './GrowthKeywords';
import { GrowthListing } from './GrowthListing';
import { GrowthMarkets } from './GrowthMarkets';
import { GrowthOverview } from './GrowthOverview';
import { GrowthReports } from './GrowthReports';
import { GrowthRatings } from './GrowthRatings';
import { GrowthReplies } from './GrowthReplies';
import { GrowthReviewSummary } from './GrowthReviewSummary';
import { GrowthReviews } from './GrowthReviews';
import { GrowthRivalReviews } from './GrowthRivalReviews';
import { Gated, GrowthProvider, StoreImage, type GrowthTab, type GrowthTabOptions, type GrowthView, type OpenProject } from './GrowthShared';
import { GrowthTimeline } from './GrowthTimeline';
import { GrowthTopCharts } from './GrowthTopCharts';
import { GrowthToday, TodayAppStack } from './GrowthToday';

const DESKTOP_URL = 'https://openscrgen.app';

/** Stands in for the app while there is none, so every screen can draw itself empty. */
const NO_APP: GrowthApp = { id: '', name: 'Your app', bundleId: '' };

/** The desktop app has a store key saved, so Growth has apps to show. */
function hasStoreKey(): boolean {
  if (!isStorePublishingAvailable()) return false;
  const saved = getStoreCredentials();
  return !!saved.appstore || !!saved.playstore?.packageName.trim();
}

const RANGES = [
  { days: 7, label: 'Last 7 days' },
  { days: 28, label: 'Last 28 days' },
  { days: 90, label: 'Last 90 days' },
  { days: 365, label: 'Last 12 months' },
];

interface NavItem {
  tab: GrowthTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

/** The sections, in groups. A group with a label gets a heading over its buttons. */
const NAV: Array<{ label?: string; items: NavItem[] }> = [
  {
    items: [
      { tab: 'today', label: 'Today', icon: SunIcon },
      { tab: 'ask', label: 'Ask AI', icon: BotIcon },
      { tab: 'overview', label: 'Overview', icon: LayoutDashboardIcon },
      { tab: 'insights', label: 'Insights', icon: LightbulbIcon },
    ],
  },
  {
    label: 'Ratings and reviews',
    items: [
      { tab: 'ratings', label: 'Ratings', icon: StarIcon },
      { tab: 'reviews', label: 'Reviews', icon: MessageSquareIcon },
      { tab: 'review-summary', label: 'Review summary', icon: SparklesIcon },
      { tab: 'rival-reviews', label: 'Competitor reviews', icon: UsersIcon },
      { tab: 'replies', label: 'Replies', icon: MessageSquareReplyIcon },
    ],
  },
  {
    items: [
      { tab: 'keywords', label: 'Keywords', icon: SearchIcon },
      { tab: 'listing', label: 'Store page', icon: TypeIcon },
      { tab: 'competitors', label: 'Competitors', icon: EyeIcon },
      { tab: 'charts', label: 'Charts', icon: ListOrderedIcon },
      { tab: 'markets', label: 'Countries', icon: GlobeIcon },
      { tab: 'timeline', label: 'Timeline', icon: CalendarClockIcon },
      { tab: 'reports', label: 'Reports', icon: FileTextIcon },
    ],
  },
];

const SETUP: NavItem = { tab: 'connect', label: 'Setup', icon: PlugIcon };

const REVIEW_TABS: GrowthTab[] = NAV.find((group) => group.label === 'Ratings and reviews')!.items.map((item) => item.tab);

/** A section to show, from whoever switched to Growth. A new nonce navigates again. */
export interface GrowthRequest {
  tab: GrowthTab;
  options?: GrowthTabOptions;
  nonce: number;
}

export interface GrowthWorkspaceProps {
  /** True while Growth is the view on screen. */
  active: boolean;
  request?: GrowthRequest | null;
  /** Open the upload dialog. */
  onPublish: () => void;
  /** Start translating the screenshots into these App Store Connect locales. */
  onLocalize: (storeLocales: string[]) => void;
  /** Hand a question to the Claude Code or Codex agent. Absent when neither can run. */
  onAskAgent?: (question: string) => void;
  /** Why the agent cannot take a question here, when onAskAgent is absent for a reason other than the CLIs. */
  agentUnavailable?: string;
  /** Open a saved project, from a screenshots event on the timeline. */
  onOpenProject?: (projectId: string) => void;
  /** The project open in the editor, for Competitors to show beside the apps followed. */
  openProject?: () => OpenProject | null;
}

export function GrowthWorkspace({ active, request, onPublish, onLocalize, onAskAgent, agentUnavailable, onOpenProject, openProject }: GrowthWorkspaceProps) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const desktop = mounted && isStorePublishingAvailable();
  const { credentials } = useStoreCredentials();
  const key = credentials.appstore;
  const playKey = credentials.playstore;
  const [settings, setSettings] = useGrowthSettings();

  const [apps, setApps] = useState<AscApp[]>([]);
  // Null until the account's apps have been asked for with this key.
  const [appsListed, setAppsListed] = useState<string | null>(null);
  const [appsError, setAppsError] = useState<string | null>(null);
  // Today once a store key is saved, so every app is one look away. Before
  // that Ask AI, whose assistant does the setup. The view mounts on its first
  // visit, long after the page has loaded, so the keys can be read here.
  const [tab, setTab] = useState<GrowthTab>(() => request?.tab ?? (hasStoreKey() ? 'today' : 'ask'));
  const [tabOptions, setTabOptions] = useState<GrowthTabOptions>(request?.options ?? {});
  // Bumped on every navigation, so going to the tab already open with new
  // options (a filter from an insight card) starts that screen afresh.
  const [navEpoch, setNavEpoch] = useState(0);
  const [rangeDays, setRangeDays] = useState(28);
  // One entry per app with a sync running in this view. Per app, because a
  // sync carries on when the picker moves to another app, and its progress,
  // its feed states and its Stop belong to the app it is reading.
  const [syncs, setSyncs] = useState<Record<string, { progress: SyncProgress | null; status: SyncStatus | null }>>({});
  const controllers = useRef(new Map<string, AbortController>());
  // The apps whose sync the user stopped, and stopSync, which every Stop of a
  // sync calls. Such a stop counts as an automatic sync's attempt, so none
  // starts again for a while. Before, the stopped attempt was forgotten and
  // the view started the app again within two seconds, so Stop on an app due
  // a refresh never stuck (found by the tenth audit's e2e). The Stop is
  // stored too, for the other windows: the main window's monitor started an
  // app stopped in a tab window again (the twelfth audit's sweep).
  const stoppedByUser = useRef(new Set<string>());
  const stopSync = useCallback((id: string) => {
    const stop = controllers.current.get(id);
    if (!stop) return;
    stoppedByUser.current.add(id);
    noteUserStop('sync', id);
    stop.abort();
    // The sync itself, also one the background monitor started that this
    // view joined: stopping the view's own wait left that one running.
    stopAppSync(id);
  }, []);
  // The sync running per app in this view, for the assistant to wait on.
  const syncWork = useRef(new Map<string, Promise<SyncStatus>>());
  // Apps that owe a sync since Setup changed what a sync reads (syncAfterSetup).
  // Kept per app until a sync that began after the change, not until the app
  // on screen changes: a sync carries on when another app is picked.
  const owed = useRef(new Set<string>());
  const latestRunOwed = useRef<() => void>(() => undefined);
  // Ticks every ten minutes while the view shows, so Growth left on screen
  // all day still syncs when its numbers get old. With the editor in front,
  // the background monitor does that instead (monitor.ts).
  const [staleCheck, setStaleCheck] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setStaleCheck((value) => value + 1), 10 * 60_000);
    return () => window.clearInterval(timer);
  }, [active]);

  const goTo = useCallback((next: GrowthTab, options?: GrowthTabOptions) => {
    setTab(next);
    setTabOptions(options ?? {});
    setNavEpoch((value) => value + 1);
  }, []);

  useEffect(() => {
    if (request) goTo(request.tab, request.options);
    // Only a new request navigates; the same one again on a re-render does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.nonce]);

  useEffect(() => {
    if (!active) return;
    track('growth_open', { connected: (!!key || !!playKey) && desktop });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // The Google Play app of the service account key, named after its store
  // page once a refresh has read it (playSync.ts keeps the name and icon).
  const playPackage = desktop ? playKey?.packageName.trim() || null : null;
  const playId = playPackage ? playAppId(playPackage) : null;
  const [playMeta, setPlayMeta] = useState<{ name?: string; iconUrl?: string | null } | null>(null);
  useEffect(() => {
    setPlayMeta(null);
    if (!playId) return;
    let cancelled = false;
    const read = () =>
      void readMeta<{ name?: string; iconUrl?: string | null }>(metaKeys.playApp(playId)).then((value) => {
        if (!cancelled) setPlayMeta(value ?? null);
      });
    read();
    const unsubscribe = onGrowthChange((changed) => {
      if (changed === null || changed === playId) read();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [playId]);
  const playApp: GrowthApp | null = useMemo(
    () =>
      playId && playPackage
        ? { id: playId, name: playMeta?.name || playPackage, bundleId: playPackage, iconUrl: playMeta?.iconUrl ?? undefined }
        : null,
    [playId, playPackage, playMeta]
  );

  // The apps on the account: the last list at once, then a fresh one.
  const keyId = key ? `${key.issuerId}:${key.keyId}` : null;
  useEffect(() => {
    if (!desktop || !key) {
      setApps([]);
      setAppsListed(null);
      setAppsError(null);
      return;
    }
    let cancelled = false;
    const cacheKey = appsListKey(key);
    void readMeta<AscApp[]>(cacheKey).then((cached) => {
      if (!cancelled && cached?.length) setApps(cached);
    });
    void listApps(key)
      .then(async (list) => {
        if (cancelled) return;
        setApps(list);
        setAppsError(null);
        await writeMeta(cacheKey, list);
      })
      .catch((error) => {
        console.error('Listing the App Store Connect apps failed', error);
        if (!cancelled) setAppsError(error instanceof Error ? error.message : 'Your apps could not be loaded');
      })
      .finally(() => {
        if (!cancelled) setAppsListed(keyId);
      });
    return () => {
      cancelled = true;
    };
    // The key object is rebuilt on every store change; its ids are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktop, keyId]);

  const picked: GrowthApp | null = useMemo(
    () =>
      apps.find((choice) => choice.id === settings.appId) ??
      (playApp && playApp.id === settings.appId ? playApp : null) ??
      apps[0] ??
      playApp ??
      null,
    [apps, playApp, settings.appId]
  );
  const app = picked ?? NO_APP;
  const ascApp = picked ? apps.find((entry) => entry.id === picked.id) : undefined;
  const store = picked ? storeOf(picked.id) : 'appstore';
  const words = STORE_WORDS[store];
  const anyApps = apps.length > 0 || !!playApp;

  // Competitors follow the app on show. Until the apps have loaded there is
  // no telling which app that is, so no list is read before then.
  const appKnown = mounted && (!!picked || !desktop || (!key && !playApp) || !!appsError || appsListed === keyId);
  const rivalOwner = picked?.id ?? '';
  const rivals = useRivals(appKnown ? rivalOwner : null);
  // The keyword ranks of an App Store app, for what Ask AI answers from.
  // Ask AI's few lines about keywords, for either store: a Google Play app's list is read too (the web build has none).
  const keywordState = useKeywords(appKnown && picked ? rivalOwner : null, { days: 40, searches: false });

  const loadedData = useGrowthData(picked);
  // With no app there is nothing to wait for: the screens draw empty at once.
  const data = picked ? loadedData : { ...EMPTY_GROWTH_DATA, loaded: true, reload: loadedData.reload };
  const { reload } = loadedData;
  const running = syncs[app.id];
  const syncing = !!running;
  const progress = running?.progress ?? null;
  const status = running?.status ?? data.status;

  // Why an action on the app cannot run, most basic first.
  const appReason: string | null = !mounted
    ? 'Loading'
    : !desktop
      ? 'Growth works in the desktop app only'
      : picked
        ? null
        : !key
          ? 'Add your App Store Connect API key or Google Play service account key under Setup first'
          : appsError
            ? 'App Store Connect did not send your apps. Check your API key under Setup'
            : appsListed !== keyId
              ? 'Loading your apps from App Store Connect'
              : 'Your App Store Connect account has no apps yet';

  // Any app of the account, not only the one in the picker: Today refreshes
  // them all.
  // `onItsOwn`: nobody pressed Refresh (exclusiveSync in sync.ts).
  const runSyncFor = useCallback((target: GrowthApp | null, how: { onItsOwn?: boolean } = {}): Promise<SyncStatus> | undefined => {
    // Read at call time rather than from the render: a key saved a moment ago
    // under Setup is in the store before this component re-renders.
    const latest = getStoreCredentials();
    if (!desktop || !target) return undefined;
    const id = target.id;
    const play = isPlayApp(id);
    const playCredentials = play && latest.playstore && playAppId(latest.playstore.packageName) === id ? latest.playstore : null;
    const targetAsc = play ? undefined : apps.find((entry) => entry.id === id);
    if (play ? !playCredentials : !latest.appstore || !targetAsc) return undefined;
    // A sync the background monitor started is joined (syncApp hands back the
    // one running), so the header shows it rather than a Refresh that does nothing.
    if (controllers.current.has(id)) return syncWork.current.get(id);
    // Every sync that starts counts as an attempt, the user's own too (autoSync.ts).
    // Today looks again the moment a refresh ends, before it has read the new
    // numbers, and an app the user had just refreshed looked due again then.
    noteAutoSync(id);
    // A sync that starts now reads the settings as they are, and pays what
    // the app owed. One joined began earlier, so the debt stays for after it.
    if (!isSyncing(id)) owed.current.delete(id);
    const stop = new AbortController();
    controllers.current.set(id, stop);
    const patch = (value: { progress?: SyncProgress | null; status?: SyncStatus | null }) =>
      setSyncs((all) => (all[id] ? { ...all, [id]: { ...all[id], ...value } } : all));
    setSyncs((all) => ({ ...all, [id]: { progress: null, status: null } }));
    const current = getGrowthSettings();
    const callbacks = {
      historyDays: current.historyDays,
      signal: stop.signal,
      onItsOwn: how.onItsOwn,
      onStatus: (next: SyncStatus) => patch({ status: next }),
      onProgress: (next: SyncProgress | null) => patch({ progress: next }),
    };
    const work = playCredentials
      ? syncPlayApp({ ...callbacks, credentials: playCredentials, app: target, bucket: bucketFromUri(current.playReportsUri) })
      : syncApp({ ...callbacks, credentials: latest.appstore!, app: targetAsc!, allApps: apps, vendorNumber: current.vendorNumber });
    syncWork.current.set(id, work);
    void work
      .catch((error) => console.error('Growth sync failed', error))
      .finally(() => {
        if (syncWork.current.get(id) === work) syncWork.current.delete(id);
        // Stopped by the user: no automatic sync for a while, as after any
        // attempt. Stopped as the view went: showing it again tries again.
        if (stoppedByUser.current.delete(id)) noteAutoSync(id);
        else if (stop.signal.aborted) forgetAutoSync(id);
        controllers.current.delete(id);
        setSyncs((all) => {
          const next = { ...all };
          delete next[id];
          return next;
        });
        reload();
        // The latest runOwed, which reads the app on screen now. A stopped
        // sync leaves its debt for the next one.
        if (!stop.signal.aborted) latestRunOwed.current();
      });
    return work;
  }, [desktop, apps, reload]);

  const runSync = useCallback(() => runSyncFor(picked), [runSyncFor, picked]);

  // Today's Refresh all: one app after another, never side by side, as the
  // background monitor does, so a refresh of ten apps never runs ten at once.
  const [refreshing, setRefreshing] = useState<{ appId: string; index: number; total: number } | null>(null);
  const refreshStop = useRef<AbortController | null>(null);
  const latestRunSyncFor = useRef(runSyncFor);
  latestRunSyncFor.current = runSyncFor;
  const everyAppRef = useRef<GrowthApp[]>([]);
  const refreshApps = useCallback((appIds: string[], how: { onItsOwn?: boolean } = {}) => {
    if (refreshStop.current) return;
    const list = everyAppRef.current.filter((entry) => appIds.includes(entry.id));
    if (list.length === 0) return;
    const stop = new AbortController();
    refreshStop.current = stop;
    void (async () => {
      try {
        for (const [index, target] of list.entries()) {
          if (stop.signal.aborted) break;
          setRefreshing({ appId: target.id, index, total: list.length });
          const work = latestRunSyncFor.current(target, how);
          if (!work) continue;
          // Stop ends the app being read too, not only the ones after it.
          // The header's Stop marks it as the user's (stopSync); this also
          // runs when the view goes, which is not the user's Stop.
          const end = () => controllers.current.get(target.id)?.abort();
          stop.signal.addEventListener('abort', end);
          try {
            await work;
          } catch (error) {
            console.error(`Refreshing ${target.name} failed`, error);
          } finally {
            stop.signal.removeEventListener('abort', end);
          }
        }
      } finally {
        if (refreshStop.current === stop) refreshStop.current = null;
        setRefreshing(null);
      }
    })();
  }, []);
  const stopRefresh = useCallback(() => refreshStop.current?.abort(), []);
  useEffect(() => () => refreshStop.current?.abort(), []);

  // The app on screen syncs if it owes one: at once, or when the sync under
  // way ends (its finally calls this again), since that one began earlier.
  const runOwed = useCallback(() => {
    if (picked && owed.current.has(picked.id)) void runSync();
  }, [picked, runSync]);
  latestRunOwed.current = runOwed;

  // Setup saved a key, the vendor number or the reports address, so every app
  // of that store owes a sync that reads it. A vendor number saved during one
  // app's first sync, with another app picked before that sync ended, left
  // the first at "Add your vendor number" until the next refresh, hours later.
  const syncAfterSetup = useCallback(
    (changed: GrowthStore) => {
      const playPackageNow = getStoreCredentials().playstore?.packageName.trim();
      const ids = changed === 'playstore' ? (playPackageNow ? [playAppId(playPackageNow)] : []) : apps.map((entry) => entry.id);
      for (const id of ids) owed.current.add(id);
      runOwed();
    },
    [apps, runOwed]
  );

  // An app that owes a sync pays it when it shows again.
  useEffect(() => {
    if (active) runOwed();
  }, [active, runOwed]);

  // Sync when the last one is older than the setting says: on showing, and
  // again whenever the numbers age past it with the view on screen. The
  // attempt is shared with the background monitor (autoSync.ts), so a sync
  // that fails is retried an hour later, not on every render.
  // A refresh the user stopped within the hour, in this window or another,
  // holds here too (userStops.ts). That is no attempt: counted as one, it kept
  // the app waiting a second hour after the hold ended (the thirteenth audit).
  // Whatever holds the app back, the view looks again the moment it ends.
  // Before, only a Stop in another window got that look. A Stop in this
  // window counts as an attempt as well, so the view never read the Stop's
  // hour and waited for its ten-minute tick (the fourteenth audit).
  const autoLatest = useRef({ active, picked, lastSync: data.lastSync, refreshHours: settings.refreshHours });
  autoLatest.current = { active, picked, lastSync: data.lastSync, refreshHours: settings.refreshHours };
  useEffect(() => {
    if (!active || !data.loaded || !picked || (!ascApp && !isPlayApp(picked.id))) return;
    const dueAt = autoSyncDueAt(picked.id, data.lastSync, settings.refreshHours);
    if (dueAt === null) return;
    const app = picked;
    let gone = false;
    let later: number | undefined;
    const lookAgain = (at: number) => {
      window.clearTimeout(later);
      later = window.setTimeout(() => setStaleCheck((value) => value + 1), waitUntil(at));
    };
    if (dueAt > Date.now()) {
      lookAgain(dueAt);
      return () => window.clearTimeout(later);
    }
    void stopHeldUntil('sync', app.id).then((until) => {
      if (until !== null) {
        if (!gone) lookAgain(until);
        return;
      }
      // Looked at again as it is now: the view may have moved on, or started
      // the app, while the note was read.
      const now = autoLatest.current;
      if (!now.active || now.picked?.id !== app.id || !dueForAutoSync(app.id, now.lastSync, now.refreshHours)) return;
      noteAutoSync(app.id);
      void runSyncFor(app, { onItsOwn: true });
    });
    return () => {
      gone = true;
      window.clearTimeout(later);
    };
  }, [active, data.loaded, data.lastSync, picked, ascApp, settings.refreshHours, runSyncFor, staleCheck]);

  // Syncs carry on with the editor in front, and stop when the view goes
  // with its window.
  useEffect(() => {
    const running = controllers.current;
    return () => {
      for (const stop of running.values()) stop.abort();
    };
  }, []);

  const byDate = useMemo(() => indexRecords(data.records), [data.records]);
  const latest = useMemo(() => completeThrough(data.records), [data.records]);
  const span = useMemo(() => defaultWindow(data.records, rangeDays, addDays(today(), -1)), [data.records, rangeDays]);
  const listingIssues = useMemo(() => (data.listing ? checkListing(data.listing) : []), [data.listing]);
  const allInsights = useMemo(
    () =>
      picked
        ? buildInsights({
            appId: picked.id,
            records: data.records,
            reviews: data.reviews,
            ratings: data.ratings,
            events: data.events,
            listing: data.listing,
            listingIssues,
            today: today(),
          })
        : [],
    [picked, data.records, data.reviews, data.ratings, data.events, data.listing, listingIssues]
  );
  const dismissed = useMemo(() => new Set(data.dismissed), [data.dismissed]);
  const insights = useMemo(() => allInsights.filter((insight) => !dismissed.has(insight.id)), [allInsights, dismissed]);
  const dismissedInsights = allInsights.filter((insight) => dismissed.has(insight.id));
  // What the view shows counts as seen, so the activity bar's count of new
  // insights (the background monitor's) drops this app. Only while it shows:
  // a sync finishing behind the editor leaves its news for the count.
  useEffect(() => {
    if (!active || !picked || !data.loaded) return;
    void markInsightsSeen(picked.id, insights);
  }, [active, picked, data.loaded, insights]);

  const [aiAvailable, setAiAvailable] = useState(false);
  const [aiLabel, setAiLabel] = useState<string | null>(null);
  const [aiReason, setAiReason] = useState<string | null>(null);
  const [aiInUse, setAiInUse] = useState<GrowthView['aiInUse']>(null);
  useEffect(() => {
    if (!active) return;
    const refresh = () => {
      setAiAvailable(isGrowthAiAvailable());
      setAiLabel(growthAiLabel());
      setAiReason(growthAiUnavailableReason());
      setAiInUse(growthAiInUse());
    };
    refresh();
    return onGrowthAiChange(refresh);
  }, [active]);

  // The Ask AI assistant needs no app: setting one up is its first job.
  const assistantReason: string | null = !mounted
    ? 'Loading'
    : !desktop
      ? 'Growth works in the desktop app only'
      : aiAvailable
        ? null
        : aiReason ?? 'Set up an AI first';

  // What the assistant reads when it runs, which can be long after this
  // render: the newest of everything, through a ref.
  const latestForAssistant = useRef({ picked, apps, appsError, appsListed, keyId, appReason, runSync, syncAfterSetup, data, insights, listingIssues, syncing, keywordState });
  latestForAssistant.current = { picked, apps, appsError, appsListed, keyId, appReason, runSync, syncAfterSetup, data, insights, listingIssues, syncing, keywordState };
  // The numbers the assistant answers from, worked out when it asks and kept
  // until the data changes.
  const digestCache = useRef<{ records: unknown; reviews: unknown; insights: unknown; keywords: unknown; digest: unknown } | null>(null);

  useEffect(() => {
    const latest = () => latestForAssistant.current;
    const linesFor = (appId: string, status: SyncStatus): string[] => {
      const store = storeOf(appId);
      return FEEDS[store].map(({ feed, label }) => {
        const entry = status[feed];
        const state = STATE_LABEL[entry.state].replace('{owner}', STORE_WORDS[store].owner);
        return entry.message ? `${label}: ${state}. ${entry.message}` : `${label}: ${state}`;
      });
    };
    configureAssistant({
      reason: assistantReason,
      facts: () => {
        const now = latest();
        const keys = getStoreCredentials();
        const settingsNow = getGrowthSettings();
        return {
          appleKey: keys.appstore ? { keyId: keys.appstore.keyId, issuerId: keys.appstore.issuerId } : null,
          appleApps: {
            names: now.apps.map((entry) => entry.name),
            error: now.appsError,
            loading: !!keys.appstore && now.appsListed !== now.keyId && !now.appsError,
          },
          vendorNumber: settingsNow.vendorNumber ?? null,
          playKey: keys.playstore ? { email: serviceAccountEmail(keys.playstore), packageName: keys.playstore.packageName } : null,
          reportsUri: settingsNow.playReportsUri ?? null,
          stores: settingsNow.setupStores?.length ? settingsNow.setupStores : null,
          lastRefresh:
            now.picked && now.data.lastSync ? { appName: now.picked.name, lines: linesFor(now.picked.id, now.data.status) } : null,
          refreshing: now.syncing,
        };
      },
      numbers: () => {
        const now = latest();
        const app = now.picked;
        if (!app || !now.data.loaded || (now.data.records.length === 0 && now.data.reviews.length === 0 && !now.data.listing)) return null;
        const cached = digestCache.current;
        if (!cached || cached.records !== now.data.records || cached.reviews !== now.data.reviews || cached.insights !== now.insights || cached.keywords !== now.keywordState.history) {
          const digest = buildDigest({
            appId: app.id,
            appName: app.name,
            records: now.data.records,
            reviews: now.data.reviews,
            ratings: now.data.ratings,
            events: now.data.events,
            insights: now.insights,
            listing: now.data.listing,
            listingIssues: now.listingIssues,
            today: today(),
            keywords: now.keywordState.list ? keywordDigest(now.keywordState.list, now.keywordState.history, today(), storeOf(app.id)) : null,
          });
          digestCache.current = { records: now.data.records, reviews: now.data.reviews, insights: now.insights, keywords: now.keywordState.history, digest };
        }
        return { digest: digestCache.current!.digest, appName: app.name };
      },
      ask: (system, user, signal) => runAssistantTurn({ system, user, signal }),
      saveAppleKey: (value) => {
        const before = getStoreCredentials().appstore;
        if (before) forgetAppStoreToken(before);
        setAppStoreCredentials(value);
        latest().syncAfterSetup('appstore');
      },
      saveVendorNumber: (value) => {
        setGrowthSettings({ vendorNumber: value });
        latest().syncAfterSetup('appstore');
      },
      savePlayKey: (value) => {
        const before = getStoreCredentials().playstore;
        if (before) forgetPlayToken(before);
        setPlayCredentials(value);
        setGrowthSettings({ appId: playAppId(value.packageName) });
        latest().syncAfterSetup('playstore');
      },
      setPlayPackage: (packageName) => {
        const before = getStoreCredentials().playstore;
        if (!before) return;
        setPlayCredentials({ ...before, packageName });
        setGrowthSettings({ appId: playAppId(packageName) });
        latest().syncAfterSetup('playstore');
      },
      saveReportsUri: (value) => {
        setGrowthSettings({ playReportsUri: value });
        latest().syncAfterSetup('playstore');
      },
      setStores: (stores) => setGrowthSettings({ setupStores: stores }),
      refresh: async (): Promise<RefreshResult> => {
        // A key saved a moment ago has no app until Apple's list arrives.
        const until = Date.now() + 30_000;
        while (!latest().picked && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 500));
        const now = latest();
        const app = now.picked;
        if (!app) throw new Error(now.appReason ?? 'There is no app to refresh yet');
        const work = now.runSync();
        if (!work) throw new Error(now.appReason ?? `${app.name} cannot be refreshed yet`);
        const status = await work;
        return { appName: app.name, lines: linesFor(app.id, status) };
      },
    });
  });

  // The Ask AI button counts the assistant waiting for the user.
  const assistantNeedsYou = useAssistantNeedsYou();

  const everyApp: GrowthApp[] = useMemo(() => [...apps, ...(playApp ? [playApp] : [])], [apps, playApp]);
  everyAppRef.current = everyApp;
  // The picked app's reviews and marks, for the count of reviews to do on its button.
  const ownInbox = useReviewInbox(useMemo(() => (picked ? [picked.id] : []), [picked]));
  const toDo = useMemo(() => statusCounts(ownInbox.reviews, ownInbox.marks).todo, [ownInbox.reviews, ownInbox.marks]);
  // The user's own to-dos due today or late, for the count on Today's button.
  const manualTodos = useManualTodos();
  const ownTodos = manualCounts(manualTodos.list, localDay());
  // The reviews are on screen here, so the background message about them is not needed.
  useEffect(() => {
    if (active && picked) void clearUntoldReviews(picked.id);
  }, [active, picked, data.reviews]);

  const view: GrowthView = {
    app,
    apps: everyApp,
    active,
    store,
    words,
    data: { ...data, status },
    byDate,
    window: span,
    rangeDays,
    latest,
    insights,
    dismissedInsights,
    listingIssues,
    credentials: key,
    playCredentials: playKey,
    canWrite: desktop && !!picked && (store === 'playstore' ? !!playKey : !!key),
    blocked: {
      app: appReason,
      ai: appReason ?? (aiAvailable ? null : aiReason ?? 'Set up an AI first'),
      aiAlone: !mounted ? 'Loading' : aiAvailable ? null : aiReason ?? 'Set up an AI first',
    },
    aiAvailable: aiAvailable && !appReason,
    aiLabel,
    aiInUse,
    assistant: {
      reason: assistantReason,
      syncing,
      progress,
      appleAppsError: key ? appsError : null,
    },
    tabOptions,
    goTo,
    openApp: (appId, next, options) => {
      setSettings({ appId });
      goTo(next, options);
    },
    refreshApps,
    stopRefresh,
    refreshing,
    syncProgress: Object.fromEntries(Object.entries(syncs).map(([id, entry]) => [id, entry.progress])),
    refreshReason: (appId) => {
      if (!mounted) return 'Loading';
      if (!desktop) return 'Growth works in the desktop app only';
      if (isPlayApp(appId)) {
        return playKey && playAppId(playKey.packageName) === appId ? null : 'Add your Google Play service account key under Setup first';
      }
      return key && apps.some((entry) => entry.id === appId) ? null : 'Add your App Store Connect API key under Setup first';
    },
    dismissInsight: (id) => {
      if (!picked) return;
      void writeMeta(metaKeys.insightsDismissed(picked.id), [...data.dismissed, id]).then(data.reload);
    },
    restoreInsights: () => {
      if (!picked) return;
      void writeMeta(metaKeys.insightsDismissed(picked.id), []).then(data.reload);
    },
    onPublish,
    onLocalize,
    onAskAgent,
    agentUnavailable,
    onOpenProject,
    rivalOwner,
    rivals,
    openProject,
  };

  const badge = (target: GrowthTab): number => {
    if (target === 'today') return ownTodos.dueToday + ownTodos.late;
    if (target === 'ask') return assistantNeedsYou && tab !== 'ask' ? 1 : 0;
    if (target === 'insights') return insights.filter((insight) => insight.tone === 'problem' || insight.tone === 'warning').length;
    if (target === 'reviews') return toDo;
    if (target === 'listing') return listingIssues.filter((issue) => issue.severity !== 'tip').length;
    if (target === 'competitors') {
      const since = Date.now() - RIVAL_NEWS_DAYS * 86_400_000;
      return rivals.changes.filter((change) => isScreenshotChange(change) && change.foundAt >= since && !rivals.seen.has(change.id)).length;
    }
    return 0;
  };

  const iconUrl = picked ? data.live?.iconUrl ?? app.iconUrl : undefined;

  // Today speaks for every app: its header refreshes them all, and its bar
  // follows the whole refresh rather than one app's.
  const onToday = tab === 'today';
  // A refresh of one app (the automatic one, or one from a row) shows here too.
  const runningId = refreshing?.appId ?? Object.keys(syncs)[0] ?? null;
  const refreshingApp = runningId ? everyApp.find((entry) => entry.id === runningId) ?? null : null;
  const refreshingProgress = runningId ? syncs[runningId]?.progress ?? null : null;
  const share = (done: number, total: number) => Math.max(0.05, total > 0 ? done / total : 0);
  const barShare = onToday
    ? refreshing
      ? share(refreshing.index + (refreshingProgress && refreshingProgress.total > 0 ? refreshingProgress.done / refreshingProgress.total : 0), refreshing.total)
      : refreshingProgress
        ? share(refreshingProgress.done, refreshingProgress.total)
        : null
    : progress
      ? progress.total > 0
        ? progress.done / progress.total
        : 0.05
      : null;

  return (
    <section className="flex h-full min-h-0 flex-col bg-background" data-testid="growth-view" aria-labelledby="growth-view-title">
      <h1 id="growth-view-title" className="sr-only">
        Growth
      </h1>

      <header className="relative flex flex-wrap items-center gap-2 border-b px-4 py-3">
        {onToday ? (
          <div className="flex min-w-0 items-center gap-2.5">
            <TodayAppStack apps={everyApp} />
            <p className="truncate text-sm font-semibold">
              {everyApp.length > 1 ? `All ${everyApp.length} apps` : everyApp.length === 1 ? everyApp[0].name : 'All your apps'}
            </p>
          </div>
        ) : (
        <div className="flex min-w-0 items-center gap-2">
          {iconUrl ? (
            <StoreImage src={iconUrl} alt="" className="h-8 w-8 shrink-0 rounded-lg border" />
          ) : (
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[hsl(var(--growth-series))]/15 text-[hsl(var(--growth-series))]">
              <BarChart3Icon className="h-4 w-4" />
            </div>
          )}
          <Gated reason={anyApps ? null : appReason}>
            <Select value={picked?.id ?? ''} onValueChange={(value) => setSettings({ appId: value })}>
              <SelectTrigger className="h-9 max-w-[280px] border-0 px-2 text-sm font-semibold shadow-none" aria-label="App">
                <SelectValue placeholder="No app yet" />
              </SelectTrigger>
              <SelectContent>
                {apps.length > 0 && (
                  <SelectGroup>
                    <SelectLabel className="text-xs">{playApp ? 'App Store' : 'Your apps'}</SelectLabel>
                    {apps.map((choice) => (
                      <SelectItem key={choice.id} value={choice.id} className="text-sm">
                        {choice.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                )}
                {playApp && (
                  <SelectGroup>
                    <SelectLabel className="text-xs">Google Play</SelectLabel>
                    <SelectItem value={playApp.id} className="text-sm">
                      {playApp.name}
                    </SelectItem>
                  </SelectGroup>
                )}
              </SelectContent>
            </Select>
          </Gated>
          {picked && playApp && apps.length > 0 && (
            <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{words.store}</span>
          )}
        </div>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {onToday ? (
            refreshingApp ? (
              <span role="status" className="sr-only text-xs text-muted-foreground lg:not-sr-only lg:flex lg:max-w-[320px] lg:items-center lg:gap-1.5">
                <Loader2Icon className="h-3.5 w-3.5 shrink-0 animate-spin" />
                <span className="min-w-0 truncate">Refreshing {refreshingApp.name}</span>
                {refreshing && refreshing.total > 1 && (
                  <span className="shrink-0 tabular-nums">
                    {refreshing.index + 1} of {refreshing.total}
                  </span>
                )}
              </span>
            ) : null
          ) : progress ? (
            // In the dates' place, on the same line. As a line of its own it
            // made the header 24 px taller while a refresh ran, so everything
            // under it moved when one started or ended, under the pointer too.
            // Read out at every width, shown from the width that shows the dates.
            <span role="status" className="sr-only text-xs text-muted-foreground lg:not-sr-only lg:flex lg:max-w-[260px] lg:items-center lg:gap-1.5">
              <Loader2Icon className="h-3.5 w-3.5 shrink-0 animate-spin" />
              <span className="min-w-0 truncate">Refreshing {progress.label}</span>
              <span className="shrink-0 tabular-nums">
                {progress.done} of {progress.total}
              </span>
            </span>
          ) : (
            <span className="hidden text-xs text-muted-foreground lg:inline">
              {/* Ratings and reviews count to today, not to the last day every feed reported. */}
              {data.records.length > 0 && !REVIEW_TABS.includes(tab) ? formatWindow(span) : null}
            </span>
          )}
          <Select value={String(rangeDays)} onValueChange={(value) => setRangeDays(Number(value))}>
            <SelectTrigger className="h-8 w-[150px] text-xs" aria-label="Date range">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RANGES.map((range) => (
                <SelectItem key={range.days} value={String(range.days)} className="text-xs">
                  {range.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {onToday ? (
            <>
              {(refreshing || runningId) && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8"
                  onClick={() => {
                    stopRefresh();
                    for (const id of Array.from(controllers.current.keys())) stopSync(id);
                  }}
                  title="Stop refreshing and keep everything loaded so far"
                >
                  <SquareIcon className="mr-1.5 h-3.5 w-3.5" />
                  Stop
                </Button>
              )}
              {/* While one app refreshes on its own, every app can still be
                  asked for: the refresh joins the one under way. */}
              {!refreshing && (
                <Gated reason={anyApps ? null : appReason}>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8"
                    onClick={() => refreshApps(everyApp.map((entry) => entry.id))}
                    title="Get the latest numbers for every app, one app after another"
                  >
                    <RefreshCwIcon className="mr-1.5 h-3.5 w-3.5" />
                    Refresh all
                  </Button>
                </Gated>
              )}
            </>
          ) : syncing ? (
            <Button variant="outline" size="sm" className="h-8" onClick={() => stopSync(app.id)} title="Stop refreshing and keep everything loaded so far">
              <SquareIcon className="mr-1.5 h-3.5 w-3.5" />
              Stop
            </Button>
          ) : (
            <Gated reason={appReason}>
              <Button variant="outline" size="sm" className="h-8" onClick={runSync} title={data.lastSync ? `Updated ${formatAgo(data.lastSync)}` : `Get the latest numbers from ${words.owner}`}>
                <RefreshCwIcon className="mr-1.5 h-3.5 w-3.5" />
                Refresh
              </Button>
            </Gated>
          )}
        </div>
        {barShare !== null && (
          // Over the header's bottom border, so it takes no room of its own.
          <div className="pointer-events-none absolute inset-x-0 -bottom-px h-0.5 overflow-hidden" aria-hidden>
            <div className="h-full bg-[hsl(var(--growth-series))] transition-[width]" style={{ width: `${Math.round(barShare * 100)}%` }} />
          </div>
        )}
      </header>

      {mounted && !picked && tab !== 'competitors' && tab !== 'keywords' && tab !== 'charts' && tab !== 'ask' && tab !== 'rival-reviews' && tab !== 'review-summary' && tab !== 'today' && (
        <div className="flex flex-wrap items-center gap-2 border-b bg-muted/50 px-4 py-2 text-xs" role="status" data-testid="growth-no-app">
          <span className="min-w-0 flex-1">{appReason}.</span>
          {!desktop ? (
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void openExternal(DESKTOP_URL)}>
              Get the desktop app
              <ExternalLinkIcon className="ml-1 h-3 w-3" />
            </Button>
          ) : (
            tab !== 'connect' && (
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => goTo('connect')}>
                Open Setup
              </Button>
            )
          )}
        </div>
      )}
      {appsError && picked && (
        <div className="border-b bg-destructive/10 px-4 py-2 text-xs text-destructive">{appsError}</div>
      )}

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <SidePanel view="growth">
        <nav
          className="flex shrink-0 gap-1 overflow-x-auto border-b p-2 md:min-h-0 md:flex-1 md:flex-col md:overflow-y-auto md:overflow-x-hidden md:border-b-0 md:border-r"
          aria-label="Growth sections"
        >
          {NAV.map((group, index) => (
            <div
              key={group.label ?? index}
              role="group"
              aria-label={group.label}
              className={cn('flex shrink-0 gap-1 md:flex-col', index > 0 && 'border-l pl-1 md:mt-2 md:border-l-0 md:border-t md:pl-0 md:pt-2')}
            >
              {group.label && (
                <p className="hidden px-3 pb-0.5 pt-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground md:block md:group-data-[panel-size=narrow]/side:hidden" aria-hidden>
                  {group.label}
                </p>
              )}
              {group.items.map((item) => (
                <NavButton key={item.tab} item={item} current={tab === item.tab} count={badge(item.tab)} onClick={() => goTo(item.tab)} />
              ))}
            </div>
          ))}
          <div className="flex shrink-0 md:mt-auto md:flex-col md:pt-2">
            <NavButton item={SETUP} current={tab === SETUP.tab} count={0} onClick={() => goTo(SETUP.tab)} />
          </div>
        </nav>
        </SidePanel>

        <main
          className={cn('min-h-0 flex-1', tab === 'ask' ? 'overflow-hidden' : 'overflow-y-auto p-4')}
          // Ask AI and Today keep nothing per app, so a key that brings the
          // first app, or another app picked, does not start them again.
          key={tab === 'ask' || tab === 'today' ? `${tab}:${navEpoch}` : `${app.id}:${tab}:${navEpoch}`}
        >
          {!data.loaded && tab !== 'today' ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2Icon className="h-4 w-4 animate-spin" />
              Loading {app.name}
            </p>
          ) : (
            <GrowthProvider value={view}>
              {tab === 'today' && <GrowthToday />}
              {tab === 'overview' && <GrowthOverview />}
              {tab === 'insights' && <GrowthInsights />}
              {tab === 'ratings' && <GrowthRatings />}
              {tab === 'reviews' && <GrowthReviews />}
              {tab === 'review-summary' && <GrowthReviewSummary />}
              {tab === 'rival-reviews' && <GrowthRivalReviews />}
              {tab === 'replies' && <GrowthReplies />}
              {tab === 'keywords' && <GrowthKeywords />}
              {tab === 'listing' && <GrowthListing />}
              {tab === 'competitors' && <GrowthCompetitors />}
              {tab === 'charts' && <GrowthTopCharts />}
              {tab === 'markets' && <GrowthMarkets />}
              {tab === 'timeline' && <GrowthTimeline />}
              {tab === 'reports' && <GrowthReports />}
              {tab === 'ask' && <GrowthAsk />}
              {tab === 'connect' && <GrowthConnect desktop={desktop} onSync={syncAfterSetup} />}
            </GrowthProvider>
          )}
        </main>
      </div>
    </section>
  );
}

function NavButton({ item, current, count, onClick }: { item: NavItem; current: boolean; count: number; onClick: () => void }) {
  const Icon = item.icon;
  // At the panel's narrow stop only the icon shows: the name stays for screen
  // readers and becomes the tooltip, and a count becomes a dot.
  const narrow = useSidePanelShape() === 'narrow';
  return (
    <button
      type="button"
      onClick={onClick}
      title={narrow ? item.label : undefined}
      className={cn(
        'relative flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors',
        narrow && 'justify-center px-0',
        current ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
      )}
      aria-current={current ? 'page' : undefined}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className={cn('flex-1', narrow && 'sr-only')}>{item.label}</span>
      {count > 0 &&
        (narrow ? (
          <span className="absolute right-2 top-1.5 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-background">
            <span className="sr-only">, {count} new</span>
          </span>
        ) : (
          <span className="rounded-full bg-amber-500/20 px-1.5 text-[11px] tabular-nums text-amber-700 dark:text-amber-300">{count > 99 ? '99+' : count}</span>
        ))}
    </button>
  );
}
