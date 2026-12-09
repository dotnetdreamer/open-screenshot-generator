"use client";

// Why they rank: for one keyword, the user's app and the apps followed that
// the latest search listed, best first, each with the fields its store
// searches and how much of the keyword each holds (keywordWhy.ts). The App
// Store's keyword field is private, so it shows for the user's own app only.
// The words on each app's screenshots (captions.ts, read on a Mac) are shown
// beside them, apart: Apple has not said that it searches them.

import React, { useEffect, useState } from 'react';
import { readCaptions, readStorePageText } from '@/lib/growth/rivalWatch';
import { MATCH_WORDS, fieldMatch, whyRanks, type FieldVerdict, type PageWords } from '@/lib/growth/keywordWhy';
import { stem } from '@/lib/growth/listingChecks';
import { STORE_WORDS, type GrowthStore } from '@/lib/growth/stores';
import { listingLanguageFor, territoryName } from '@/lib/growth/territories';
import type { ListingLocale } from '@/lib/growth/types';
import { cn } from '@/lib/utils';
import { AppIcon } from './GrowthCompetitors';
import { RankText } from './GrowthKeywordRanks';

export interface WhyApp {
  id: string;
  name: string;
  iconUrl: string | null;
  /** In the latest search: a number, null for not listed, undefined before the first check. */
  rank: number | null | undefined;
  /** How many apps that search listed. */
  total: number;
}

interface Loaded {
  page: PageWords | null;
  captions: Array<{ url: string; text: string }> | null;
}

const FIELD_WORDS: Record<GrowthStore, Partial<Record<FieldVerdict['field'], string>>> = {
  appstore: { name: 'Name', subtitle: 'Subtitle', keywords: 'Keywords' },
  playstore: { name: 'Title', shortDescription: 'Short description', description: 'Full description' },
};

/** The user's own page words, from the listing Growth has, in the shape of a page. */
function ownPage(locale: ListingLocale, store: GrowthStore): PageWords {
  return store === 'playstore'
    ? { name: locale.name, shortDescription: locale.subtitle, description: locale.description }
    : { name: locale.name, subtitle: locale.subtitle, keywords: locale.keywords };
}

