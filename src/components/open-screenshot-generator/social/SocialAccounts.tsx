"use client";

// Accounts: each network, the accounts connected to it in this workspace,
// and how to connect one.
//
// Bluesky needs only a handle and an app password, and works in the browser
// too. Every other network needs an app of the person's own on its developer
// site (or a token made there), and the desktop app, because those networks
// refuse calls from web pages. Those networks can also post through their own
// websites: the person signs in to the network in a window of the app, and
// posts go out from there (src/lib/social/web), with no developer account.
// The steps here say where to click, in plain words, and the address to
// register for signing in through the browser.
// Keys and tokens stay on this computer, in the Social database.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppWindowIcon, CheckIcon, CopyIcon, ExternalLinkIcon, KeyRoundIcon, Loader2Icon, LogInIcon, PlusIcon, SparklesIcon, Trash2Icon, TriangleAlertIcon, UsersIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import { track } from '@/lib/analytics';
import { openExternal } from '@/lib/desktop';
import { cn } from '@/lib/utils';
import { CONNECT_METHODS, LINKEDIN_PAGE_STEPS, connectAccount } from '@/lib/social/connect';
import { SOCIAL_REDIRECT_URI } from '@/lib/social/connectors/oauth';
import { NETWORKS, NETWORK_ORDER, possessive, type ConnectMethod } from '@/lib/social/networks';
import { addAccount, deleteGroup, removeAccount, saveGroup, siteProfileOf, siteProfileShared, updateAccount } from '@/lib/social/store';
import { siteSignInWorksHere } from '@/lib/social/web/window';
import type { AccountGroup, NetworkId, SocialAccount } from '@/lib/social/types';
import { ACCENT_BUTTON, AccountAvatar, ConfirmDialog, NetworkBadge, SectionHeader, useSocialView, type ConfirmRequest } from './SocialShared';

const POSTS: Record<NetworkId, string> = {
  instagram: 'Posts, Reels, carousels and stories',
  tiktok: 'Videos',
  youtube: 'Videos and Shorts',
  x: 'Posts, threads, pictures and videos',
  linkedin: 'Your profile or company Pages, with pictures, video and comments',
  facebook: 'Posts to your profile, or to a Page with stories',
  threads: 'Posts with pictures and video',
  bluesky: 'Posts, threads, pictures and videos',
  pinterest: 'Pins with pictures or video',
};

