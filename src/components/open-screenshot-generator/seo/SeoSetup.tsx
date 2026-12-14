"use client";

// Setup: the sites SEO checks, the Google key for Search Console and
// Analytics, the free API key for PageSpeed and the Chrome UX Report, and
// where the AI's SEO knowledge comes from.

import React, { useRef, useState } from 'react';
import { BookOpenIcon, ExternalLinkIcon, GlobeIcon, KeyRoundIcon, Loader2Icon, RefreshCwIcon, SparklesIcon, Trash2Icon, UploadIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { openExternal } from '@/lib/desktop';
import { cn } from '@/lib/utils';
import { isGoogleApiKey, readKeyFile, setSeoGoogle, useSeoGoogle } from '@/lib/seo/googleSettings';
import { addSiteAddress, forgetSite, startCheck, useSeo } from '@/lib/seo/state';
import { checkSeoKnowledge } from '@/lib/seo/sync';
import { SEO_REPO_URL } from '@/lib/seo/source';
import { CopyButton, formatAgo } from '../storeCompliance/StoreComplianceShared';
import { Gated } from '../growth/GrowthShared';
import { InfoTip } from '../capture/InfoTip';
import { PropertyPicker } from './SeoGoogle';
import { Card, CardTitle, useSeoView } from './SeoShared';

const APIS: Array<{ id: string; name: string; for: string }> = [
  { id: 'searchconsole.googleapis.com', name: 'Google Search Console API', for: 'Search traffic' },
  { id: 'analyticsdata.googleapis.com', name: 'Google Analytics Data API', for: 'Visitors' },
  { id: 'analyticsadmin.googleapis.com', name: 'Google Analytics Admin API', for: 'your list of Analytics properties' },
  { id: 'pagespeedonline.googleapis.com', name: 'PageSpeed Insights API', for: 'Page speed tests' },
  { id: 'chromeuxreport.googleapis.com', name: 'Chrome UX Report API', for: 'six months of site speed history' },
];

export function SeoSetup() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5 p-4 md:p-6">
      <Sites />
      <GoogleKey />
      <ApiKey />
      <Knowledge />
    </div>
  );
}