export function KeywordWhy({
  term,
  country,
  store,
  appId,
  pageLocale,
  apps,
}: {
  term: string;
  country: string;
  store: GrowthStore;
  appId: string;
  /** The user's own store page in the language this country reads, when Growth has it. */
  pageLocale: ListingLocale | null;
  apps: WhyApp[];
}) {
  const [loaded, setLoaded] = useState<Map<string, Loaded>>(new Map());
  const ids = apps.map((app) => app.id).join(',');
  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      apps.map(async (app) => {
        const [text, captions] = await Promise.all([readStorePageText(app.id, country), readCaptions(app.id, country)]);
        const page: PageWords | null =
          app.id === appId && pageLocale
            ? ownPage(pageLocale, store)
            : text
              ? { name: text.title, subtitle: text.subtitle, shortDescription: text.shortDescription, description: text.description }
              : null;
        return [app.id, { page, captions }] as const;
      })
    ).then((entries) => {
      if (!cancelled) setLoaded(new Map(entries));
    });
    return () => {
      cancelled = true;
    };
    // `apps` is the same list while its ids are.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, country, appId, pageLocale, store]);

  const locale = pageLocale?.locale ?? listingLanguageFor(country);
  const ordered = [...apps].sort((a, b) => (a.rank ?? 10_000) - (b.rank ?? 10_000) || (a.id === appId ? -1 : 1));
  return (
    <div className="space-y-3" data-testid="growth-keyword-why">
      <p className="text-xs text-muted-foreground">
        Which words of &quot;{term}&quot; each app has where {STORE_WORDS[store].the} searches, in {territoryName(country)}. Other things count too, like downloads and
        ratings.
      </p>
      {loaded.size > 0 && ordered.every((app) => !loaded.get(app.id)?.page) && (
        <p className="rounded-md border border-dashed p-2 text-xs text-muted-foreground">
          {store === 'appstore'
            ? "Growth reads the apps' store pages in the desktop app, once a day for your first country on Competitors and once a week for the countries you track here. Nothing has been read for this country yet."
            : 'Growth reads the store pages in the desktop app with each Competitors check. Nothing has been read for this country yet.'}
        </p>
      )}
      <ol className="space-y-2" aria-label={`Why apps rank for ${term}`}>
        {ordered.map((app) => {
          const entry = loaded.get(app.id);
          const verdicts = entry?.page ? whyRanks(entry.page, term, store, locale) : null;
          const captionHits = (entry?.captions ?? [])
            .map((caption, index) => ({ index, match: fieldMatch(caption.text, term, locale) }))
            .filter((hit) => hit.match.match !== 'none');
          const mine = app.id === appId;
          return (
            <li key={app.id} className={cn('rounded-md border p-2', mine && 'border-[hsl(var(--growth-series))]/40 bg-[hsl(var(--growth-series))]/5')} data-why-app={app.id}>
              <div className="flex items-center gap-2">
                <span className="w-8 shrink-0 text-xs">
                  <RankText day={app.rank === undefined ? undefined : { rank: app.rank, total: app.total }} />
                </span>
                <AppIcon url={app.iconUrl} className="h-6 w-6 rounded-md" />
                <p className="min-w-0 flex-1 break-words text-xs font-medium">{mine ? `${app.name} (you)` : app.name}</p>
              </div>
              {!verdicts ? (
                <p className="mt-1.5 pl-10 text-[11px] text-muted-foreground">Not read yet</p>
              ) : (
                <ul className="mt-1.5 space-y-1 pl-10">
                  {verdicts.map((verdict) => (
                    <li key={verdict.field} className="flex flex-wrap items-baseline gap-x-2 text-[11px]" data-field={verdict.field} data-match={verdict.match}>
                      <span className="w-[104px] shrink-0 text-muted-foreground">{FIELD_WORDS[store][verdict.field] ?? verdict.field}</span>
                      <span className={cn('font-medium', verdict.match === 'none' ? 'text-muted-foreground' : verdict.match === 'some' ? 'text-amber-700 dark:text-amber-300' : 'text-[hsl(var(--growth-good))]')}>
                        {MATCH_WORDS[verdict.match]}
                      </span>
                      {(verdict.field === 'name' || verdict.field === 'subtitle' || verdict.field === 'shortDescription') && entry?.page && (
                        <Marked text={(verdict.field === 'name' ? entry.page.name : verdict.field === 'subtitle' ? entry.page.subtitle : entry.page.shortDescription) ?? ''} term={term} />
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {captionHits.length > 0 && (
                <p className="mt-1 pl-10 text-[11px] text-muted-foreground">
                  On {captionHits.length === 1 ? 'screenshot' : 'screenshots'} {captionHits.map((hit) => hit.index + 1).join(', ')}: {MATCH_WORDS[captionHits[0].match.match].toLowerCase()}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      {store === 'appstore' && (
        <p className="text-[11px] text-muted-foreground">
          Other apps&apos; keyword fields are private. Words on screenshots are read on a Mac and shown apart: Apple hasn&apos;t said it searches them.
        </p>
      )}
    </div>
  );
}

/** A field's text with the keyword's words in bold. */
function Marked({ text, term }: { text: string; term: string }) {
  if (!text) return <span className="text-muted-foreground">Empty</span>;
  const wanted = new Set(
    term
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean)
      .map(stem)
  );
  const parts = text.split(/([\p{L}\p{N}]+)/u);
  return (
    <span className="min-w-0 break-words text-muted-foreground">
      {parts.map((part, index) =>
        wanted.has(stem(part.toLowerCase())) ? (
          <strong key={index} className="font-semibold text-foreground">
            {part}
          </strong>
        ) : (
          <React.Fragment key={index}>{part}</React.Fragment>
        )
      )}
    </span>
  );
}

/**
 * Whether the words of a keyword are on the user's own screenshots as the
 * store shows them, read on a Mac (captions.ts). Nothing when no screenshot
 * has been read.
 */
export function CaptionCoverage({ appId, country, term, locale, store }: { appId: string; country: string; term: string; locale: string; store: GrowthStore }) {
  const [captions, setCaptions] = useState<Array<{ url: string; text: string }> | null>(null);
  useEffect(() => {
    let cancelled = false;
    void readCaptions(appId, country).then((found) => {
      if (!cancelled) setCaptions(found);
    });
    return () => {
      cancelled = true;
    };
  }, [appId, country]);
  if (!captions || captions.every((caption) => !caption.text)) return null;
  const hits = captions.map((caption, index) => ({ index, ...fieldMatch(caption.text, term, locale) })).filter((hit) => hit.match !== 'none');
  return (
    <p className="text-[11px] text-muted-foreground" data-testid="growth-keyword-captions">
      {hits.length === 0
        ? 'None of your screenshots has these words in its caption.'
        : `On your ${hits.length === 1 ? 'screenshot' : 'screenshots'} ${hits.map((hit) => hit.index + 1).join(', ')}: ${MATCH_WORDS[hits[0].match].toLowerCase()}.`}{' '}
      {STORE_WORDS[store].owner} hasn&apos;t said it searches caption text, so treat it as a small extra.
    </p>
  );
}