function CopyLine({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-md border bg-muted/50 px-2 py-1.5">
      <code className="min-w-0 flex-1 truncate text-xs">{value}</code>
      <button
        type="button"
        className="text-muted-foreground hover:text-foreground"
        onClick={() => {
          void navigator.clipboard?.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        aria-label="Copy the address"
      >
        {copied ? <CheckIcon className="h-3.5 w-3.5 text-emerald-600" /> : <CopyIcon className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
}

/** Which account a Connect window signs in again, when it was opened for one. */
interface Reconnect {
  network: NetworkId;
  account?: SocialAccount;
}

function ConnectDialog({ network, account, onClose, onSetUpWithAi }: { network: NetworkId; account?: SocialAccount; onClose: () => void; onSetUpWithAi?: () => void }) {
  const { toast } = useToast();
  const methods = CONNECT_METHODS[network];
  // X can post through its website in a window of the app, or through its API.
  // Posting through the site needs the Windows app for now; elsewhere X connects through its API.
  const siteMethod = siteSignInWorksHere() ? methods.find((entry) => entry.id === 'browser') : undefined;
  const apiMethods = methods.filter((entry) => entry.id !== 'browser');
  const [way, setWay] = useState<'site' | 'api'>(siteMethod && (!account || account.details.auth === 'browser' || !account.details.auth) ? 'site' : 'api');
  const [methodId, setMethodId] = useState<ConnectMethod>(apiMethods.find((entry) => entry.id === account?.details.auth)?.id ?? apiMethods[0].id);
  const method = way === 'site' && siteMethod ? siteMethod : (apiMethods.find((entry) => entry.id === methodId) ?? apiMethods[0]);
  const site = method.id === 'browser';
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const waiting = useRef<AbortController | null>(null);
  // LinkedIn only: the member's own profile, or the company Pages they manage.
  const [target, setTarget] = useState<'profile' | 'page'>('profile');
  const steps = network === 'linkedin' && target === 'page' ? (LINKEDIN_PAGE_STEPS[method.id] ?? method.steps) : method.steps;
  const rules = NETWORKS[network];
  const missing = method.fields.some((field) => !field.optional && !(values[field.key] ?? '').trim());

  // A sign-in still waiting when the window goes is stopped, and its X window closes.
  useEffect(() => () => waiting.current?.abort(), []);

  const run = async () => {
    setBusy(true);
    setError(null);
    const controller = new AbortController();
    waiting.current = controller;
    try {
      const typed = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.trim()]));
      // Signing in again in the account's own window keeps its sign-in in one place. Only this account may sign in
      // there; a window another account shares (kept from before that was checked) isn't reused.
      if (site && account) {
        const profile = await siteProfileOf(account.id);
        if (profile && !(await siteProfileShared(profile, account.id))) typed.profile = profile;
        typed.signInAgain = account.remoteId;
        typed.handle = account.handle;
      }
      const found = await connectAccount(network, method.id, network === 'linkedin' ? { ...typed, target } : typed, controller.signal);
      if (found.length === 0) throw new Error(network === 'facebook' ? "No Pages came back. Check the token has pages_show_list and that you manage a Page" : 'The network sent back no account');
      for (const entry of found) await addAccount(network, entry);
      track('social_connect', { network, method: method.id, count: found.length });
      toast({ title: found.length === 1 ? `@${found[0].handle} is connected` : `${found.length} accounts connected`, description: `Posts can go to ${rules.name} now.` });
      onClose();
    } catch (reason) {
      if (controller.signal.aborted) return;
      console.error(`Social: connecting ${rules.name} failed`, reason);
      setError(reason instanceof Error ? reason.message : `${rules.name} didn't connect. Check what you typed and try again`);
    } finally {
      if (waiting.current === controller) waiting.current = null;
      setBusy(false);
    }
  };

  // Waiting for the person to sign in can be stopped; a form being sent can't.
  const cancel = () => {
    if (busy && !site) return;
    waiting.current?.abort();
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      {/* The title and the buttons stay put and the steps scroll between them, so Connect is in sight on a short window. */}
      <DialogContent className="flex max-h-[90vh] max-w-lg flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="px-6 pb-4 pt-6">
          <DialogTitle className="flex items-center gap-2">
            <NetworkBadge network={network} size={24} />
            Connect {rules.name}
          </DialogTitle>
          <DialogDescription>{POSTS[network]}.</DialogDescription>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (!missing && !busy) void run();
          }}
        >
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pb-4">
            {siteMethod && (
              <div className="flex shrink-0 flex-col gap-1.5">
                <div className="flex rounded-lg border bg-muted/40 p-0.5" role="radiogroup" aria-label="How the app posts">
                  {(
                    [
                      ['site', siteMethod.label],
                      ['api', `${rules.name} API`],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={way === value}
                      disabled={busy}
                      onClick={() => {
                        setWay(value);
                        setError(null);
                      }}
                      className={cn('flex-1 rounded-md px-2 py-1.5 text-xs font-medium', way === value ? 'bg-background shadow-sm' : 'text-muted-foreground')}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  {way === 'site'
                    ? `Free. Posts go out through ${possessive(rules.name)} own website in a window of the app, as if you pressed Post.`
                    : `Needs an app of your own on ${possessive(rules.name)} developer site.${network === 'x' ? ' X charges for posting through its API.' : ''}`}
                </p>
              </div>
            )}
            {/* Signing in on linkedin.com posts from the member's own profile; company Pages need the API. */}
            {network === 'linkedin' && !site && (
              <div className="flex shrink-0 rounded-lg border bg-muted/40 p-0.5" role="radiogroup" aria-label="What to connect">
                {(
                  [
                    ['profile', 'Your profile'],
                    ['page', 'A company Page'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={target === value}
                    onClick={() => {
                      setTarget(value);
                      setError(null);
                    }}
                    className={cn('flex-1 rounded-md px-2 py-1.5 text-xs font-medium', target === value ? 'bg-background shadow-sm' : 'text-muted-foreground')}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            {!site && apiMethods.length > 1 && (
              <div className="flex shrink-0 rounded-lg border bg-muted/40 p-0.5" role="radiogroup" aria-label="How to connect">
                {apiMethods.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    role="radio"
                    aria-checked={methodId === entry.id}
                    onClick={() => {
                      setMethodId(entry.id);
                      setError(null);
                    }}
                    className={cn('flex-1 rounded-md px-2 py-1.5 text-xs font-medium', methodId === entry.id ? 'bg-background shadow-sm' : 'text-muted-foreground')}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
            )}
            <ol className="flex flex-col gap-1.5 text-sm">
              {steps.map((step, index) => (
                <li key={index} className="flex gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold">{index + 1}</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
            <div className="flex shrink-0 flex-wrap gap-2">
              {!site && (
                <Button type="button" variant="outline" size="sm" onClick={() => void openExternal(rules.developerUrl)}>
                  <ExternalLinkIcon className="mr-1.5 h-3.5 w-3.5" />
                  {network === 'bluesky' ? 'Open Bluesky settings' : `Open the ${rules.name} developer site`}
                </Button>
              )}
              {onSetUpWithAi && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onSetUpWithAi}
                  title="Ask AI opens the site beside the chat, shows you each step and connects the account when it's done"
                >
                  <SparklesIcon className="mr-1.5 h-3.5 w-3.5 text-[hsl(var(--social-accent))]" />
                  Let AI walk me through it
                </Button>
              )}
            </div>
            {method.redirect && (
              <div className="flex flex-col gap-1">
                <Label className="text-xs">Address to add in your app</Label>
                <CopyLine value={SOCIAL_REDIRECT_URI} />
              </div>
            )}
            <div className="flex flex-col gap-3">
              {method.fields.map((field) => (
                <div key={field.key} className="flex flex-col gap-1">
                  <Label htmlFor={`connect-${field.key}`} className="text-xs">
                    {field.label}
                  </Label>
                  <Input
                    id={`connect-${field.key}`}
                    type={field.secret ? 'password' : 'text'}
                    autoComplete="off"
                    spellCheck={false}
                    value={values[field.key] ?? ''}
                    placeholder={field.placeholder}
                    onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
                  />
                </div>
              ))}
            </div>
            {method.note && <p className="rounded-md bg-muted/60 p-2 text-xs text-muted-foreground">{method.note}</p>}
            <p className="text-[11px] text-muted-foreground">
              {site
                ? `You type your password on ${possessive(rules.name)} own page. The app doesn't keep it.`
                : `Keys and tokens stay on this computer, in the app's own storage. They aren't sent anywhere but ${rules.name}.`}
            </p>
            {site && busy && (
              <p role="status" className="flex items-center gap-2 rounded-md border bg-muted/40 p-2 text-xs">
                <Loader2Icon className="h-3.5 w-3.5 shrink-0 animate-spin" />
                Sign in to {rules.name} in the window that opened. This closes on its own once you&apos;re in.
              </p>
            )}
          </div>
          <div className="flex shrink-0 flex-col gap-3 border-t px-6 py-4">
            {error && (
              <p role="alert" className="flex items-start gap-2 rounded-md border border-red-500/40 bg-red-500/10 p-2 text-xs text-red-700 dark:text-red-300">
                <TriangleAlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {error}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={cancel} disabled={busy && !site}>
                Cancel
              </Button>
              <Button className={ACCENT_BUTTON} type="submit" disabled={missing || busy}>
                {busy ? <Loader2Icon className="mr-1.5 h-4 w-4 animate-spin" /> : method.id === 'oauth' || site ? <LogInIcon className="mr-1.5 h-4 w-4" /> : <KeyRoundIcon className="mr-1.5 h-4 w-4" />}
                {busy
                  ? site
                    ? 'Waiting for you to sign in'
                    : method.id === 'oauth'
                      ? 'Waiting for the browser'
                      : 'Connecting'
                  : site
                    ? (method.action ?? 'Sign in')
                    : method.id === 'oauth'
                      ? 'Sign in'
                      : 'Connect'}
              </Button>
            </DialogFooter>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function GroupEditor({ group, accounts, onClose }: { group: AccountGroup | null; accounts: SocialAccount[]; onClose: () => void }) {
  const [name, setName] = useState(group?.name ?? '');
  const [picked, setPicked] = useState<string[]>(group?.accountIds ?? []);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{group ? 'Change group' : 'New account group'}</DialogTitle>
          <DialogDescription>Pick a group in New post to add all of its accounts at once.</DialogDescription>
        </DialogHeader>
        <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Group name, such as Short video" autoFocus />
        <div className="flex max-h-72 flex-col gap-1 overflow-y-auto">
          {accounts.map((account) => (
            <label key={account.id} className="flex items-center gap-3 rounded-md px-2 py-1.5 hover:bg-muted">
              <input type="checkbox" checked={picked.includes(account.id)} onChange={(event) => setPicked((current) => (event.target.checked ? [...current, account.id] : current.filter((id) => id !== account.id)))} />
              <AccountAvatar account={account} size={24} />
              <span className="text-sm">@{account.handle}</span>
              <span className="text-xs text-muted-foreground">{NETWORKS[account.network].name}</span>
            </label>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button className={ACCENT_BUTTON} disabled={!name.trim() || picked.length === 0} onClick={() => void saveGroup({ id: group?.id, name, accountIds: picked }).then(onClose)}>
            Save group
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SocialAccounts() {
  const { state, desktop, now, setUpWithAi } = useSocialView();
  const [connecting, setConnecting] = useState<Reconnect | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const { toast } = useToast();

  // The account's own window on its network's site, at its home page, for the person to look or do what the site asks.
  const openSite = async (account: SocialAccount) => {
    const name = NETWORKS[account.network].name;
    setOpening(account.id);
    try {
      const profile = await siteProfileOf(account.id);
      if (!profile) throw new Error(`Sign in to @${account.handle} on this computer first`);
      const { isWebNetwork } = await import('@/lib/social/web/window');
      if (!isWebNetwork(account.network)) throw new Error(`${name} doesn't post through its website`);
      const { showAccountWindow } = await import('@/lib/social/web/sites');
      await showAccountWindow(account.network, { profile });
    } catch (error) {
      console.error(`Social: the ${name} window did not open`, error);
      toast({ title: `The ${name} window didn't open`, description: error instanceof Error ? error.message : 'Try again.', variant: 'destructive' });
    } finally {
      setOpening(null);
    }
  };
  const [group, setGroup] = useState<AccountGroup | 'new' | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const byNetwork = useMemo(() => {
    const map = new Map<NetworkId, SocialAccount[]>();
    for (const account of state.accounts) map.set(account.network, [...(map.get(account.network) ?? []), account]);
    return map;
  }, [state.accounts]);

  return (
    <div>
      <SectionHeader
        title="Accounts"
        hint={`The accounts posts go to from ${state.workspace?.name ?? 'this workspace'}. Connect as many as you like on each network.`}
        actions={
          setUpWithAi && (
            <Button
              size="sm"
              variant="outline"
              className="h-8"
              onClick={() => setUpWithAi(null)}
              title="Ask AI opens the network's site beside the chat and walks you through it. You sign in and say yes to each change"
            >
              <SparklesIcon className="mr-1.5 h-3.5 w-3.5 text-[hsl(var(--social-accent))]" />
              Set up with AI
            </Button>
          )
        }
      />
      {!desktop && (
        <p className="mb-4 flex items-start gap-2 rounded-xl border bg-muted/40 p-3 text-sm">
          <TriangleAlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>
            In the browser, posts can go to Bluesky. The other networks don&apos;t let web pages post for you, so they work in the Open Screenshot Generator desktop app.
          </span>
        </p>
      )}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {NETWORK_ORDER.map((network) => {
          const rules = NETWORKS[network];
          const accounts = byNetwork.get(network) ?? [];
          const blocked = rules.desktopOnly && !desktop ? `${rules.name} works in the desktop app` : null;
          return (
            <div key={network} className="flex flex-col rounded-xl border bg-card p-4 shadow-sm" data-testid={`social-network-${network}`}>
              {/* Top-aligned, so a row of cards keeps its buttons on one line whether a description takes one line or two. */}
              <div className="flex items-start gap-3">
                <NetworkBadge network={network} size={36} />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{rules.name}</p>
                  <p className="text-xs text-muted-foreground">{POSTS[network]}</p>
                </div>
                {blocked ? (
                  <span className="mt-1.5 shrink-0 rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground" title={`${rules.name} doesn't let web pages post for you, so it works in the desktop app`}>
                    Desktop app
                  </span>
                ) : (
                  <Button size="sm" variant="outline" className="mt-0.5 h-8 shrink-0" onClick={() => setConnecting({ network })} aria-label={`Connect ${rules.name}`}>
                    <PlusIcon className="mr-1 h-3.5 w-3.5" />
                    Connect
                  </Button>
                )}
              </div>
              {accounts.length > 0 && (
                <ul className="mt-3 flex flex-col gap-2 border-t pt-3">
                  {accounts.map((account) => {
                    const days = account.expiresAt ? Math.ceil((account.expiresAt - now) / 86_400_000) : null;
                    const onSite = account.details.auth === 'browser';
                    const here = state.signedInHere.includes(account.id);
                    return (
                      <li key={account.id} className="flex items-center gap-2.5">
                        <AccountAvatar account={account} size={30} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{account.name}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            @{account.handle}
                            {days !== null && days <= 14 && <span className={cn('ml-1.5', days <= 7 && 'text-amber-700 dark:text-amber-400')}>{days <= 0 ? 'sign-in ran out' : `sign-in runs out in ${days} ${days === 1 ? 'day' : 'days'}`}</span>}
                          </p>
                          {account.status === 'needs-sign-in' && (
                            <button type="button" className="mt-0.5 flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400" onClick={() => setConnecting({ network, account })}>
                              <TriangleAlertIcon className="h-3 w-3" />
                              {onSite ? 'Sign in again to keep posting' : 'Connect again to keep posting'}
                            </button>
                          )}
                          {onSite && here && account.status !== 'needs-sign-in' && <p className="text-[11px] text-muted-foreground">Posts through {possessive(rules.name)} website</p>}
                          {account.status !== 'needs-sign-in' && !here && (
                            // Synced from another computer: sign-ins stay on the computer they were made on.
                            <button type="button" className="mt-0.5 text-left text-xs text-muted-foreground hover:text-foreground" onClick={() => setConnecting({ network, account })} data-testid="social-account-elsewhere">
                              Signed in on another computer. Connect it here to post from this one too
                            </button>
                          )}
                        </div>
                        {onSite && here && (
                          <button
                            type="button"
                            className="text-muted-foreground hover:text-foreground disabled:opacity-50"
                            aria-label={`Open ${rules.name} as @${account.handle}`}
                            title={`Opens this account's ${rules.name} window, to look or to do what ${rules.name} asks`}
                            disabled={opening === account.id}
                            onClick={() => void openSite(account)}
                          >
                            {opening === account.id ? <Loader2Icon className="h-4 w-4 animate-spin" /> : <AppWindowIcon className="h-4 w-4" />}
                          </button>
                        )}
                        {network === 'x' && (
                          <label className="flex items-center gap-1 text-[11px] text-muted-foreground" title="X Premium accounts can post up to 25,000 characters">
                            <Switch checked={!!account.premium} onCheckedChange={(premium) => void updateAccount(account.id, { premium })} aria-label={`@${account.handle} has X Premium`} />
                            Premium
                          </label>
                        )}
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-red-600"
                          aria-label={`Disconnect @${account.handle}`}
                          onClick={() =>
                            setConfirm({
                              title: `Disconnect @${account.handle}?`,
                              body: onSite
                                ? `Posts stop going to this ${rules.name} account, and the app signs it out of its ${rules.name} window here. Posts already on ${rules.name} stay there.`
                                : `Posts stop going to this ${rules.name} account and its sign-in is forgotten here. Posts already on ${rules.name} stay there.`,
                              action: 'Disconnect',
                              destructive: true,
                              onConfirm: () => void removeAccount(account.id),
                            })
                          }
                        >
                          <Trash2Icon className="h-4 w-4" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </div>

      <section className="mt-8" aria-label="Account groups">
        <SectionHeader
          title="Account groups"
          hint="Accounts you often post to together, picked in one click in New post."
          actions={
            <Button size="sm" variant="outline" onClick={() => setGroup('new')} disabled={state.accounts.length < 2}>
              <UsersIcon className="mr-1.5 h-4 w-4" />
              New group
            </Button>
          }
        />
        {state.groups.length === 0 ? (
          <p className="text-sm text-muted-foreground">{state.accounts.length < 2 ? 'Connect two accounts or more to group them.' : 'No groups yet.'}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {state.groups.map((entry) => (
              <div key={entry.id} className="flex items-center gap-2 rounded-xl border bg-card py-1.5 pl-3 pr-1.5">
                <span className="text-sm font-medium">{entry.name}</span>
                <span className="flex -space-x-1.5">
                  {entry.accountIds
                    .map((id) => state.accounts.find((account) => account.id === id))
                    .filter((account): account is SocialAccount => !!account)
                    .slice(0, 6)
                    .map((account) => (
                      <AccountAvatar key={account.id} account={account} size={22} className="ring-2 ring-card" />
                    ))}
                </span>
                <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setGroup(entry)}>
                  Change
                </Button>
                <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-muted-foreground hover:text-red-600" onClick={() => void deleteGroup(entry.id)} aria-label={`Delete the group ${entry.name}`}>
                  <Trash2Icon className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </section>
      {connecting && (
        <ConnectDialog
          network={connecting.network}
          account={connecting.account}
          onClose={() => setConnecting(null)}
          onSetUpWithAi={
            setUpWithAi
              ? () => {
                  setConnecting(null);
                  setUpWithAi(connecting.network);
                }
              : undefined
          }
        />
      )}
      {group && <GroupEditor group={group === 'new' ? null : group} accounts={state.accounts} onClose={() => setGroup(null)} />}
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