function Sites() {
  const view = useSeoView();
  const state = useSeo();
  const [address, setAddress] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Card>
      <CardTitle icon={GlobeIcon} title="Your sites" hint="Sites you create in Website appear here automatically" />
      {state.sites.length > 0 && (
        <ul className="mb-3 divide-y rounded-lg border">
          {state.sites.map((site) => (
            <li key={site.id} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{site.name}</p>
                <p className="truncate text-xs text-muted-foreground">{site.url || 'Checks use your draft until you publish the site'}</p>
              </div>
              {site.source === 'website' && <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">From Website</span>}
              <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" title={`Remove ${site.name} and its results`} aria-label={`Remove ${site.name}`} onClick={() => void forgetSite(site.id)}>
                <Trash2Icon className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={async (event) => {
          event.preventDefault();
          const result = await addSiteAddress(address);
          if ('problem' in result) {
            setProblem(result.problem);
            return;
          }
          setProblem(null);
          setAddress('');
          void startCheck(result.site.id, 'live', view.readProject);
          view.goTo('overview');
        }}
      >
        <Input value={address} onChange={(event) => setAddress(event.target.value)} placeholder="myapp.com" aria-label="Website address" className="h-9 flex-1" />
        <Button type="submit" variant="outline" className="h-9" disabled={!address.trim()}>
          Add and check
        </Button>
      </form>
      {problem && (
        <p className="mt-2 text-sm text-[hsl(var(--rules-critical))]" role="alert">
          {problem}
        </p>
      )}
    </Card>
  );
}

function Choice({ title, when, children, disabledReason }: { title: string; when: string; children: React.ReactNode; disabledReason?: string | null }) {
  return (
    <div className={cn('flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center', disabledReason && 'opacity-60')}>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{disabledReason ?? when}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function GoogleKey() {
  const view = useSeoView();
  const google = useSeoGoogle();
  const picker = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const active = google.active;
  const desktopReason = view.desktop ? null : "Use the desktop app to keep your private key on this computer";
  const projectQuery = active?.projectId ? `?project=${encodeURIComponent(active.projectId)}` : '';
  return (
    <Card data-testid="seo-google-key">
      <CardTitle
        icon={KeyRoundIcon}
        title="Google key"
        hint="Connect Search traffic and Visitors with a free service account key from Google Cloud"
        actions={
          <InfoTip label="What the key can do">
            The app keeps the key on this computer and only reads reports for sites you share with the service account
          </InfoTip>
        }
      />
      {active ? (
        <div className="space-y-3">
          <div className="rounded-lg border border-[hsl(var(--growth-good))]/30 bg-[hsl(var(--growth-good))]/5 p-3">
            <p className="text-sm font-medium">{active.from === 'growth' ? "Using your Google Play key from Growth" : 'Using the key you added'}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="break-all font-mono text-xs">{active.email}</span>
              <CopyButton text={active.email} label="Copy email address" />
            </div>
          </div>
          <div className="space-y-2 text-sm">
            <p className="font-medium">Give this email address access to your site</p>
            <ol className="list-decimal space-y-1.5 pl-5 text-muted-foreground">
              <li>
                In <button type="button" className="text-foreground underline underline-offset-2" onClick={() => void openExternal('https://search.google.com/search-console/users')}>Search Console</button>, select your site, open Settings → Users and permissions → Add user, paste the email address and choose Full
              </li>
              <li>
                In <button type="button" className="text-foreground underline underline-offset-2" onClick={() => void openExternal('https://analytics.google.com/analytics/web/')}>Google Analytics</button>, open Admin → Property access management, select the plus button, paste the email address and choose Viewer
              </li>
              <li>Turn on these APIs in the Google Cloud project where you created the key</li>
            </ol>
            <ul className="space-y-1 pl-5">
              {APIS.map((api) => (
                <li key={api.id} className="flex items-center gap-2 text-xs">
                  <button type="button" className="inline-flex items-center gap-1 underline underline-offset-2" onClick={() => void openExternal(`https://console.cloud.google.com/apis/library/${api.id}${projectQuery}`)}>
                    {api.name}
                    <ExternalLinkIcon className="h-3 w-3" />
                  </button>
                  <span className="text-muted-foreground">for {api.for}</span>
                </li>
              ))}
            </ul>
          </div>
          {view.site && (
            <div className="border-t pt-3">
              <p className="mb-2 text-sm font-medium">For {view.site.name}</p>
              <PropertyPicker />
            </div>
          )}
          <Button variant="ghost" size="sm" className="h-8 text-muted-foreground" onClick={() => setSeoGoogle({ key: null, useGrowthKey: false })}>
            Stop using this key
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          <Choice title="Set up with Ask AI" when="Ask AI helps you create a key in Google Cloud while you sign in and approve each step" disabledReason={view.setUpGoogleWithAi ? null : desktopReason}>
            <Gated reason={view.setUpGoogleWithAi ? null : desktopReason}>
              <Button size="sm" className="h-8 bg-[hsl(var(--seo-accent))] text-white hover:bg-[hsl(var(--seo-accent))]/90 dark:text-background" onClick={() => view.setUpGoogleWithAi?.()}>
                <SparklesIcon className="mr-1.5 h-3.5 w-3.5" />
                Set up with Ask AI
              </Button>
            </Gated>
          </Choice>
          <Choice title="Use your Google Play key" when="Give the email address for your Google Play key access to Search Console and Analytics" disabledReason={!google.growthKey ? 'No Google Play key saved in Growth' : desktopReason}>
            <Gated reason={!google.growthKey ? 'No Google Play key saved in Growth' : desktopReason}>
              <Button size="sm" variant="outline" className="h-8" onClick={() => setSeoGoogle({ useGrowthKey: true })}>
                Use this key
              </Button>
            </Gated>
          </Choice>
          <Choice title="Add a key file" when="Choose the JSON file you downloaded when you created a service account key in Google Cloud" disabledReason={desktopReason}>
            <Gated reason={desktopReason}>
              <Button size="sm" variant="outline" className="h-8" onClick={() => picker.current?.click()}>
                <UploadIcon className="mr-1.5 h-3.5 w-3.5" />
                Choose file
              </Button>
            </Gated>
            <input
              ref={picker}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={async (event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file) return;
                const read = readKeyFile(await file.text());
                if ('problem' in read) {
                  setProblem(read.problem);
                  return;
                }
                setProblem(null);
                setSeoGoogle({ key: read.json, useGrowthKey: false });
              }}
            />
          </Choice>
          {problem && (
            <p className="text-sm text-[hsl(var(--rules-critical))]" role="alert">
              {problem}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

function ApiKey() {
  const google = useSeoGoogle();
  const [value, setValue] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Card>
      <CardTitle
        icon={KeyRoundIcon}
        title="Google API key"
        hint="Use this free key to test page speed and see six months of results from Chrome visitors"
        actions={
          <InfoTip label="How to get an API key">
            In Google Cloud, go to APIs &amp; Services → Credentials → Create credentials → API key, then restrict the key to the PageSpeed Insights API and Chrome UX Report API
          </InfoTip>
        }
      />
      {google.apiKey ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs">{`${google.apiKey.slice(0, 6)}...${google.apiKey.slice(-4)}`}</span>
          <span className="text-xs text-[hsl(var(--growth-good))]">Saved</span>
          <Button variant="ghost" size="sm" className="ml-auto h-8 text-muted-foreground" onClick={() => setSeoGoogle({ apiKey: null })}>
            Remove key
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            if (!isGoogleApiKey(value)) {
              setProblem('Enter a Google API key with 39 characters starting with "AIza"');
              return;
            }
            setProblem(null);
            setSeoGoogle({ apiKey: value.trim() });
            setValue('');
          }}
        >
          <Input value={value} onChange={(event) => setValue(event.target.value)} placeholder="Paste your Google API key" aria-label="Google API key" className="h-9 flex-1 font-mono" autoComplete="off" spellCheck={false} />
          <Button type="submit" variant="outline" className="h-9" disabled={!value.trim()}>
            Save
          </Button>
        </form>
      )}
      {problem && (
        <p className="mt-2 text-sm text-[hsl(var(--rules-critical))]" role="alert">
          {problem}
        </p>
      )}
    </Card>
  );
}

function Knowledge() {
  const view = useSeoView();
  const knowledge = view.knowledge;
  const files = knowledge.files.size;
  const problem = knowledge.problem;
  return (
    <Card>
      <CardTitle
        icon={BookOpenIcon}
        title="Where the advice comes from"
        hint="When you open SEO, the app checks GitHub for updates to the guides used for site checks and AI suggestions"
      />
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <button type="button" className="inline-flex items-center gap-1 text-foreground underline underline-offset-2" onClick={() => void openExternal(SEO_REPO_URL)}>
          View the SEO toolkit on GitHub
          <ExternalLinkIcon className="h-3 w-3" />
        </button>
        <span>
          {files ? `${files} files kept on this computer` : 'Not downloaded yet'}
          {knowledge.checkedAt ? `, checked ${formatAgo(knowledge.checkedAt)}` : ''}
        </span>
        {problem && <span className="text-[hsl(var(--rules-medium))]">{problem.kind === 'offline' ? "Couldn't reach GitHub" : problem.kind === 'limited' ? 'GitHub has paused downloads for now' : "Couldn't use the update"}</span>}
        <Button variant="ghost" size="sm" className="ml-auto h-7 gap-1.5 text-xs" disabled={knowledge.checking} onClick={() => void checkSeoKnowledge({ force: true })}>
          {knowledge.checking ? <Loader2Icon className="h-3.5 w-3.5 animate-spin" /> : <RefreshCwIcon className="h-3.5 w-3.5" />}
          Check for updates
        </Button>
      </div>
    </Card>
  );
}
